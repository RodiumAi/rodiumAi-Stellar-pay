import { err, ok } from '@rp/core/result';
import { createLogger } from '@rp/security/logger';
import { describe, expect, it, vi } from 'vitest';
import type {
  AdminQueries,
  Overview,
  PaymentDetail,
  PaymentFilter,
  PaymentRow,
  RpcEventRow,
} from './queries.js';
import type { BrandAssets } from './brand.js';
import { buildServer, type AdminDeps } from './server.js';
import type { RpcProbe, StatusProbes } from './status.js';

const BASE = '/ops';
const OWNER = 'owner@example.com';
const ID = '01a182c6-eeaa-79fd-bd3c-9a3d18f21fe5';

const row: PaymentRow = {
  id: ID,
  merchantOrderId: '<img src=x onerror=alert(1)>',
  description: 'Pilot',
  status: 'confirmed',
  fiatCurrency: 'USD',
  fiatAmountMinor: 10n,
  amountDue: 1_000_000n,
  amountReceived: 1_000_000n,
  createdAt: new Date('2026-10-28T13:50:37Z'),
  confirmedAt: new Date('2026-10-28T13:55:13Z'),
};

const overview: Overview = {
  day: { created: 2, confirmed: 1, confirmedVolume: 1_000_000n },
  week: { created: 2, confirmed: 1, confirmedVolume: 1_000_000n },
  openPayments: 1,
  receiptsUnmatched: 0,
  webhooksPending: 1,
  webhooksDead: 0,
  workerLeaseExpiresAt: new Date('2026-10-29T00:01:00Z'),
  lastIngestedLedger: 65_181_600,
  recent: [row],
};

const detail: PaymentDetail = {
  ...row,
  memo: 'RP0123456789AB',
  destination: `G${'B'.repeat(55)}`,
  fxRate: '1.000000000000000000',
  returnUrl: 'https://example.com/return',
  expiresAt: new Date('2026-10-28T14:10:37Z'),
  updatedAt: new Date('2026-10-28T13:55:13Z'),
  receipts: [],
  webhooks: [],
  audit: [],
};

const upProbe: RpcProbe = {
  endpoint: 'rpc.lightsail.network',
  role: 'primary',
  ok: true,
  networkMatches: true,
  protocolVersion: 30,
  latestLedger: 66_124_846,
  latencyMs: 120,
  error: null,
};

const downProbe: RpcProbe = {
  endpoint: 'dead-provider.example',
  role: 'primary',
  ok: false,
  networkMatches: null,
  protocolVersion: null,
  latestLedger: null,
  latencyMs: null,
  error: 'unreachable (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)',
};

const rpcEvent: RpcEventRow = {
  id: '01a182c6-eeaa-79fd-bd3c-9a3d18f21fe6',
  service: 'worker',
  endpoint: 'dead-provider.example',
  kind: 'down',
  method: 'getNetwork',
  reason: '<b>unreachable</b>: fetch failed',
  occurredAt: new Date('2026-12-14T13:13:31Z'),
};

function setup(overrides: Partial<AdminDeps> = {}, rpc: readonly RpcProbe[] = [upProbe]) {
  const queries = {
    overview: vi.fn(() => Promise.resolve(overview)),
    payments: vi.fn<(filter: PaymentFilter) => Promise<readonly PaymentRow[]>>(() =>
      Promise.resolve([row]),
    ),
    payment: vi.fn((id: string) => Promise.resolve(id === ID ? detail : null)),
    receipts: vi.fn(() => Promise.resolve([])),
    webhooks: vi.fn(() => Promise.resolve([])),
    rpcEvents: vi.fn<(before: string | null) => Promise<readonly RpcEventRow[] | null>>(() =>
      Promise.resolve([rpcEvent]),
    ),
  } satisfies AdminQueries;
  const probes: StatusProbes = {
    treasury: () => Promise.resolve({ usdc: '0.1000000', xlm: '18.7299466' }),
    apiReady: () => Promise.resolve({ ready: true, checks: { database: true } }),
    rpc: () => Promise.resolve(rpc),
    horizon: () =>
      Promise.resolve({
        endpoint: 'horizon.stellar.org',
        ok: true,
        latestLedger: 66_124_846,
        latencyMs: 80,
        error: null,
      }),
  };
  const authenticate = vi.fn((token: string | undefined) =>
    Promise.resolve(
      token === 'good'
        ? ok({ email: OWNER })
        : token === 'stranger'
          ? ok({ email: 'stranger@example.com' })
          : err('missing' as const),
    ),
  );
  const app = buildServer({
    basePath: BASE,
    network: 'mainnet',
    treasury: `G${'B'.repeat(55)}`,
    allowedEmails: new Set([OWNER]),
    logoutUrl: 'https://login.example.com/logout?client_id=x',
    authenticate,
    queries,
    probes,
    logger: createLogger({ level: 'silent', service: 'admin' }),
    now: () => new Date('2026-10-29T00:00:00Z'),
    ...overrides,
  });
  const get = (url: string, token: string | null = 'good') =>
    app.inject({
      method: 'GET',
      url,
      headers: token === null ? {} : { 'x-amzn-oidc-data': token },
    });
  return { app, queries, authenticate, get };
}

describe('admin server', () => {
  it('requires a verified sign-in on every dashboard path', async () => {
    const { get } = setup();
    for (const path of [
      BASE,
      `${BASE}/`,
      `${BASE}/payments`,
      `${BASE}/admin.css`,
      `${BASE}/assets/favicon.svg`,
      `${BASE}/theme?set=dark`,
      `${BASE}/x`,
    ]) {
      expect((await get(path, null)).statusCode).toBe(401);
    }
  });

  it('refuses a signed-in account that is not on the allow-list', async () => {
    const res = await setup().get(BASE, 'stranger');
    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('Treasury');
  });

  it('renders the overview with strict security headers and escaped data', async () => {
    const res = await setup().get(BASE);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toContain('Mainnet · real money');
    expect(res.body).toContain('0.1000000');
    expect(res.body).toContain('running');
    expect(res.body).not.toContain('<img src=x');
    expect(res.body).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(res.body).toContain(OWNER);
  });

  it('passes only valid filters to the database', async () => {
    const { get, queries } = setup();
    await get(`${BASE}/payments?status=confirmed&q=%20order-1%20&before=${ID.toUpperCase()}`);
    expect(queries.payments).toHaveBeenLastCalledWith({
      status: 'confirmed',
      search: 'order-1',
      before: ID,
    });
    await get(`${BASE}/payments?status=drop+table&before=1;--`);
    expect(queries.payments).toHaveBeenLastCalledWith({ status: null, search: null, before: null });
  });

  it('shows one payment and 404s an unknown one', async () => {
    const { get } = setup();
    const res = await get(`${BASE}/payments/${ID}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('RP0123456789AB');
    expect((await get(`${BASE}/payments/00000000-0000-4000-8000-000000000000`)).statusCode).toBe(
      404,
    );
  });

  it('defaults receipts to unmatched and webhooks to dead', async () => {
    const { get, queries } = setup();
    await get(`${BASE}/receipts?match=bogus`);
    expect(queries.receipts).toHaveBeenLastCalledWith('unmatched', null);
    await get(`${BASE}/webhooks`);
    expect(queries.webhooks).toHaveBeenLastCalledWith('dead', null);
  });

  it('signs out by clearing the load balancer session and going to the login service', async () => {
    const res = await setup().get(`${BASE}/logout`);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('https://login.example.com/logout?client_id=x');
    expect(String(res.headers['set-cookie'])).toContain('AWSELBAuthSessionCookie-0=;');
  });

  it('serves the health check without sign-in and nothing outside the dashboard path', async () => {
    const { get, authenticate } = setup();
    expect((await get('/health/live', null)).statusCode).toBe(200);
    expect((await get('/v1/payments', null)).statusCode).toBe(404);
    expect((await get('/opsx', null)).statusCode).toBe(404);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('rate-limits each client address', async () => {
    const { get } = setup({ rateLimitPerMinute: 2 });
    expect((await get(BASE)).statusCode).toBe(200);
    expect((await get(`${BASE}/payments`)).statusCode).toBe(200);
    const limited = await get(BASE);
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('rate-limits failed sign-ins before checking them', async () => {
    const { get, authenticate } = setup({ rateLimitPerMinute: 2 });
    expect((await get(BASE, 'forged')).statusCode).toBe(401);
    expect((await get(BASE, 'forged')).statusCode).toBe(401);
    expect((await get(BASE, 'forged')).statusCode).toBe(429);
    expect(authenticate).toHaveBeenCalledTimes(2);
  });

  it('hides internal errors', async () => {
    const { get } = setup({
      queries: {
        overview: () => Promise.reject(new Error('password=hunter2 connection refused')),
        payments: () => Promise.resolve([]),
        payment: () => Promise.resolve(null),
        receipts: () => Promise.resolve([]),
        webhooks: () => Promise.resolve([]),
        rpcEvents: () => Promise.resolve([]),
      },
    });
    const res = await get(BASE);
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('hunter2');
  });

  it('shows RPC health on the overview and links to Network when it is down', async () => {
    const healthy = await setup().get(BASE);
    expect(healthy.body).toContain('1 of 1 up');
    expect(healthy.body).not.toContain('Something is down');

    const down = await setup({}, [downProbe]).get(BASE);
    expect(down.body).toContain('0 of 1 up');
    expect(down.body).toContain('Something is down');
    expect(down.body).toContain(`href="${BASE}/network"`);

    const onFallback = await setup({}, [downProbe, { ...upProbe, role: 'fallback' }]).get(BASE);
    expect(onFallback.body).toContain('1 of 2 up (on fallback)');
  });

  it('shows each provider, why it fails, and the escaped failure history', async () => {
    const { get } = setup({}, [downProbe, { ...upProbe, role: 'fallback' }]);
    const res = await get(`${BASE}/network`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatch(/aria-current="page"\s*>\s*<svg[^]*?<\/svg>Network/);
    expect(res.body).toContain('unreachable (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)');
    expect(res.body).toContain('fallback 1');
    expect(res.body).toContain('The primary provider is failing; calls are running on a fallback.');
    expect(res.body).toContain('horizon.stellar.org');
    expect(res.body).toContain('2026-12-14 13:13 UTC');
    expect(res.body).toContain('&lt;b&gt;unreachable&lt;/b&gt;');
    expect(res.body).not.toContain('<b>unreachable');
  });

  it('says so when every provider is down, or none is configured', async () => {
    const allDown = await setup({}, [downProbe]).get(`${BASE}/network`);
    expect(allDown.body).toContain('No Stellar RPC provider is answering.');
    const none = await setup({}, []).get(`${BASE}/network`);
    expect(none.body).toContain('No RPC provider is configured for this dashboard');
  });

  it('explains a missing history table instead of failing', async () => {
    const { get, queries } = setup();
    queries.rpcEvents.mockResolvedValueOnce(null);
    const res = await get(`${BASE}/network?before=${rpcEvent.id.toUpperCase()}`);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('migration 0007');
    expect(queries.rpcEvents).toHaveBeenLastCalledWith(rpcEvent.id);
    await get(`${BASE}/network?before=1;drop`);
    expect(queries.rpcEvents).toHaveBeenLastCalledWith(null);
  });

  it('serves the RodiumAi brand files and fonts from its own origin only', async () => {
    const brand: BrandAssets = new Map([
      ['open-sauce-sans-400.woff', { type: 'font/woff', body: Buffer.from('wOFF') }],
      ['favicon.svg', { type: 'image/svg+xml', body: Buffer.from('<svg/>') }],
    ]);
    const { get } = setup({ brand });
    const page = await get(BASE);
    expect(page.headers['content-security-policy']).toContain("font-src 'self'");
    expect(page.headers['content-security-policy']).not.toContain('script-src');
    expect(page.body).toContain(`href="${BASE}/assets/favicon.svg"`);
    expect(page.body).toContain('class="logo"');

    const font = await get(`${BASE}/assets/open-sauce-sans-400.woff`);
    expect(font.statusCode).toBe(200);
    expect(font.headers['content-type']).toBe('font/woff');
    expect(font.headers['cache-control']).toBe('private, max-age=86400');
    expect((await get(`${BASE}/assets/..%2Fmain.js`)).statusCode).toBe(404);

    const css = await get(`${BASE}/admin.css`);
    expect(css.body).toContain(`url('${BASE}/assets/open-sauce-sans-400.woff')`);
  });

  it('falls back to a text wordmark and system fonts without the brand kit', async () => {
    const { get } = setup();
    expect((await get(BASE)).body).toContain('class="wordmark"');
    expect((await get(`${BASE}/admin.css`)).body).not.toContain('@font-face');
    expect((await get(`${BASE}/assets/favicon.svg`)).statusCode).toBe(404);
  });

  it('remembers the theme in a cookie and only returns to dashboard pages', async () => {
    const { get, app } = setup();
    const set = await get(
      `${BASE}/theme?set=dark&back=${encodeURIComponent(`${BASE}/payments?q=a`)}`,
    );
    expect(set.statusCode).toBe(302);
    expect(set.headers.location).toBe(`${BASE}/payments?q=a`);
    expect(String(set.headers['set-cookie'])).toMatch(
      /^stelpay-admin-theme=dark; Path=\/ops; Max-Age=\d+; Secure; HttpOnly; SameSite=Lax$/,
    );
    for (const back of [
      'https://evil.example',
      '//evil.example',
      `${BASE}//evil.example`,
      '/opsx',
    ]) {
      const res = await get(`${BASE}/theme?set=light&back=${encodeURIComponent(back)}`);
      expect(res.headers.location).toBe(BASE);
    }
    const reset = await get(`${BASE}/theme?set=bogus`);
    expect(String(reset.headers['set-cookie'])).toContain(
      'stelpay-admin-theme=; Path=/ops; Max-Age=0',
    );

    const dark = await app.inject({
      method: 'GET',
      url: BASE,
      headers: { 'x-amzn-oidc-data': 'good', cookie: 'a=1; stelpay-admin-theme=dark' },
    });
    expect(dark.body).toContain('<html lang="en"  data-theme="dark">');
    const tampered = await app.inject({
      method: 'GET',
      url: BASE,
      headers: { 'x-amzn-oidc-data': 'good', cookie: 'stelpay-admin-theme="><script>' },
    });
    expect(tampered.body).not.toContain('data-theme');
  });
});
