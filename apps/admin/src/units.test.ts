import { describe, expect, it } from 'vitest';
import { loadAdminConfig } from './admin-config.js';
import { html, raw } from './html.js';
import { createStatusProbes, endpointLabels } from './status.js';
import { fiat, usdc, when } from './views.js';

const ALB =
  'arn:aws:elasticloadbalancing:eu-west-1:123456789012:loadbalancer/app/test-alb/0123456789abcdef';

const valid = {
  NODE_ENV: 'production',
  ADMIN_BASE_PATH: '/ops',
  ADMIN_ALLOWED_EMAILS: 'Owner@Example.com, second@example.com',
  ADMIN_ALB_ARN: ALB,
  DATABASE_URL_READONLY: 'postgresql://rp_readonly@localhost/postgres',
  RP_STELLAR_NETWORK: 'mainnet',
  MERCHANT_ADDRESS: `G${'A'.repeat(55)}`,
};

describe('loadAdminConfig', () => {
  it('loads a production config behind the load balancer', () => {
    const result = loadAdminConfig(valid);
    if (!result.ok) throw new Error(result.error.join('; '));
    expect(result.value.auth).toEqual({
      mode: 'alb',
      albArn: ALB,
      region: 'eu-west-1',
      logoutUrl: null,
    });
    expect([...result.value.allowedEmails]).toEqual(['owner@example.com', 'second@example.com']);
    expect(result.value.horizonUrl).toBe('https://horizon.stellar.org');
    expect(result.value.usdcIssuer).toMatch(/^GA5ZSEJ/);
  });

  it.each<[string, Record<string, string | undefined>, string]>([
    ['dev sign-in in production', { ADMIN_AUTH: 'dev', ADMIN_DEV_EMAIL: 'a@b.co' }, 'ADMIN_AUTH'],
    ['no load balancer', { ADMIN_ALB_ARN: undefined }, 'ADMIN_ALB_ARN'],
    ['a base path with a slash inside', { ADMIN_BASE_PATH: '/a/b' }, 'ADMIN_BASE_PATH'],
    ['no allowed emails', { ADMIN_ALLOWED_EMAILS: ' , ' }, 'ADMIN_ALLOWED_EMAILS'],
    ['an http logout URL', { ADMIN_LOGOUT_URL: 'http://x.example/logout' }, 'ADMIN_LOGOUT_URL'],
  ])('rejects %s', (_name, override, variable) => {
    const result = loadAdminConfig({ ...valid, ...override });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.some((e) => e.startsWith(variable))).toBe(true);
  });

  it('allows dev sign-in outside production', () => {
    const result = loadAdminConfig({
      ...valid,
      NODE_ENV: 'development',
      ADMIN_AUTH: 'dev',
      ADMIN_DEV_EMAIL: 'Dev@Example.com',
      ADMIN_ALB_ARN: undefined,
    });
    expect(result.ok && result.value.auth).toEqual({ mode: 'dev', devEmail: 'dev@example.com' });
  });

  it('probes no RPC on mainnet until one is configured, then primary first', () => {
    const plain = loadAdminConfig(valid);
    expect(plain.ok && plain.value.rpcUrls).toEqual([]);
    const result = loadAdminConfig({
      ...valid,
      RP_STELLAR_RPC_URL: 'https://a.example',
      RP_STELLAR_RPC_FALLBACK_URLS: 'https://b.example, https://a.example',
    });
    expect(result.ok && result.value.rpcUrls).toEqual(['https://a.example', 'https://b.example']);
  });

  it('defaults to the public RPC on testnet', () => {
    const result = loadAdminConfig({ ...valid, RP_STELLAR_NETWORK: 'testnet' });
    expect(result.ok && result.value.rpcUrls).toEqual(['https://soroban-testnet.stellar.org']);
  });

  it('refuses fallbacks without a primary', () => {
    const result = loadAdminConfig({ ...valid, RP_STELLAR_RPC_FALLBACK_URLS: 'https://b.example' });
    expect(!result.ok && result.error[0]).toMatch(/^RP_STELLAR_RPC_URL/);
  });
});

describe('createStatusProbes', () => {
  const MAINNET = 'Public Global Stellar Network ; September 2015';
  type Answer = { status?: number; body?: unknown } | Error;
  const fakeFetch =
    (answers: Record<string, Answer | ((method: string) => Answer)>): typeof fetch =>
    (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const host = new URL(url).host;
      const entry = new Map(Object.entries(answers)).get(host);
      const method =
        typeof init?.body === 'string'
          ? ((JSON.parse(init.body) as { method?: string }).method ?? '')
          : '';
      const a = typeof entry === 'function' ? entry(method) : entry;
      if (a === undefined) return Promise.reject(new TypeError('fetch failed'));
      if (a instanceof Error) return Promise.reject(a);
      return Promise.resolve(
        new Response(JSON.stringify(a.body ?? {}), { status: a.status ?? 200 }),
      );
    };
  const rpcOk = (passphrase: string, sequence: number) => (method: string) => ({
    body: {
      jsonrpc: '2.0',
      id: 1,
      result: method === 'getNetwork' ? { passphrase, protocolVersion: 30 } : { sequence, id: 'x' },
    },
  });

  it('reports each provider by host, with the reason it fails', async () => {
    const tls = Object.assign(new TypeError('fetch failed'), {
      cause: { code: 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR' },
    });
    const probes = createStatusProbes({
      horizonUrl: 'https://horizon.example',
      merchant: 'G',
      usdcIssuer: 'G',
      apiReadyUrl: null,
      passphrase: MAINNET,
      rpcUrls: [
        'https://dead.example/api-key-in-path/',
        'https://ok.example',
        'https://testnet.example',
        'https://limited.example',
        'https://slow.example',
      ],
      fetch: fakeFetch({
        'dead.example': tls,
        'ok.example': rpcOk(MAINNET, 100),
        'testnet.example': rpcOk('Test SDF Network ; September 2015', 100),
        'limited.example': { status: 429 },
        'slow.example': new DOMException('timed out', 'TimeoutError'),
        'horizon.example': { body: { history_latest_ledger: 99 } },
      }),
    });
    const rpc = await probes.rpc();
    expect(rpc.map((p) => [p.endpoint, p.role, p.ok, p.error])).toEqual([
      ['dead.example', 'primary', false, 'unreachable (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)'],
      ['ok.example', 'fallback', true, null],
      ['testnet.example', 'fallback', false, 'serves another network; never used'],
      ['limited.example', 'fallback', false, 'HTTP 429'],
      ['slow.example', 'fallback', false, 'timed out after 4 s'],
    ]);
    expect(rpc[1]).toMatchObject({ protocolVersion: 30, latestLedger: 100, networkMatches: true });
    expect(JSON.stringify(rpc)).not.toContain('api-key-in-path');
    expect(await probes.horizon()).toMatchObject({
      endpoint: 'horizon.example',
      ok: true,
      latestLedger: 99,
    });
  });

  it('reports JSON-RPC errors and a Horizon outage', async () => {
    const probes = createStatusProbes({
      horizonUrl: 'https://horizon.example',
      merchant: 'G',
      usdcIssuer: 'G',
      apiReadyUrl: null,
      rpcUrls: ['https://err.example'],
      fetch: fakeFetch({
        'err.example': { body: { error: { code: -32603, message: 'internal' } } },
        'horizon.example': { status: 503 },
      }),
    });
    expect((await probes.rpc())[0]?.error).toBe('RPC error -32603: internal');
    expect(await probes.horizon()).toMatchObject({ ok: false, error: 'HTTP 503' });
  });

  it('caches probes for 30 seconds', async () => {
    let calls = 0;
    let t = 0;
    const probes = createStatusProbes({
      horizonUrl: 'https://horizon.example',
      merchant: 'G',
      usdcIssuer: 'G',
      apiReadyUrl: null,
      rpcUrls: ['https://ok.example'],
      now: () => t,
      fetch: (input, init) => {
        calls += 1;
        return fakeFetch({ 'ok.example': rpcOk(MAINNET, 1) })(input, init);
      },
    });
    await probes.rpc();
    await probes.rpc();
    expect(calls).toBe(2); // getNetwork + getLatestLedger, once
    t += 30_001;
    await probes.rpc();
    expect(calls).toBe(4);
  });
});

describe('endpointLabels', () => {
  it('keeps hosts only and tells repeated hosts apart', () => {
    expect(
      endpointLabels(['https://k@a.example:8443/key', 'https://a.example:8443/other', 'nope']),
    ).toEqual(['a.example:8443', 'a.example:8443#2', 'invalid-url']);
  });
});

describe('html', () => {
  it('escapes interpolated values but not nested fragments', () => {
    const evil = '<script>alert("x")</script>';
    const out = html`<p title="${evil}">${evil}${html`<b>${'&'}</b>`}${raw('<i>ok</i>')}</p>`;
    expect(out.toString()).toBe(
      '<p title="&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<b>&amp;</b><i>ok</i></p>',
    );
  });

  it('joins arrays and drops null, undefined and false', () => {
    expect(html`${['a', html`<br />`, null, undefined, false, 0]}`.toString()).toBe('a<br />0');
  });
});

describe('formatting', () => {
  it('shows USDC with at least two decimals', () => {
    expect(usdc(1_000_000n)).toBe('0.10');
    expect(usdc(10_165_431n)).toBe('1.0165431');
    expect(usdc(0n)).toBe('0.00');
  });

  it('shows fiat from minor units', () => {
    expect(fiat('USD', 10n)).toBe('0.10 USD');
    expect(fiat('GHS', 123_456n)).toBe('1234.56 GHS');
    expect(fiat('XOF', 500n)).toBe('500 XOF');
  });

  it('shows times in UTC', () => {
    expect(when(new Date('2026-10-28T13:55:13Z'))).toBe('2026-10-28 13:55 UTC');
    expect(when(null)).toBe('—');
  });
});
