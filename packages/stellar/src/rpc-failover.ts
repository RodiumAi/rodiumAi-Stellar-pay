import {
  rpc,
  type Account,
  type FeeBumpTransaction,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';

/**
 * Every RPC method the services call. `rpc.Server` satisfies it, and so does the failover
 * client below, so the narrow per-module interfaces (SorobanClient, RpcClient, …) accept both.
 */
export interface StellarRpc {
  getNetwork(): Promise<rpc.Api.GetNetworkResponse>;
  getLatestLedger(): Promise<rpc.Api.GetLatestLedgerResponse>;
  getEvents(request: rpc.Api.GetEventsRequest): Promise<rpc.Api.GetEventsResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
  getLedgerEntries(...keys: xdr.LedgerKey[]): Promise<rpc.Api.GetLedgerEntriesResponse>;
  getAccount(address: string): Promise<Account>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
  prepareTransaction(tx: Transaction): Promise<Transaction>;
  sendTransaction(tx: Transaction | FeeBumpTransaction): Promise<rpc.Api.SendTransactionResponse>;
}

/**
 * - `unverified`: not called yet; its network is checked before first use.
 * - `up`: answered its last call.
 * - `down`: its last call failed at the provider (unreachable, timeout, HTTP error); it is
 *   skipped until `retryAt`, then tried again (so the primary takes over again on its own).
 * - `wrong_network`: it serves another network than configured; never used again.
 */
export type RpcEndpointState = 'unverified' | 'up' | 'down' | 'wrong_network';

export interface RpcEndpointStatus {
  /** Host only: provider URLs often carry an API key in the path, which must not be logged. */
  readonly endpoint: string;
  readonly role: 'primary' | 'fallback';
  readonly state: RpcEndpointState;
  readonly lastError: string | null;
  readonly lastErrorAt: Date | null;
  readonly lastOkAt: Date | null;
  readonly consecutiveFailures: number;
  readonly retryAt: Date | null;
}

/** State changes only (not every call), so they can be logged and stored without flooding. */
export type RpcEndpointEvent =
  | {
      readonly kind: 'down';
      readonly endpoint: string;
      readonly method: string;
      readonly reason: string;
    }
  | { readonly kind: 'up'; readonly endpoint: string; readonly method: string }
  | { readonly kind: 'wrong_network'; readonly endpoint: string; readonly reason: string }
  /** Every provider failed one call: RPC-backed work stops until one recovers. */
  | { readonly kind: 'all_down'; readonly method: string; readonly reason: string };

export interface FailoverRpc extends StellarRpc {
  /** A snapshot of every endpoint, in configured order (the primary first). */
  status(): readonly RpcEndpointStatus[];
  /** Checks every endpoint's network now (startup); unreachable ones are marked down. */
  verifyAll(): Promise<readonly RpcEndpointStatus[]>;
}

/** Thrown when no provider could answer; the message names hosts and reasons, never URLs. */
export class RpcUnavailableError extends Error {
  override readonly name = 'RpcUnavailableError';
  constructor(
    readonly method: string,
    readonly failures: readonly { readonly endpoint: string; readonly reason: string }[],
  ) {
    super(
      `no Stellar RPC provider answered ${method}: ${
        failures.map((f) => `${f.endpoint} (${f.reason})`).join('; ') || 'none usable'
      }`,
    );
  }
}

const MAX_REASON = 200;

/** Error text without any URL in it (a provider URL may contain its API key). */
function clean(text: string): string {
  // Bounded first: the pattern scans each start position, so keep its input short.
  return text
    .slice(0, MAX_REASON * 4)
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .slice(0, MAX_REASON);
}

/**
 * Why a call failed *at the provider*, or `null` when the provider answered and the request
 * itself was refused (bad parameters, account not found, …). Only provider failures move the
 * call to the next endpoint: an application error would fail the same way everywhere.
 */
export function rpcFailureReason(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const e = new Map<string, unknown>(Object.entries(error));
  // The SDK's HTTP client (feaxios) rejects with an AxiosError for transport problems.
  if (e.get('isAxiosError') === true) {
    const response = e.get('response');
    const status =
      typeof response === 'object' && response !== null
        ? new Map<string, unknown>(Object.entries(response)).get('status')
        : undefined;
    if (typeof status === 'number') return `HTTP ${String(status)}`;
    if (e.get('code') === 'ECONNABORTED') return 'timed out';
    const message = e.get('message');
    return `unreachable: ${clean(typeof message === 'string' ? message : 'unknown error')}`;
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
    return 'timed out';
  if (error instanceof TypeError && error.message === 'fetch failed') return 'unreachable';
  // JSON-RPC error objects: only internal/server errors are the provider's fault.
  const code = e.get('code');
  if (!(error instanceof Error) && typeof code === 'number') {
    if (code === -32603 || (code <= -32000 && code >= -32099)) {
      const message = e.get('message');
      return `RPC error ${String(code)}${typeof message === 'string' ? `: ${clean(message)}` : ''}`;
    }
  }
  return null;
}

/** `https://key@host:8443/abc?x` → `host:8443`; a duplicate host gets `#2`, `#3`, … */
function labels(urls: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return urls.map((url) => {
    let host: string;
    try {
      host = new URL(url).host;
    } catch {
      host = 'invalid-url';
    }
    const n = (seen.get(host) ?? 0) + 1;
    seen.set(host, n);
    return n === 1 ? host : `${host}#${String(n)}`;
  });
}

interface Endpoint {
  readonly label: string;
  readonly role: 'primary' | 'fallback';
  readonly client: StellarRpc;
  state: RpcEndpointState;
  lastError: string | null;
  lastErrorAt: Date | null;
  lastOkAt: Date | null;
  failures: number;
  retryAt: number;
}

export interface FailoverRpcOptions {
  /** The primary first, then fallbacks, in the order to try them. */
  readonly urls: readonly string[];
  /** Endpoints serving any other network are never used. */
  readonly expectedPassphrase: string;
  /** Per-request timeout (default 10 s). */
  readonly timeoutMs?: number;
  /** First back-off after a failure, doubled per consecutive failure (default 15 s). */
  readonly cooldownMs?: number;
  /** Back-off cap (default 5 min). */
  readonly maxCooldownMs?: number;
  readonly now?: () => number;
  /** Called on state changes; must not throw (errors are swallowed). */
  readonly onEvent?: (event: RpcEndpointEvent) => void;
  /** Builds the client for one URL (tests stub this). */
  readonly connect?: (url: string, timeoutMs: number) => StellarRpc;
}

function defaultConnect(url: string, timeoutMs: number): StellarRpc {
  return new rpc.Server(url, { allowHttp: url.startsWith('http://'), timeout: timeoutMs });
}

/**
 * One RPC client over several providers. Each call goes to the first usable endpoint in
 * configured order; when it fails at the provider, the call is retried on the next one and the
 * failed endpoint backs off. After the back-off it is tried first again, so the primary takes
 * over again on its own once it recovers. `sendTransaction` is safe to retry elsewhere: a
 * signed transaction has one hash and lands at most once.
 */
export function createFailoverRpc(o: FailoverRpcOptions): FailoverRpc {
  if (o.urls.length === 0) throw new RangeError('urls: at least one RPC URL is required');
  const now = o.now ?? Date.now;
  const timeoutMs = o.timeoutMs ?? 10_000;
  const cooldownMs = o.cooldownMs ?? 15_000;
  const maxCooldownMs = o.maxCooldownMs ?? 300_000;
  const connect = o.connect ?? defaultConnect;
  const names = labels(o.urls);
  const endpoints: Endpoint[] = o.urls.map((url, i) => ({
    label: names.at(i) ?? 'unknown',
    role: i === 0 ? 'primary' : 'fallback',
    client: connect(url, timeoutMs),
    state: 'unverified',
    lastError: null,
    lastErrorAt: null,
    lastOkAt: null,
    failures: 0,
    retryAt: 0,
  }));
  let allDown = false;

  const emit = (event: RpcEndpointEvent): void => {
    try {
      o.onEvent?.(event);
    } catch {
      // Observability must never break a payment call.
    }
  };

  const markOk = (ep: Endpoint, method: string): void => {
    const recovered = ep.state === 'down';
    ep.state = 'up';
    ep.failures = 0;
    ep.retryAt = 0;
    ep.lastOkAt = new Date(now());
    allDown = false;
    if (recovered) emit({ kind: 'up', endpoint: ep.label, method });
  };

  const markFailed = (ep: Endpoint, method: string, reason: string): void => {
    const wasDown = ep.state === 'down';
    ep.state = 'down';
    ep.failures += 1;
    ep.lastError = reason;
    ep.lastErrorAt = new Date(now());
    ep.retryAt = now() + Math.min(cooldownMs * 2 ** Math.min(ep.failures - 1, 20), maxCooldownMs);
    if (!wasDown) emit({ kind: 'down', endpoint: ep.label, method, reason });
  };

  /** Checks the endpoint's network; returns a failure reason, or null when it may be used. */
  const verify = async (ep: Endpoint, method: string): Promise<string | null> => {
    try {
      const { passphrase } = await ep.client.getNetwork();
      if (passphrase !== o.expectedPassphrase) {
        const reason = `serves "${clean(passphrase)}", not the configured network`;
        ep.state = 'wrong_network';
        ep.lastError = reason;
        ep.lastErrorAt = new Date(now());
        emit({ kind: 'wrong_network', endpoint: ep.label, reason });
        return reason;
      }
      markOk(ep, method);
      return null;
    } catch (error) {
      const reason = rpcFailureReason(error) ?? `network check failed: ${errorText(error)}`;
      markFailed(ep, method, reason);
      return reason;
    }
  };

  /** Usable endpoints: ready ones in configured order, then backing-off ones, soonest first. */
  const order = (): Endpoint[] => {
    const usable = endpoints.filter((ep) => ep.state !== 'wrong_network');
    const t = now();
    const ready = usable.filter((ep) => ep.retryAt <= t);
    const waiting = usable.filter((ep) => ep.retryAt > t).sort((a, b) => a.retryAt - b.retryAt);
    return [...ready, ...waiting];
  };

  const run = async <T>(method: string, call: (c: StellarRpc) => Promise<T>): Promise<T> => {
    const failures: { endpoint: string; reason: string }[] = [];
    for (const ep of order()) {
      if (ep.state === 'unverified' || ep.state === 'down') {
        // A recovered or never-used endpoint proves its network before carrying real calls.
        const problem = await verify(ep, method);
        if (problem !== null) {
          failures.push({ endpoint: ep.label, reason: problem });
          continue;
        }
      }
      try {
        const result = await call(ep.client);
        markOk(ep, method);
        return result;
      } catch (error) {
        const reason = rpcFailureReason(error);
        if (reason === null) {
          // The provider answered; the request itself was refused. Same everywhere: rethrow.
          markOk(ep, method);
          throw error;
        }
        markFailed(ep, method, reason);
        failures.push({ endpoint: ep.label, reason });
      }
    }
    const err = new RpcUnavailableError(method, failures);
    if (!allDown) {
      allDown = true;
      emit({ kind: 'all_down', method, reason: err.message });
    }
    throw err;
  };

  const snapshot = (): readonly RpcEndpointStatus[] =>
    endpoints.map((ep) => ({
      endpoint: ep.label,
      role: ep.role,
      state: ep.state,
      lastError: ep.lastError,
      lastErrorAt: ep.lastErrorAt,
      lastOkAt: ep.lastOkAt,
      consecutiveFailures: ep.failures,
      retryAt: ep.retryAt === 0 ? null : new Date(ep.retryAt),
    }));

  return {
    status: snapshot,
    async verifyAll() {
      await Promise.all(
        endpoints
          .filter((ep) => ep.state !== 'wrong_network')
          .map((ep) => verify(ep, 'getNetwork')),
      );
      if (endpoints.every((ep) => ep.state !== 'up') && !allDown) {
        allDown = true;
        const reasons = endpoints.map((ep) => `${ep.label} (${ep.lastError ?? 'unknown'})`);
        emit({ kind: 'all_down', method: 'getNetwork', reason: reasons.join('; ') });
      }
      return snapshot();
    },
    getNetwork: () => run('getNetwork', (c) => c.getNetwork()),
    getLatestLedger: () => run('getLatestLedger', (c) => c.getLatestLedger()),
    getEvents: (request) => run('getEvents', (c) => c.getEvents(request)),
    getTransaction: (hash) => run('getTransaction', (c) => c.getTransaction(hash)),
    getLedgerEntries: (...keys) => run('getLedgerEntries', (c) => c.getLedgerEntries(...keys)),
    getAccount: (address) => run('getAccount', (c) => c.getAccount(address)),
    simulateTransaction: (tx) => run('simulateTransaction', (c) => c.simulateTransaction(tx)),
    prepareTransaction: (tx) => run('prepareTransaction', (c) => c.prepareTransaction(tx)),
    sendTransaction: (tx) => run('sendTransaction', (c) => c.sendTransaction(tx)),
  };
}

function errorText(error: unknown): string {
  return clean(error instanceof Error ? error.message : String(error));
}

/** Pino-compatible: `logger.warn({ alert: … }, 'message')`. */
export interface RpcEventLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/** What gets stored per event (migration 0007, `rpc_endpoint_events`). */
export interface RpcEventRecord {
  readonly endpoint: string;
  readonly kind: RpcEndpointEvent['kind'];
  readonly method: string | null;
  readonly reason: string | null;
}

/**
 * Logs RPC state changes with the `alert` names log-based alarms match on, and hands each one
 * to `record` (the database, for the admin dashboard). Recording fails soft: a missing table
 * (migration 0007 not applied yet) or a database blip is logged once per streak, never thrown.
 */
export function createRpcEventReporter(o: {
  readonly logger: RpcEventLogger;
  readonly record?: (entry: RpcEventRecord) => Promise<void>;
  /** Called after every event, e.g. to refresh an `rpc_endpoint_up` gauge. */
  readonly onChange?: () => void;
}): (event: RpcEndpointEvent) => void {
  let recordFailing = false;
  return (event) => {
    switch (event.kind) {
      case 'down':
        o.logger.warn(
          {
            alert: 'rpc_endpoint_down',
            endpoint: event.endpoint,
            method: event.method,
            reason: event.reason,
          },
          'Stellar RPC provider failed; calls move to the next one',
        );
        break;
      case 'up':
        o.logger.info(
          { endpoint: event.endpoint, method: event.method },
          'Stellar RPC provider answering again',
        );
        break;
      case 'wrong_network':
        o.logger.error(
          { alert: 'rpc_wrong_network', endpoint: event.endpoint, reason: event.reason },
          'Stellar RPC provider serves another network; it will not be used',
        );
        break;
      case 'all_down':
        o.logger.error(
          { alert: 'rpc_unavailable', method: event.method, reason: event.reason },
          'no Stellar RPC provider is answering',
        );
        break;
    }
    o.onChange?.();
    if (o.record === undefined) return;
    const entry: RpcEventRecord = {
      endpoint: event.kind === 'all_down' ? '*' : event.endpoint,
      kind: event.kind,
      method: event.kind === 'wrong_network' ? null : event.method,
      reason: event.kind === 'up' ? null : event.reason,
    };
    o.record(entry).then(
      () => {
        recordFailing = false;
      },
      (error: unknown) => {
        if (recordFailing) return;
        recordFailing = true;
        o.logger.warn(
          { reason: errorText(error) },
          'could not store the RPC event for the dashboard (migration 0007 applied?)',
        );
      },
    );
  };
}
