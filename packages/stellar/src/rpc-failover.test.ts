import { describe, expect, it } from 'vitest';
import {
  createFailoverRpc,
  createRpcEventReporter,
  rpcFailureReason,
  RpcUnavailableError,
  type RpcEndpointEvent,
  type RpcEventRecord,
  type StellarRpc,
} from './rpc-failover.js';

const MAINNET = 'Public Global Stellar Network ; September 2015';
const TESTNET = 'Test SDF Network ; September 2015';

/** What the SDK's HTTP client rejects with. */
const axiosError = (extra: Record<string, unknown>): Record<string, unknown> => ({
  isAxiosError: true,
  message: 'fetch failed',
  ...extra,
});
const unreachable = axiosError({});
const http = (status: number) => axiosError({ message: 'x', response: { status } });

interface Stub {
  passphrase: string;
  /** Thrown by getNetwork and getLatestLedger while set. */
  fail: unknown;
  calls: string[];
}

function stubs(...defs: Partial<Stub>[]): {
  readonly byUrl: Map<string, Stub>;
  readonly urls: string[];
  readonly connect: (url: string) => StellarRpc;
} {
  const byUrl = new Map<string, Stub>();
  const urls = defs.map((d, i) => {
    const url = `https://rpc${String(i)}.example/secret-key-${String(i)}`;
    byUrl.set(url, { passphrase: MAINNET, fail: null, calls: [], ...d });
    return url;
  });
  const connect = (url: string): StellarRpc => {
    const s = byUrl.get(url);
    if (s === undefined) throw new Error('unknown url');
    const guard = async <T>(name: string, value: T): Promise<T> => {
      s.calls.push(name);
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- mimics the SDK, which rejects with plain objects
      if (s.fail !== null) throw s.fail;
      return Promise.resolve(value);
    };
    const unused = (): Promise<never> => Promise.reject(new Error('unused'));
    return {
      getNetwork: () => guard('getNetwork', { passphrase: s.passphrase, protocolVersion: 30 }),
      getLatestLedger: () =>
        guard('getLatestLedger', {
          id: 'x',
          sequence: 100 + urls.indexOf(url),
          protocolVersion: 30,
        }),
      getAccount: async (address: string) => {
        await guard('getAccount', null);
        throw new Error(`Account not found: ${address}`);
      },
      getEvents: unused,
      getTransaction: unused,
      getLedgerEntries: unused,
      simulateTransaction: unused,
      prepareTransaction: unused,
      sendTransaction: unused,
    } as unknown as StellarRpc;
  };
  return { byUrl, urls, connect };
}

function setup(...defs: Partial<Stub>[]) {
  const s = stubs(...defs);
  let t = 1_000_000;
  const events: RpcEndpointEvent[] = [];
  const client = createFailoverRpc({
    urls: s.urls,
    expectedPassphrase: MAINNET,
    cooldownMs: 1000,
    maxCooldownMs: 4000,
    now: () => t,
    onEvent: (e) => events.push(e),
    connect: s.connect,
  });
  const stub = (i: number): Stub => {
    const v = s.byUrl.get(s.urls.at(i) ?? '');
    if (v === undefined) throw new Error('no stub');
    return v;
  };
  return {
    client,
    events,
    stub,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('rpcFailureReason', () => {
  it.each<[string, unknown, string | null]>([
    ['unreachable host', unreachable, 'unreachable: fetch failed'],
    ['HTTP 429', http(429), 'HTTP 429'],
    ['HTTP 503', http(503), 'HTTP 503'],
    ['HTTP 404 (endpoint removed)', http(404), 'HTTP 404'],
    ['client timeout', axiosError({ code: 'ECONNABORTED' }), 'timed out'],
    ['abort timeout', new DOMException('aborted', 'TimeoutError'), 'timed out'],
    ['JSON-RPC internal error', { code: -32603, message: 'boom' }, 'RPC error -32603: boom'],
    ['JSON-RPC invalid params', { code: -32602, message: 'bad' }, null],
    ['account not found', new Error('Account not found: G…'), null],
    ['not an object', 'nope', null],
  ])('%s', (_name, error, expected) => {
    expect(rpcFailureReason(error)).toBe(expected);
  });

  it('never repeats a URL (provider keys live in paths)', () => {
    const reason = rpcFailureReason(
      axiosError({ message: 'connect to https://host.example/abc123key failed' }),
    );
    expect(reason).not.toContain('abc123key');
    expect(reason).toContain('<url>');
  });
});

describe('createFailoverRpc', () => {
  it('uses the primary while it answers', async () => {
    const { client, stub, events } = setup({}, {});
    expect((await client.getLatestLedger()).sequence).toBe(100);
    expect((await client.getLatestLedger()).sequence).toBe(100);
    expect(stub(1).calls).toEqual([]);
    // The network is checked once, before first use.
    expect(stub(0).calls).toEqual(['getNetwork', 'getLatestLedger', 'getLatestLedger']);
    expect(events).toEqual([]);
  });

  it('moves a failing call to the fallback and reports why, by host only', async () => {
    const { client, stub, events } = setup({ fail: unreachable }, {});
    expect((await client.getLatestLedger()).sequence).toBe(101);
    expect(events).toEqual([
      {
        kind: 'down',
        endpoint: 'rpc0.example',
        method: 'getLatestLedger',
        reason: 'unreachable: fetch failed',
      },
    ]);
    const [primary, fallback] = client.status();
    expect(primary).toMatchObject({ role: 'primary', state: 'down', consecutiveFailures: 1 });
    expect(fallback).toMatchObject({ role: 'fallback', state: 'up' });
    expect(JSON.stringify(client.status())).not.toContain('secret-key');
    expect(stub(1).calls).toEqual(['getNetwork', 'getLatestLedger']);
  });

  it('skips a failed endpoint while it backs off, then returns to it once it recovers', async () => {
    const { client, stub, events, advance } = setup({ fail: http(503) }, {});
    await client.getLatestLedger();
    stub(0).calls.length = 0;
    await client.getLatestLedger();
    expect(stub(0).calls).toEqual([]); // still backing off

    stub(0).fail = null;
    advance(1001);
    expect((await client.getLatestLedger()).sequence).toBe(100);
    expect(events.map((e) => e.kind)).toEqual(['down', 'up']);
    expect(client.status()[0]).toMatchObject({
      state: 'up',
      consecutiveFailures: 0,
      retryAt: null,
    });
  });

  it('doubles the back-off per consecutive failure, up to the cap', async () => {
    const { client, advance } = setup({ fail: unreachable }, {});
    const backoff = (): number =>
      (client.status()[0]?.retryAt?.getTime() ?? 0) -
      (client.status()[0]?.lastErrorAt?.getTime() ?? 0);
    await client.getLatestLedger();
    expect(backoff()).toBe(1000);
    for (const expected of [2000, 4000, 4000]) {
      advance(5000);
      await client.getLatestLedger();
      expect(backoff()).toBe(expected);
    }
  });

  it('throws RpcUnavailableError naming every host and reason when all fail', async () => {
    const { client, events } = setup({ fail: unreachable }, { fail: http(429) });
    const error = await client.getLatestLedger().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RpcUnavailableError);
    expect((error as Error).message).toBe(
      'no Stellar RPC provider answered getLatestLedger: rpc0.example (unreachable: fetch failed); rpc1.example (HTTP 429)',
    );
    expect(events.map((e) => e.kind)).toEqual(['down', 'down', 'all_down']);
    // Reported once per outage, not once per call.
    await client.getLatestLedger().catch(() => undefined);
    expect(events.filter((e) => e.kind === 'all_down')).toHaveLength(1);
  });

  it('still tries backing-off endpoints when nothing else is left', async () => {
    const { client, stub } = setup({ fail: unreachable });
    await client.getLatestLedger().catch(() => undefined);
    stub(0).fail = null;
    // Inside the back-off window, but it is the only endpoint: try it rather than fail.
    expect((await client.getLatestLedger()).sequence).toBe(100);
  });

  it('never uses an endpoint that serves another network', async () => {
    const { client, stub, events } = setup({ passphrase: TESTNET }, {});
    expect((await client.getLatestLedger()).sequence).toBe(101);
    expect(stub(0).calls).toEqual(['getNetwork']);
    expect(events[0]).toMatchObject({ kind: 'wrong_network', endpoint: 'rpc0.example' });
    await client.getLatestLedger();
    expect(stub(0).calls).toEqual(['getNetwork']);
    expect(client.status()[0]?.state).toBe('wrong_network');
  });

  it('rethrows request errors without failing over or marking the provider down', async () => {
    const { client, stub, events } = setup({}, {});
    await expect(client.getAccount('GABC')).rejects.toThrow('Account not found');
    expect(stub(1).calls).toEqual([]);
    expect(client.status()[0]?.state).toBe('up');
    expect(events).toEqual([]);
  });

  it('verifyAll checks every endpoint and reports an outage when none answers', async () => {
    const ok = setup({}, { fail: unreachable }, { passphrase: TESTNET });
    const status = await ok.client.verifyAll();
    expect(status.map((s) => s.state)).toEqual(['up', 'down', 'wrong_network']);

    const none = setup({ fail: unreachable }, { fail: http(403) });
    await none.client.verifyAll();
    expect(none.events.at(-1)).toMatchObject({
      kind: 'all_down',
      reason: 'rpc0.example (unreachable: fetch failed); rpc1.example (HTTP 403)',
    });
  });

  it('labels two endpoints on one host apart', () => {
    const s = stubs({}, {});
    const client = createFailoverRpc({
      urls: ['https://same.example/a', 'https://same.example/b'],
      expectedPassphrase: MAINNET,
      connect: () => s.connect(s.urls[0] ?? ''),
    });
    expect(client.status().map((e) => e.endpoint)).toEqual(['same.example', 'same.example#2']);
  });

  it('keeps working when the event handler throws', async () => {
    const s = stubs({ fail: unreachable }, {});
    const client = createFailoverRpc({
      urls: s.urls,
      expectedPassphrase: MAINNET,
      connect: s.connect,
      onEvent: () => {
        throw new Error('logger broke');
      },
    });
    expect((await client.getLatestLedger()).sequence).toBe(101);
  });

  it('requires at least one URL', () => {
    expect(() => createFailoverRpc({ urls: [], expectedPassphrase: MAINNET })).toThrow(RangeError);
  });
});

describe('createRpcEventReporter', () => {
  const logger = () => {
    const lines: { level: string; obj: object; msg: string }[] = [];
    const at =
      (level: string) =>
      (obj: object, msg: string): void => {
        lines.push({ level, obj, msg });
      };
    return { lines, log: { info: at('info'), warn: at('warn'), error: at('error') } };
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('logs alerts and records each state change', async () => {
    const { lines, log } = logger();
    const records: RpcEventRecord[] = [];
    let changes = 0;
    const report = createRpcEventReporter({
      logger: log,
      record: (e) => {
        records.push(e);
        return Promise.resolve();
      },
      onChange: () => {
        changes += 1;
      },
    });
    report({ kind: 'down', endpoint: 'a.example', method: 'getEvents', reason: 'HTTP 503' });
    report({ kind: 'up', endpoint: 'a.example', method: 'getEvents' });
    report({ kind: 'wrong_network', endpoint: 'b.example', reason: 'serves testnet' });
    report({ kind: 'all_down', method: 'sendTransaction', reason: 'a (x); b (y)' });
    await flush();
    expect(lines.map((l) => [l.level, (l.obj as { alert?: string }).alert])).toEqual([
      ['warn', 'rpc_endpoint_down'],
      ['info', undefined],
      ['error', 'rpc_wrong_network'],
      ['error', 'rpc_unavailable'],
    ]);
    expect(records).toEqual([
      { endpoint: 'a.example', kind: 'down', method: 'getEvents', reason: 'HTTP 503' },
      { endpoint: 'a.example', kind: 'up', method: 'getEvents', reason: null },
      { endpoint: 'b.example', kind: 'wrong_network', method: null, reason: 'serves testnet' },
      { endpoint: '*', kind: 'all_down', method: 'sendTransaction', reason: 'a (x); b (y)' },
    ]);
    expect(changes).toBe(4);
  });

  it('warns once per streak when the event cannot be stored, and never throws', async () => {
    const { lines, log } = logger();
    let failing = true;
    const report = createRpcEventReporter({
      logger: log,
      record: () =>
        failing
          ? Promise.reject(new Error('relation "rpc_endpoint_events" does not exist'))
          : Promise.resolve(),
    });
    const event = { kind: 'up', endpoint: 'a', method: 'm' } as const;
    report(event);
    report(event);
    await flush();
    const warnings = () => lines.filter((l) => l.msg.startsWith('could not store'));
    expect(warnings()).toHaveLength(1);
    failing = false;
    report(event);
    await flush();
    failing = true;
    report(event);
    await flush();
    expect(warnings()).toHaveLength(2);
  });
});
