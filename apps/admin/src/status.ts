/** Live facts from outside the database, each failing soft (the page still renders). */
export interface StatusProbes {
  /** Treasury balances from Horizon, as decimal strings; null when Horizon is unreachable. */
  treasury(): Promise<TreasuryBalances | null>;
  /** The API's readiness checks; null when the URL is not configured or unreachable. */
  apiReady(): Promise<ApiReady | null>;
  /** Each configured Stellar RPC provider, probed live; empty when none is configured. */
  rpc(): Promise<readonly RpcProbe[]>;
  /** Horizon (payment ingestion and treasury balances), probed live. */
  horizon(): Promise<HorizonProbe>;
}

export interface TreasuryBalances {
  readonly usdc: string | null;
  readonly xlm: string;
}

export interface ApiReady {
  readonly ready: boolean;
  readonly checks: Readonly<Record<string, boolean>>;
}

export interface RpcProbe {
  /** Host only: provider URLs can carry an API key, which must never reach the page. */
  readonly endpoint: string;
  readonly role: 'primary' | 'fallback';
  /** Answered, on the configured network, with a ledger. */
  readonly ok: boolean;
  /** null when it did not answer. */
  readonly networkMatches: boolean | null;
  readonly protocolVersion: number | null;
  readonly latestLedger: number | null;
  readonly latencyMs: number | null;
  /** Why it is not ok, in plain words (timeout, HTTP 429, TLS refused, …). */
  readonly error: string | null;
}

export interface HorizonProbe {
  readonly endpoint: string;
  readonly ok: boolean;
  readonly latestLedger: number | null;
  readonly latencyMs: number | null;
  readonly error: string | null;
}

const TIMEOUT_MS = 4000;
const CACHE_MS = 30_000;

/** Caches a slow lookup for `ms`, so reloading the overview does not hammer Horizon. */
function cached<T>(ms: number, now: () => number, load: () => Promise<T>): () => Promise<T> {
  let value: { at: number; data: T } | null = null;
  return async () => {
    if (value !== null && now() - value.at < ms) return value.data;
    const data = await load();
    value = { at: now(), data };
    return data;
  };
}

/** `https://key@host:8443/abc` → `host:8443`; a repeated host gets `#2`, `#3`, … */
export function endpointLabels(urls: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return urls.map((u) => {
    let host: string;
    try {
      host = new URL(u).host;
    } catch {
      host = 'invalid-url';
    }
    const n = (seen.get(host) ?? 0) + 1;
    seen.set(host, n);
    return n === 1 ? host : `${host}#${String(n)}`;
  });
}

class ProbeError extends Error {}

/** A failure in plain words, without any URL (a provider URL may contain its key). */
export function probeError(error: unknown): string {
  const text = ((): string => {
    if (error instanceof ProbeError) return error.message;
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError'))
      return `timed out after ${String(TIMEOUT_MS / 1000)} s`;
    if (error instanceof TypeError) {
      // undici puts the reason (ENOTFOUND, ECONNREFUSED, a TLS alert, …) on `cause`.
      const cause: unknown = error.cause;
      const code =
        typeof cause === 'object' && cause !== null
          ? new Map<string, unknown>(Object.entries(cause)).get('code')
          : undefined;
      return typeof code === 'string' ? `unreachable (${code})` : 'unreachable';
    }
    if (error instanceof SyntaxError) return 'answered with something other than JSON';
    return error instanceof Error ? error.message : 'unknown error';
  })();
  return text
    .slice(0, 800)
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>')
    .slice(0, 200);
}

async function rpcCall(
  doFetch: typeof fetch,
  url: string,
  method: string,
): Promise<Map<string, unknown>> {
  const res = await doFetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new ProbeError(`HTTP ${String(res.status)}`);
  const body = (await res.json()) as {
    result?: unknown;
    error?: { code?: unknown; message?: unknown };
  };
  if (body.error !== undefined) {
    const { code, message } = body.error;
    throw new ProbeError(
      `RPC error${typeof code === 'number' ? ` ${String(code)}` : ''}${typeof message === 'string' ? `: ${message}` : ''}`,
    );
  }
  if (typeof body.result !== 'object' || body.result === null)
    throw new ProbeError(`no result for ${method}`);
  return new Map(Object.entries(body.result));
}

export function createStatusProbes(o: {
  readonly horizonUrl: string;
  readonly merchant: string;
  readonly usdcIssuer: string;
  readonly apiReadyUrl: string | null;
  readonly rpcUrls?: readonly string[];
  /** The configured network's passphrase; an RPC serving another one is flagged. */
  readonly passphrase?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}): StatusProbes {
  const doFetch = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  const rpcUrls = o.rpcUrls ?? [];
  const labels = endpointLabels(rpcUrls);

  const probeRpc = async (url: string, i: number): Promise<RpcProbe> => {
    const base = {
      endpoint: labels.at(i) ?? 'unknown',
      role: i === 0 ? ('primary' as const) : ('fallback' as const),
    };
    const started = now();
    try {
      const network = await rpcCall(doFetch, url, 'getNetwork');
      const latencyMs = now() - started;
      const passphrase = network.get('passphrase');
      const protocol = network.get('protocolVersion');
      const networkMatches = o.passphrase === undefined || passphrase === o.passphrase;
      const ledger = await rpcCall(doFetch, url, 'getLatestLedger');
      const sequence = ledger.get('sequence');
      const latestLedger = typeof sequence === 'number' ? sequence : null;
      return {
        ...base,
        ok: networkMatches && latestLedger !== null,
        networkMatches,
        protocolVersion: typeof protocol === 'number' ? protocol : null,
        latestLedger,
        latencyMs,
        error: networkMatches
          ? latestLedger === null
            ? 'no latest ledger'
            : null
          : 'serves another network; never used',
      };
    } catch (error) {
      return {
        ...base,
        ok: false,
        networkMatches: null,
        protocolVersion: null,
        latestLedger: null,
        latencyMs: null,
        error: probeError(error),
      };
    }
  };

  return {
    treasury: cached(CACHE_MS, now, async () => {
      try {
        const res = await doFetch(`${o.horizonUrl}/accounts/${o.merchant}`, {
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const account = (await res.json()) as {
          balances?: {
            asset_type: string;
            asset_code?: string;
            asset_issuer?: string;
            balance: string;
          }[];
        };
        const balances = account.balances ?? [];
        const usdc = balances.find(
          (b) => b.asset_code === 'USDC' && b.asset_issuer === o.usdcIssuer,
        );
        const xlm = balances.find((b) => b.asset_type === 'native');
        return { usdc: usdc?.balance ?? null, xlm: xlm?.balance ?? '0' };
      } catch {
        return null;
      }
    }),
    apiReady: async () => {
      const url = o.apiReadyUrl;
      if (url === null) return null;
      try {
        const res = await doFetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        const body = (await res.json()) as { checks?: Record<string, unknown> };
        const checks = Object.fromEntries(
          Object.entries(body.checks ?? {}).map(([k, v]) => [k, v === true]),
        );
        return { ready: res.ok, checks };
      } catch {
        return null;
      }
    },
    rpc: cached(CACHE_MS, now, () => Promise.all(rpcUrls.map(probeRpc))),
    horizon: cached(CACHE_MS, now, async () => {
      const endpoint = endpointLabels([o.horizonUrl])[0] ?? 'horizon';
      const started = now();
      try {
        const res = await doFetch(o.horizonUrl, { signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new ProbeError(`HTTP ${String(res.status)}`);
        const latencyMs = now() - started;
        const json: unknown = await res.json();
        if (typeof json !== 'object' || json === null) throw new ProbeError('unexpected answer');
        const body = new Map<string, unknown>(Object.entries(json));
        const ledger = body.get('history_latest_ledger');
        const latestLedger = typeof ledger === 'number' ? ledger : null;
        return {
          endpoint,
          ok: latestLedger !== null,
          latestLedger,
          latencyMs,
          error: latestLedger === null ? 'no latest ledger' : null,
        };
      } catch (error) {
        return {
          endpoint,
          ok: false,
          latestLedger: null,
          latencyMs: null,
          error: probeError(error),
        };
      }
    }),
  };
}
