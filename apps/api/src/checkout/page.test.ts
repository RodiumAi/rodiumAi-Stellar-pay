import axe from 'axe-core';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { renderPaymentPage } from './page.js';
import { renderSubscriptionPage } from './subscription-checkout.js';

const assets = { script: '/c/assets/main.js', styles: ['/c/assets/main.css'] };
const data = { kind: 'payment' };

const payment = (): string =>
  renderPaymentPage({
    nonce: 'n',
    assets,
    description: 'Pro plan',
    amount: '3.2500000',
    asset: 'USDC',
    assetIssuer: `G${'A'.repeat(55)}`,
    destination: `G${'B'.repeat(55)}`,
    memo: 'RP0123456789AB',
    payUri: 'web+stellar:pay?destination=G',
    networkName: 'Stellar testnet',
    expiresAt: '2026-12-22T10:00:00Z',
    statusText: 'Waiting for payment',
    data,
  });

const subscription = (): string =>
  renderSubscriptionPage({
    nonce: 'n',
    assets,
    planCode: 'pro_monthly',
    price: '5.0000000',
    intervalSeconds: 2_592_000,
    periods: 3,
    contractId: `C${'C'.repeat(55)}`,
    networkName: 'Stellar testnet',
    data,
  });

/** Ids and attributes apps/checkout/src/progress.ts and main.ts rely on. */
const SCRIPT_IDS = [
  'pay-options',
  'pay-freighter',
  'progress',
  'wallet-message',
  'tx-link',
  'progress-actions',
  'retry',
  'result',
  'result-icon',
  'result-title',
  'result-text',
  'result-redirect',
  'result-return',
  'status',
  'status-dot',
  'received',
];

describe.each([
  ['payment', payment],
  ['subscription', subscription],
])('%s checkout confirmation markup', (_kind, render) => {
  const doc = new JSDOM(render()).window.document;

  it('has every element the script drives', () => {
    for (const id of SCRIPT_IDS) expect(doc.getElementById(id), id).not.toBeNull();
    const steps = [...doc.querySelectorAll('#progress li[data-step]')];
    expect(steps.map((li) => li.getAttribute('data-step'))).toEqual([
      'connect',
      'sign',
      'send',
      'confirm',
    ]);
    for (const li of steps) {
      expect(li.getAttribute('data-state')).toBe('todo');
      const id = li.getAttribute('data-step') ?? '';
      expect(doc.getElementById(`step-${id}-sub`)?.getAttribute('data-default')).not.toBe('');
    }
  });

  it('starts on the ways to pay, with the steps and outcome hidden', () => {
    expect(doc.getElementById('pay-options')?.hidden).toBe(false);
    expect(doc.getElementById('progress')?.hidden).toBe(true);
    expect(doc.getElementById('result')?.hidden).toBe(true);
  });

  it('passes axe with the steps and the outcome showing', async () => {
    const dom = new JSDOM(render(), { runScripts: 'outside-only' });
    const d = dom.window.document;
    for (const id of ['progress', 'result']) {
      const el = d.getElementById(id);
      if (el !== null) el.hidden = false;
    }
    const title = d.getElementById('result-title');
    if (title !== null) title.textContent = 'Payment confirmed';
    dom.window.eval(axe.source);
    const inPage = (dom.window as unknown as { axe: typeof axe }).axe;
    const results = await inPage.run(d, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});

it('offers another way to pay only where there is one', () => {
  expect(new JSDOM(payment()).window.document.getElementById('pay-other')).not.toBeNull();
  expect(new JSDOM(subscription()).window.document.getElementById('pay-other')).toBeNull();
});
