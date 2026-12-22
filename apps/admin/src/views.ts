import type { NetworkName } from '@rp/config/network';
import { minorUnitExponent, parseCurrency } from '@rp/core/money/fiat';
import { formatAmount, type Stroops } from '@rp/core/money/stroops';
import { html, raw, type Html } from './html.js';
import {
  PAYMENT_STATUSES,
  type Overview,
  type PaymentDetail,
  type PaymentFilter,
  type PaymentRow,
  type ReceiptRow,
  type RpcEventRow,
  type WebhookRow,
} from './queries.js';
import type { ApiReady, HorizonProbe, RpcProbe, TreasuryBalances } from './status.js';

/** What every page needs to draw the frame. */
export interface PageContext {
  readonly basePath: string;
  readonly network: NetworkName;
  /** The merchant (treasury) account payments go to. */
  readonly treasury: string;
  readonly email: string;
  readonly logoutHref: string | null;
  /** The page's own URL (path and query), so the theme switch can come back to it. */
  readonly url: string;
  /** Theme pinned by the theme cookie; null follows the system setting. */
  readonly theme: Theme | null;
  /** Whether the RodiumAi brand kit (fonts, logos) is served; false shows a text wordmark. */
  readonly brand: boolean;
}

export type Theme = 'light' | 'dark';

type Section = 'overview' | 'payments' | 'receipts' | 'webhooks' | 'network';

type IconName = Section | 'moon' | 'sun' | 'logout' | 'search' | 'alert' | 'info';

// Lucide-style line icons, the same family the docs use (inline, stroke = currentColor).
const ICONS: ReadonlyMap<IconName, string> = new Map(
  Object.entries({
    overview:
      '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    payments: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    receipts:
      '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
    webhooks:
      '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    network: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    logout:
      '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    alert:
      '<path d="m21.7 18-8-14a2 2 0 0 0-3.4 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  } satisfies Record<IconName, string>) as [IconName, string][],
);

function icon(name: IconName): Html {
  return raw(
    `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS.get(name) ?? ''}</svg>`,
  );
}

/** A callout above the content: `bad` (something is down), `warn`, or plain information. */
function banner(tone: 'bad' | 'warn' | null, body: Html | string): Html {
  return html`<div
    class="banner${tone === null ? '' : ` ${tone}`}"
    role="${tone === null ? 'note' : 'alert'}"
  >
    ${icon(tone === null ? 'info' : 'alert')}
    <p>${body}</p>
  </div>`;
}

/** `1000000n` → `0.10`: trailing zeros dropped, at least two decimals kept. */
export function usdc(amount: bigint): string {
  const [whole = '0', frac = ''] = formatAmount(amount as Stroops).split('.');
  return `${whole}.${frac.replace(/0+$/, '').padEnd(2, '0')}`;
}

/** Minor units → `12.50 USD`, using the currency's ISO exponent. */
export function fiat(currency: string, minor: bigint): string {
  const parsed = parseCurrency(currency);
  const exponent = parsed.ok ? minorUnitExponent(parsed.value) : 2;
  if (exponent === 0) return `${minor.toString()} ${currency}`;
  const digits = minor.toString().padStart(exponent + 1, '0');
  return `${digits.slice(0, -exponent)}.${digits.slice(-exponent)} ${currency}`;
}

/** `2026-10-28 13:55 UTC` (the dashboard is read across time zones; always UTC). */
export function when(d: Date | null): string {
  if (d === null) return '—';
  return `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function short(value: string, head = 6, tail = 4): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function explorer(network: NetworkName): string {
  return `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}`;
}

/** `late_paid` → `Late paid`: badges read in sentence case, like the docs' tags. */
function sentence(text: string): string {
  const words = text.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function badge(status: string): Html {
  return html`<span class="badge s-${status.replace(/[^a-z_]/g, '')}">${sentence(status)}</span>`;
}

const SECTION_GROUP: ReadonlyMap<Section, string> = new Map([
  ['overview', 'Operations'],
  ['payments', 'Payments'],
  ['receipts', 'Payments'],
  ['webhooks', 'Integrations'],
  ['network', 'Health'],
]);

function layout(
  ctx: PageContext,
  section: Section,
  title: string,
  body: Html,
  actions: Html | string = '',
): string {
  const b = ctx.basePath;
  const nav = (key: Section, label: string, href: string): Html =>
    html`<a class="nav-item" href="${href}" ${raw(key === section ? ' aria-current="page"' : '')}
      >${icon(key)}${label}</a
    >`;
  const back = encodeURIComponent(ctx.url);
  const mainnet = ctx.network === 'mainnet';
  const logo = ctx.brand
    ? html`<span class="logo" role="img" aria-label="RodiumAi"></span>`
    : html`<span class="wordmark">RodiumAi</span>`;
  const smallLogo = ctx.brand
    ? html`<span class="logo small" role="img" aria-label="RodiumAi"></span>`
    : html`<strong>RodiumAi</strong>`;
  return html`<!doctype html>
    <html lang="en" ${raw(ctx.theme === null ? '' : ` data-theme="${ctx.theme}"`)}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex, nofollow" />
        <title>${title} · StelPay admin</title>
        ${ctx.brand ? html`<link rel="icon" href="${b}/assets/favicon.svg" type="image/svg+xml" />` : ''}
        <link rel="stylesheet" href="${b}/admin.css" />
      </head>
      <body>
        <a class="skip" href="#content">Skip to content</a>
        <header class="topbar">
          <a class="brand" href="${b}"
            >${logo}<span class="divider"></span><span class="product">StelPay</span
            ><span class="tag">Admin</span></a
          >
          <span
            class="tag ${mainnet ? 'mainnet' : 'testnet'}"
            title="${mainnet ? 'Stellar public network: payments move real money' : 'Stellar test network'}"
            >${mainnet ? 'Mainnet · real money' : 'Testnet'}</span
          >
          <div class="top-actions">
            <a
              class="icon-btn to-dark"
              href="${b}/theme?set=dark&back=${back}"
              aria-label="Switch to dark mode"
              title="Dark mode"
              >${icon('moon')}</a
            >
            <a
              class="icon-btn to-light"
              href="${b}/theme?set=light&back=${back}"
              aria-label="Switch to light mode"
              title="Light mode"
              >${icon('sun')}</a
            >
            <span class="who" title="Signed in as ${ctx.email}"
              ><span class="avatar" aria-hidden="true">${ctx.email.slice(0, 1)}</span
              ><span class="email">${ctx.email}</span></span
            >
            ${
              ctx.logoutHref === null
                ? ''
                : html`<a class="btn sm" href="${ctx.logoutHref}"
                    >${icon('logout')}<span class="label">Sign out</span></a
                  >`
            }
          </div>
        </header>
        <div class="shell">
          <nav class="sidebar" aria-label="Admin">
            <p class="side-title">Operations</p>
            ${nav('overview', 'Overview', b)}
            <p class="side-title">Payments</p>
            ${nav('payments', 'Payments', `${b}/payments`)}
            ${nav('receipts', 'Receipts', `${b}/receipts`)}
            <p class="side-title">Integrations</p>
            ${nav('webhooks', 'Webhooks', `${b}/webhooks`)}
            <p class="side-title">Health</p>
            ${nav('network', 'Network', `${b}/network`)}
            <div class="side-foot">
              <p>Read-only view</p>
              <p>All times in UTC</p>
            </div>
          </nav>
          <main id="content" class="page">
            <div class="page-head">
              <div>
                <span class="tag">${SECTION_GROUP.get(section) ?? ''}</span>
                <h1>${title}</h1>
              </div>
              ${actions}
            </div>
            ${body}
            <footer class="site-foot">
              <span class="by-rodiumai"><span>A product of</span>${smallLogo}</span>
              <span>StelPay admin · non-custodial · settles on Stellar</span>
            </footer>
          </main>
        </div>
      </body>
    </html>`.toString();
}

function paymentTable(ctx: PageContext, rows: readonly PaymentRow[]): Html {
  if (rows.length === 0) return html`<p class="empty">No payments.</p>`;
  return html`<div class="scroll">
    <table>
      <thead>
        <tr>
          <th>Created</th>
          <th>Order</th>
          <th>Status</th>
          <th class="num">Price</th>
          <th class="num">Due USDC</th>
          <th class="num">Received</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          (p) =>
            html`<tr>
              <td><a href="${ctx.basePath}/payments/${p.id}">${when(p.createdAt)}</a></td>
              <td class="mono">${p.merchantOrderId}</td>
              <td>${badge(p.status)}</td>
              <td class="num">${fiat(p.fiatCurrency, p.fiatAmountMinor)}</td>
              <td class="num">${usdc(p.amountDue)}</td>
              <td class="num">${usdc(p.amountReceived)}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

function nextLink(href: string, rows: readonly { id: string }[], pageSize: number): Html {
  const last = rows.at(-1);
  if (rows.length < pageSize || last === undefined) return html``;
  const sep = href.includes('?') ? '&' : '?';
  return html`<p class="pager">
    <a class="btn sm" href="${href}${sep}before=${last.id}">Older →</a>
  </p>`;
}

function stat(
  label: string,
  value: string,
  tone: 'ok' | 'warn' | 'bad' | null = null,
  note: string | null = null,
): Html {
  return html`<div class="stat${tone === null ? '' : ` ${tone}`}">
    <span>${label}</span
    ><strong>${value}</strong>${note === null ? '' : html`<small>${note}</small>`}
  </div>`;
}

/** `2 of 3 up`, and whether calls are running on a fallback. */
function rpcSummary(rpc: readonly RpcProbe[]): {
  text: string;
  tone: 'ok' | 'warn' | 'bad' | null;
} {
  if (rpc.length === 0) return { text: 'not probed', tone: null };
  const up = rpc.filter((p) => p.ok).length;
  const primaryDown = rpc[0]?.ok === false;
  const text = `${String(up)} of ${String(rpc.length)} up${primaryDown && up > 0 ? ' (on fallback)' : ''}`;
  return { text, tone: up === 0 ? 'bad' : up < rpc.length ? 'warn' : 'ok' };
}

export function overviewPage(
  ctx: PageContext,
  o: Overview,
  treasury: TreasuryBalances | null,
  api: ApiReady | null,
  rpc: readonly RpcProbe[],
  now: Date,
): string {
  const workerAlive = o.workerLeaseExpiresAt !== null && o.workerLeaseExpiresAt > now;
  const apiText = api === null ? 'unknown' : api.ready ? 'ready' : 'NOT ready';
  const failing =
    api === null
      ? ''
      : Object.entries(api.checks)
          .filter(([, v]) => !v)
          .map(([k]) => k)
          .join(', ');
  const rpcStat = rpcSummary(rpc);
  const body = html` ${
      rpcStat.tone === 'bad' || !workerAlive
        ? banner(
            'bad',
            html`Something is down. <a href="${ctx.basePath}/network">Open Network</a> to see which
              provider failed and why.`,
          )
        : ''
    }
    <div class="section-head"><h2>Service health</h2></div>
    <section class="grid">
      ${stat('API', failing === '' ? apiText : `${apiText} (${failing})`, api === null ? 'warn' : api.ready ? 'ok' : 'bad')}
      ${stat('Worker', workerAlive ? 'running' : 'NOT running', workerAlive ? 'ok' : 'bad')}
      ${stat('Stellar RPC', rpcStat.text, rpcStat.tone)}
      ${stat('Treasury USDC', treasury === null ? 'Horizon unreachable' : (treasury.usdc ?? 'no trustline'), treasury?.usdc == null ? 'bad' : null)}
      ${stat('Treasury XLM', treasury === null ? '—' : treasury.xlm)}
    </section>
    <p class="muted">
      Treasury
      <a
        class="mono"
        href="${explorer(ctx.network)}/account/${ctx.treasury}"
        rel="noreferrer noopener"
        target="_blank"
        >${short(ctx.treasury)}</a
      >
      · last ledger with a payment to it:
      ${o.lastIngestedLedger === null ? '—' : String(o.lastIngestedLedger)}
    </p>
    <div class="section-head"><h2>Activity</h2></div>
    <section class="grid">
      ${stat('Paid, 24 h', `${usdc(o.day.confirmedVolume)} USDC`, null, `${String(o.day.confirmed)} of ${String(o.day.created)} payments`)}
      ${stat('Paid, 7 days', `${usdc(o.week.confirmedVolume)} USDC`, null, `${String(o.week.confirmed)} of ${String(o.week.created)} payments`)}
      ${stat('Open payments', String(o.openPayments))}
      ${stat('Unmatched receipts', String(o.receiptsUnmatched), o.receiptsUnmatched > 0 ? 'warn' : null)}
      ${stat('Webhooks waiting', String(o.webhooksPending), o.webhooksPending > 0 ? 'warn' : null)}
      ${stat('Webhooks dead', String(o.webhooksDead), o.webhooksDead > 0 ? 'bad' : null)}
    </section>
    <div class="section-head">
      <h2>Latest payments</h2>
      <a href="${ctx.basePath}/payments">All payments →</a>
    </div>
    ${paymentTable(ctx, o.recent)}`;
  return layout(ctx, 'overview', 'Overview', body);
}

export function paymentsPage(
  ctx: PageContext,
  filter: PaymentFilter,
  rows: readonly PaymentRow[],
  pageSize: number,
): string {
  const base = `${ctx.basePath}/payments`;
  const params = new URLSearchParams();
  if (filter.status !== null) params.set('status', filter.status);
  if (filter.search !== null) params.set('q', filter.search);
  const qs = params.toString();
  const body = html` <form class="filters" method="get" action="${base}" role="search">
      <label class="field"
        >${icon('search')}<input
          type="search"
          name="q"
          value="${filter.search ?? ''}"
          placeholder="Payment id, order id or memo"
          aria-label="Search"
      /></label>
      <select name="status" aria-label="Status">
        <option value="">All statuses</option>
        ${PAYMENT_STATUSES.map(
          (s) =>
            html`<option value="${s}" ${raw(filter.status === s ? ' selected' : '')}>
              ${s.replace('_', ' ')}
            </option>`,
        )}
      </select>
      <button class="btn primary" type="submit">Filter</button>
    </form>
    ${paymentTable(ctx, rows)} ${nextLink(qs === '' ? base : `${base}?${qs}`, rows, pageSize)}`;
  return layout(ctx, 'payments', 'Payments', body);
}

function receiptTable(ctx: PageContext, rows: readonly ReceiptRow[], showPayment: boolean): Html {
  if (rows.length === 0) return html`<p class="empty">None.</p>`;
  const ex = explorer(ctx.network);
  return html`<div class="scroll">
    <table>
      <thead>
        <tr>
          <th>Ledger time</th>
          <th>Transaction</th>
          <th>From</th>
          <th class="num">Amount</th>
          <th>Memo</th>
          ${showPayment ? html`<th>Payment</th>` : ''}
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          (r) =>
            html`<tr>
              <td>${when(r.closedAt)}</td>
              <td class="mono">
                <a href="${ex}/tx/${r.txHash}" rel="noreferrer noopener" target="_blank"
                  >${short(r.txHash, 8, 6)}</a
                >
              </td>
              <td class="mono">
                <a href="${ex}/account/${r.source}" rel="noreferrer noopener" target="_blank"
                  >${short(r.source)}</a
                >
              </td>
              <td class="num">${usdc(r.amount)} ${r.assetCode}</td>
              <td class="mono">${r.memo ?? '—'}</td>
              ${showPayment ? html`<td>${r.paymentId === null ? badge(r.match) : html`<a href="${ctx.basePath}/payments/${r.paymentId}">open</a>`}</td>` : ''}
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

function webhookTable(ctx: PageContext, rows: readonly WebhookRow[], showTarget: boolean): Html {
  if (rows.length === 0) return html`<p class="empty">None.</p>`;
  return html`<div class="scroll">
    <table>
      <thead>
        <tr>
          <th>Created</th>
          <th>Event</th>
          <th>Status</th>
          <th class="num">Attempts</th>
          <th>Next try / delivered</th>
          <th>Last error</th>
          ${showTarget ? html`<th>Payment</th>` : ''}
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          (w) =>
            html`<tr>
              <td>${when(w.createdAt)}</td>
              <td class="mono">${w.eventType}</td>
              <td>${badge(w.status)}</td>
              <td class="num">${w.attempts}</td>
              <td>
                ${w.status === 'delivered' ? when(w.deliveredAt) : w.status === 'pending' ? when(w.nextAttemptAt) : '—'}
              </td>
              <td class="err">${w.lastError ?? ''}</td>
              ${showTarget ? html`<td><a href="${ctx.basePath}/payments/${w.aggregateId}">open</a></td>` : ''}
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;
}

function dl(rows: readonly (readonly [string, Html | string])[]): Html {
  return html`<dl class="facts">
    ${rows.map(
      ([k, v]) =>
        html`<dt>${k}</dt>
          <dd>${v}</dd>`,
    )}
  </dl>`;
}

export function paymentPage(ctx: PageContext, p: PaymentDetail): string {
  const ex = explorer(ctx.network);
  const body = html` ${dl([
      ['Status', badge(p.status)],
      ['Payment id', html`<span class="mono">${p.id}</span>`],
      ['Order id', html`<span class="mono">${p.merchantOrderId}</span>`],
      ['Description', p.description],
      ['Price', fiat(p.fiatCurrency, p.fiatAmountMinor)],
      ['Rate', `1 ${p.fiatCurrency} = ${p.fxRate.replace(/\.?0+$/, '')} USD`],
      ['Due', `${usdc(p.amountDue)} USDC`],
      ['Received', `${usdc(p.amountReceived)} USDC`],
      ['Memo', html`<span class="mono">${p.memo}</span>`],
      [
        'Paid to',
        html`<a
          class="mono"
          href="${ex}/account/${p.destination}"
          rel="noreferrer noopener"
          target="_blank"
          >${p.destination}</a
        >`,
      ],
      ['Created', when(p.createdAt)],
      ['Expires', when(p.expiresAt)],
      ['Confirmed', when(p.confirmedAt)],
      ['Last change', when(p.updatedAt)],
      ['Return URL', html`<span class="mono">${p.returnUrl}</span>`],
    ])}
    <div class="section-head"><h2>On-chain receipts</h2></div>
    ${receiptTable(ctx, p.receipts, false)}
    <div class="section-head"><h2>Webhooks</h2></div>
    ${webhookTable(ctx, p.webhooks, false)}
    ${
      p.audit.length === 0
        ? ''
        : html`<div class="section-head"><h2>Audit log</h2></div>
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Who</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  ${p.audit.map(
                    (a) =>
                      html`<tr>
                        <td>${when(a.createdAt)}</td>
                        <td>${a.actor}</td>
                        <td class="mono">${a.action}</td>
                        <td class="mono err">${JSON.stringify(a.details)}</td>
                      </tr>`,
                  )}
                </tbody>
              </table>
            </div>`
    }`;
  return layout(
    ctx,
    'payments',
    `Payment ${short(p.merchantOrderId, 24, 0)}`,
    body,
    html`<a class="btn sm" href="${ctx.basePath}/payments">← All payments</a>`,
  );
}

export function receiptsPage(
  ctx: PageContext,
  match: 'unmatched' | 'ignored' | 'matched',
  rows: readonly ReceiptRow[],
  pageSize: number,
): string {
  const base = `${ctx.basePath}/receipts`;
  const tabs = (['unmatched', 'ignored', 'matched'] as const).map(
    (m) =>
      html`<a href="${base}?match=${m}" ${raw(m === match ? ' aria-current="page"' : '')}>${m}</a>`,
  );
  const help =
    match === 'unmatched'
      ? html`<p class="muted">
          Money that reached the treasury but matches no payment (wrong memo, wrong asset, late, or
          a blocked sender). Follow the unmatched-payment runbook; refunds are made from the
          treasury wallet.
        </p>`
      : match === 'ignored'
        ? html`<p class="muted">
            Deliberately ignored, e.g. tiny XLM "dust" sent by address-poisoning scams. Never copy
            an address from these.
          </p>`
        : html``;
  const body = html`<nav class="tabs">${tabs}</nav>
    ${help} ${receiptTable(ctx, rows, true)} ${nextLink(`${base}?match=${match}`, rows, pageSize)}`;
  return layout(ctx, 'receipts', 'Receipts', body);
}

export function webhooksPage(
  ctx: PageContext,
  status: 'pending' | 'dead' | 'delivered',
  rows: readonly WebhookRow[],
  pageSize: number,
): string {
  const base = `${ctx.basePath}/webhooks`;
  const tabs = (['pending', 'dead', 'delivered'] as const).map(
    (s) =>
      html`<a href="${base}?status=${s}" ${raw(s === status ? ' aria-current="page"' : '')}
        >${s === 'pending' ? 'waiting' : s}</a
      >`,
  );
  const body = html`<nav class="tabs">${tabs}</nav>
    ${webhookTable(ctx, rows, true)} ${nextLink(`${base}?status=${status}`, rows, pageSize)}`;
  return layout(ctx, 'webhooks', 'Webhooks', body);
}

/** More than this many ledgers (about a minute) behind the best answer is worth a look. */
const LAG_WARN_LEDGERS = 12;

const EVENT_LABEL: Readonly<Record<RpcEventRow['kind'], readonly [string, string]>> = {
  down: ['failed', 's-down'],
  up: ['recovered', 's-up'],
  wrong_network: ['wrong network', 's-down'],
  all_down: ['all providers down', 's-down'],
};

function statusBadge(ok: boolean, text: string): Html {
  return html`<span class="badge ${ok ? 's-up' : 's-down'}">${sentence(text)}</span>`;
}

function ms(value: number | null): string {
  return value === null ? '—' : `${String(value)} ms`;
}

export function networkPage(
  ctx: PageContext,
  rpc: readonly RpcProbe[],
  horizon: HorizonProbe,
  events: readonly RpcEventRow[] | null,
  pageSize: number,
): string {
  const best = Math.max(0, horizon.latestLedger ?? 0, ...rpc.map((p) => p.latestLedger ?? 0));
  const behind = (ledger: number | null): Html => {
    if (ledger === null || best === 0) return html`—`;
    const lag = best - ledger;
    return lag > LAG_WARN_LEDGERS
      ? html`<span class="badge s-down">${String(lag)} behind</span>`
      : html`${String(lag)}`;
  };
  const summary = rpcSummary(rpc);
  const alert =
    rpc.length === 0
      ? banner(
          null,
          html`No RPC provider is configured for this dashboard (set RP_STELLAR_RPC_URL and
          RP_STELLAR_RPC_FALLBACK_URLS on the admin service), so only the history below is shown.`,
        )
      : summary.tone === 'bad'
        ? banner(
            'bad',
            html`No Stellar RPC provider is answering. One-time payments still settle (ingestion
            reads Horizon), but subscription checkout and charges stop. Follow the RPC provider
            outage runbook.`,
          )
        : summary.tone === 'warn'
          ? banner(
              'warn',
              html`${
                rpc[0]?.ok === false
                  ? 'The primary provider is failing; calls are running on a fallback.'
                  : 'A fallback provider is failing; the primary is fine.'
              }
              Nothing to do right away, but fix or replace the failing provider before the next one
              fails.`,
            )
          : '';

  const rpcTable = html`<div class="scroll">
    <table>
      <thead>
        <tr>
          <th>Provider</th>
          <th>Role</th>
          <th>Status</th>
          <th class="num">Protocol</th>
          <th class="num">Latest ledger</th>
          <th class="num">Behind</th>
          <th class="num">Response</th>
          <th>Why it is failing</th>
        </tr>
      </thead>
      <tbody>
        ${rpc.map(
          (p, i) =>
            html`<tr>
              <td class="mono">${p.endpoint}</td>
              <td>${p.role === 'primary' ? 'primary' : `fallback ${String(i)}`}</td>
              <td>
                ${statusBadge(p.ok, p.ok ? 'up' : p.networkMatches === false ? 'wrong network' : 'down')}
              </td>
              <td class="num">${p.protocolVersion === null ? '—' : String(p.protocolVersion)}</td>
              <td class="num">${p.latestLedger === null ? '—' : String(p.latestLedger)}</td>
              <td class="num">${behind(p.latestLedger)}</td>
              <td class="num">${ms(p.latencyMs)}</td>
              <td class="err">${p.error ?? ''}</td>
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`;

  const horizonTable = html`<div class="scroll">
    <table>
      <thead>
        <tr>
          <th>Horizon</th>
          <th>Status</th>
          <th class="num">Latest ledger</th>
          <th class="num">Behind</th>
          <th class="num">Response</th>
          <th>Why it is failing</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td class="mono">${horizon.endpoint}</td>
          <td>${statusBadge(horizon.ok, horizon.ok ? 'up' : 'down')}</td>
          <td class="num">${horizon.latestLedger === null ? '—' : String(horizon.latestLedger)}</td>
          <td class="num">${behind(horizon.latestLedger)}</td>
          <td class="num">${ms(horizon.latencyMs)}</td>
          <td class="err">${horizon.error ?? ''}</td>
        </tr>
      </tbody>
    </table>
  </div>`;

  const history =
    events === null
      ? html`<p class="empty">
          History is not available yet: database migration 0007 (rpc_endpoint_events) has not been
          applied.
        </p>`
      : events.length === 0
        ? html`<p class="empty">No provider failures recorded.</p>`
        : html`<div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Seen by</th>
                    <th>Provider</th>
                    <th>What happened</th>
                    <th>During</th>
                    <th>Why</th>
                  </tr>
                </thead>
                <tbody>
                  ${events.map((e) => {
                    const [label, cls] = EVENT_LABEL[e.kind];
                    return html`<tr>
                      <td>${when(e.occurredAt)}</td>
                      <td>${e.service}</td>
                      <td class="mono">${e.endpoint === '*' ? 'every provider' : e.endpoint}</td>
                      <td><span class="badge ${cls}">${sentence(label)}</span></td>
                      <td class="mono">${e.method ?? '—'}</td>
                      <td class="err">${e.reason ?? ''}</td>
                    </tr>`;
                  })}
                </tbody>
              </table>
            </div>
            ${nextLink(`${ctx.basePath}/network`, events, pageSize)}`;

  const body = html`${alert}
    <div class="section-head"><h2>Stellar RPC providers</h2></div>
    <p class="muted">
      The API and worker call these in order. When one fails (unreachable, timeout, rate limit, HTTP
      error), the call moves to the next one and the failed provider is retried after a back-off, so
      the primary takes over again by itself once it recovers. A provider that serves another
      network is never used. Checked live, at most every 30 seconds.
    </p>
    ${rpc.length === 0 ? '' : rpcTable}
    <div class="section-head"><h2>Horizon</h2></div>
    <p class="muted">
      Payment ingestion and treasury balances read Horizon, not RPC: one-time payments keep settling
      while every RPC provider is down.
    </p>
    ${horizonTable}
    <div class="section-head"><h2>Provider failures and recoveries</h2></div>
    <p class="muted">
      Recorded by the API and worker when a provider changes state (one row per change, not per
      call). "failed": calls moved to the next provider. "all providers down": RPC-backed work
      stopped until one recovered. "wrong network": the URL is misconfigured.
    </p>
    ${history}`;
  return layout(ctx, 'network', 'Network', body);
}

export function errorPage(ctx: PageContext | null, status: number, message: string): string {
  const body = html`<p class="empty">${message}</p>`;
  if (ctx === null)
    return html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>${String(status)}</title>
        </head>
        <body>
          <h1>${String(status)}</h1>
          ${body}
        </body>
      </html>`.toString();
  return layout(ctx, 'overview', String(status), body);
}
