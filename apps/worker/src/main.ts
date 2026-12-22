import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { loadConfig } from '@rp/config/app-config';
import { resolveSecretFiles } from '@rp/config/secret-files';
import { cryptoRandomBytes } from '@rp/core/random';
import { instant } from '@rp/core/time';
import { uuidV7 } from '@rp/core/uuid-v7';
import { createDb, createPool } from '@rp/db/connection';
import { recordRpcEvent } from '@rp/db/rpc-events';
import { createLogger } from '@rp/security/logger';
import { createSanctionsScreen } from '@rp/security/sanctions';
import { createTlsFiles } from '@rp/security/tls-files';
import { startTracing } from '@rp/telemetry/tracing';
import { createHorizonSource } from '@rp/stellar/horizon-source';
import {
  createFailoverRpc,
  createRpcEventReporter,
  type RpcEndpointStatus,
} from '@rp/stellar/rpc-failover';
import { createRpcSource } from '@rp/stellar/rpc-source';
import { createChargeJob } from './jobs/charge.js';
import { createContractEventsJob } from './jobs/contract-events.js';
import { createDispatchJob } from './jobs/dispatch.js';
import { createExpireJob } from './jobs/expire.js';
import { createIngestJob, createReconcileJob } from './jobs/ingest.js';
import {
  createAllowanceWarningJob,
  createKeeperBalanceJob,
  createTtlExtensionJob,
} from './jobs/maintenance.js';
import { createStatsJob } from './jobs/stats.js';
import { createMetrics } from './metrics.js';
import { startScheduler, type Job } from './scheduler.js';
import { createSignerClient } from './signer-client.js';
import { loadWorkerConfig } from './worker-config.js';

/** Context §15: stop claiming, finish in-flight work within 25 s, release locks. */
const SHUTDOWN_GRACE_MS = 25_000;

function fail(lines: readonly string[]): never {
  process.stderr.write(`Invalid configuration:\n${lines.map((l) => `  - ${l}`).join('\n')}\n`);
  process.exit(1);
}

/** `rpc_endpoint_up{endpoint="host"} 1|0` per provider, for scraping and dashboards. */
function publishRpcStatus(
  metrics: ReturnType<typeof createMetrics>,
  status: readonly RpcEndpointStatus[],
): void {
  for (const s of status) {
    metrics.set(`rpc_endpoint_up{endpoint="${s.endpoint}"}`, s.state === 'up' ? 1 : 0);
  }
  metrics.set('rpc_endpoints_up', status.filter((s) => s.state === 'up').length);
}

async function main(): Promise<void> {
  const env = resolveSecretFiles(process.env);
  if (!env.ok) fail(env.error);
  const app = loadConfig(env.value);
  if (!app.ok) fail(app.error.issues);
  const cfg = loadWorkerConfig(env.value);
  if (!cfg.ok) fail(cfg.error);
  const { network } = app.value;
  const logger = createLogger({ level: app.value.logLevel, service: 'worker' });
  const tracing = startTracing({ service: 'rp-worker', env: env.value });
  const metrics = createMetrics();

  const pool = createPool({
    connectionString: cfg.value.databaseUrl,
    max: 5,
    applicationName: 'rp-worker',
  });
  const db = createDb(pool);

  // Every configured RPC provider, tried in order; a dead one no longer stops the worker.
  const server = createFailoverRpc({
    urls: network.rpcUrls,
    expectedPassphrase: network.passphrase,
    onEvent: createRpcEventReporter({
      logger,
      record: (e) =>
        recordRpcEvent(db, {
          ...e,
          id: uuidV7(instant(Date.now()), cryptoRandomBytes),
          service: 'worker',
        }),
      onChange: () => {
        publishRpcStatus(metrics, server.status());
      },
    }),
  });
  const rpcStatus = await server.verifyAll();
  publishRpcStatus(metrics, rpcStatus);
  const wrongNetwork = rpcStatus.filter((s) => s.state === 'wrong_network');
  if (wrongNetwork.length > 0)
    fail(
      wrongNetwork.map(
        (s) =>
          `RP_STELLAR_RPC_URL/RP_STELLAR_RPC_FALLBACK_URLS: ${s.endpoint} ${s.lastError ?? 'serves another network'}`,
      ),
    );
  // No provider answering is an outage, not a configuration error: log it (alert
  // rpc_unavailable, from the reporter) and keep running. Horizon ingestion does not need
  // RPC, and RPC-backed jobs retry each pass until a provider is back.

  const rules = {
    merchant: network.merchant,
    usdc: { code: network.usdc.code, issuer: network.usdc.issuer },
  };
  const source =
    cfg.value.ingestSource === 'horizon'
      ? createHorizonSource(network.horizonUrl, network.merchant, { fetch })
      : createRpcSource(
          {
            merchant: network.merchant,
            usdcContractId: network.usdc.contractId,
            networkPassphrase: network.passphrase,
          },
          server,
        );

  const screen = createSanctionsScreen({
    source: cfg.value.sanctions.source,
    blocked: cfg.value.sanctions.blocked,
    logger,
  });
  const stopScreen = screen.start();
  const isBlocked = (address: string): boolean => screen.isBlocked(address);

  const ingest = createIngestJob({
    db,
    // Unique per replica: pod name (HOSTNAME in Kubernetes) + pid + random suffix.
    holder: `${hostname()}:${String(process.pid)}:${randomBytes(4).toString('hex')}`,
    source,
    rules,
    startLedger: cfg.value.ingestStartLedger,
    metrics,
    logger,
    isBlocked,
  });
  const subscriptionJobs: Job[] = [];
  let certExpiry: (() => number) | null = null;
  const subs = cfg.value.subscriptions;
  if (subs !== null) {
    const contractId = network.subscriptionContractId;
    if (contractId === null) fail(['SUBSCRIPTION_CONTRACT_ID: required when SIGNER_URL is set']);
    const tls = createTlsFiles({
      keyPath: subs.tlsKeyPath,
      certPath: subs.tlsCertPath,
      caPath: subs.tlsCaPath,
      onReload: (m) => {
        logger.info({ not_after: m.notAfterSeconds }, 'mTLS client certificate reloaded');
      },
    });
    const signer = createSignerClient({ url: subs.signerUrl, tls: () => tls.current() });
    certExpiry = () => tls.current().notAfterSeconds;
    const chain = { contractId, keeper: subs.keeperAddress };
    subscriptionJobs.push(
      createContractEventsJob(
        {
          db,
          client: server,
          contractId: chain.contractId,
          startLedger: subs.eventsStartLedger,
          metrics,
          logger,
        },
        subs.eventsIntervalMs,
      ),
      createChargeJob({
        db,
        chain: server,
        signer,
        keeper: chain.keeper,
        contractId: chain.contractId,
        networkPassphrase: network.passphrase,
        maxFeeStroops: network.maxSorobanFeeStroops,
        now: () => new Date(),
        randomBytes: cryptoRandomBytes,
        metrics,
        logger,
      }),
      createAllowanceWarningJob({
        db,
        latestLedger: async () => (await server.getLatestLedger()).sequence,
        now: () => new Date(),
        randomBytes: cryptoRandomBytes,
      }),
      createTtlExtensionJob({
        db,
        chain: server,
        signer,
        keeper: chain.keeper,
        contractId: chain.contractId,
        networkPassphrase: network.passphrase,
        extendToLedgers: 3_000_000,
        logger,
      }),
      createKeeperBalanceJob({
        horizonUrl: network.horizonUrl,
        keeper: chain.keeper,
        minBalanceXlm: subs.keeperMinBalanceXlm,
        fetch,
        metrics,
        logger,
      }),
    );
  }

  const scheduler = startScheduler(
    [
      ...subscriptionJobs,
      ingest,
      createStatsJob({ db, metrics, certNotAfter: certExpiry }),
      createReconcileJob({ db, source, rules, logger, metrics, isBlocked }),
      createExpireJob({ db, now: () => new Date(), randomBytes: cryptoRandomBytes }),
      createDispatchJob({
        db,
        url: cfg.value.webhookUrl,
        signer: { keyId: cfg.value.webhookKeyId, privateKey: cfg.value.webhookPrivateKey },
        fetch,
        now: () => new Date(),
        randomBytes: cryptoRandomBytes,
        metrics,
        logger,
      }),
    ],
    logger,
  );

  const http = createServer((req, res) => {
    if (req.url === '/health/live') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"status":"ok"}');
    } else if (req.url === '/metrics') {
      res.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }).end(metrics.render());
    } else {
      res.writeHead(404).end();
    }
  }).listen(cfg.value.port, '0.0.0.0');

  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'stopping: no new claims, draining in-flight work');
    void scheduler.stop(SHUTDOWN_GRACE_MS).then(async ({ drained }) => {
      logger.info({ drained }, 'scheduler stopped');
      stopScreen();
      await ingest.release();
      http.close();
      await Promise.all([pool.end(), tracing.shutdown()]);
      process.exit(drained ? 0 : 1);
    });
  };
  process.once('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    shutdown('SIGINT');
  });
  logger.info(
    {
      source: source.name,
      network: network.name,
      rpc: server.status().map((s) => `${s.endpoint}:${s.state}`),
    },
    'worker started',
  );
}

// Startup errors print a message only, never the error object: SDK errors carry the request
// config, whose URL can hold a provider API key (seen in production logs, 2026-12-22).
main().catch((error: unknown) => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error';
  process.stderr.write(
    `worker failed to start: ${message.slice(0, 2000).replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')}\n`,
  );
  process.exit(1);
});
