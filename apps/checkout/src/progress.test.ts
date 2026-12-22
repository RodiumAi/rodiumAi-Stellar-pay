import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  activeStep,
  advanceTo,
  displayAmount,
  explorerTxUrl,
  failStep,
  outcomeFor,
  redirectText,
  resetProgress,
  safeReturnUrl,
  setPhase,
  showOutcome,
  showTxLink,
} from './progress.js';

/** The same ids and attributes as apps/api/src/checkout/page.ts `progressPanel`. */
const step = (id: string): string =>
  `<li data-step="${id}" data-state="todo"><span class="mark"></span><strong>${id}</strong><span id="step-${id}-sub" data-default="default ${id}">default ${id}</span></li>`;

function page(): Document {
  return new JSDOM(`<div class="pane pay">
<div id="pay-options"><button id="pay-freighter">Pay with Varial</button></div>
<div id="progress" hidden><ol>${['connect', 'sign', 'send', 'confirm'].map(step).join('')}</ol>
<p id="wallet-message"></p><a id="tx-link" href="#" hidden>tx</a>
<div id="progress-actions" hidden><button id="retry">Try again</button></div></div>
<div id="result" hidden><span id="result-icon" data-tone="ok"></span><h2 id="result-title" tabindex="-1"></h2>
<p id="result-text"></p><p id="result-redirect"></p><a id="result-return" href="#" hidden></a></div>
</div>`).window.document;
}

const states = (doc: Document): (string | null)[] =>
  [...doc.querySelectorAll('li[data-step]')].map((li) => li.getAttribute('data-state'));

describe('checkout confirmation sequence', () => {
  it('shows one panel at a time', () => {
    const doc = page();
    setPhase(doc, 'progress');
    expect(doc.getElementById('pay-options')?.hidden).toBe(true);
    expect(doc.getElementById('progress')?.hidden).toBe(false);
    expect(doc.getElementById('result')?.hidden).toBe(true);
    setPhase(doc, 'options');
    expect(doc.getElementById('pay-options')?.hidden).toBe(false);
    expect(doc.getElementById('progress')?.hidden).toBe(true);
  });

  it('walks the steps in order, marking earlier ones done', () => {
    const doc = page();
    advanceTo(doc, 'connect');
    expect(states(doc)).toEqual(['active', 'todo', 'todo', 'todo']);
    advanceTo(doc, 'send');
    expect(states(doc)).toEqual(['done', 'done', 'active', 'todo']);
    expect(activeStep(doc)).toBe('send');
    expect(doc.querySelector('li[data-step="send"]')?.getAttribute('aria-current')).toBe('step');
    expect(doc.querySelector('li[data-step="connect"]')?.hasAttribute('aria-current')).toBe(false);
  });

  it('replaces and restores a step detail line', () => {
    const doc = page();
    advanceTo(doc, 'confirm', 'Taking longer than usual');
    expect(doc.getElementById('step-confirm-sub')?.textContent).toBe('Taking longer than usual');
    advanceTo(doc, 'confirm');
    expect(doc.getElementById('step-confirm-sub')?.textContent).toBe('default confirm');
  });

  it('marks the running step failed, says why, and offers a retry that starts clean', () => {
    const doc = page();
    advanceTo(doc, 'sign');
    failStep(doc, 'Signing was cancelled.');
    expect(states(doc)).toEqual(['done', 'error', 'todo', 'todo']);
    expect(doc.getElementById('wallet-message')?.textContent).toBe('Signing was cancelled.');
    expect(doc.getElementById('progress-actions')?.hidden).toBe(false);

    resetProgress(doc);
    expect(states(doc)).toEqual(['todo', 'todo', 'todo', 'todo']);
    expect(doc.getElementById('wallet-message')?.textContent).toBe('');
    expect(doc.getElementById('progress-actions')?.hidden).toBe(true);
  });

  it('links the sent transaction on the right network, and only a real hash', () => {
    const hash = 'ab'.repeat(32);
    const doc = page();
    showTxLink(doc, 'Test SDF Network ; September 2015', hash);
    const link = doc.getElementById('tx-link');
    expect(link?.hidden).toBe(false);
    expect(link?.getAttribute('href')).toBe(`https://stellar.expert/explorer/testnet/tx/${hash}`);
    expect(explorerTxUrl('Public Global Stellar Network ; September 2015', hash)).toBe(
      `https://stellar.expert/explorer/public/tx/${hash}`,
    );
    expect(explorerTxUrl('x', 'javascript:alert(1)')).toBeNull();
    expect(explorerTxUrl('x', 'AB'.repeat(32))).toBeNull();

    const other = page();
    showTxLink(other, 'x', '../../evil');
    expect(other.getElementById('tx-link')?.hidden).toBe(true);
  });

  it('follows only web return URLs', () => {
    expect(safeReturnUrl('https://app.example.com/r?o=1')).toBe('https://app.example.com/r?o=1');
    expect(safeReturnUrl('javascript:alert(1)')).toBeNull();
    expect(safeReturnUrl('http://localhost:3000/r')).toBe('http://localhost:3000/r');
    expect(safeReturnUrl('data:text/html,hi')).toBeNull();
    expect(safeReturnUrl('not a url')).toBeNull();
    expect(safeReturnUrl(null)).toBeNull();
  });

  it('shows the outcome with a way back to the merchant', () => {
    const doc = page();
    showOutcome(doc, outcomeFor('confirmed', '3.2500000'), 'https://app.example.com/billing?ok=1');
    expect(doc.getElementById('result')?.hidden).toBe(false);
    expect(doc.getElementById('progress')?.hidden).toBe(true);
    expect(doc.getElementById('result-title')?.textContent).toBe('Payment confirmed');
    expect(doc.getElementById('result-text')?.textContent).toBe('3.25 USDC received. Thank you!');
    const back = doc.getElementById('result-return');
    expect(back?.hidden).toBe(false);
    expect(back?.getAttribute('href')).toBe('https://app.example.com/billing?ok=1');
    expect(back?.textContent).toBe('Return to app.example.com');
    expect(doc.activeElement?.id).toBe('result-title');
  });

  it('says so when there is nowhere to return to', () => {
    const doc = page();
    showOutcome(doc, outcomeFor('expired', '0.0000000'), null);
    expect(doc.getElementById('result-icon')?.getAttribute('data-tone')).toBe('bad');
    expect(doc.getElementById('result-return')?.hidden).toBe(true);
    expect(doc.getElementById('result-redirect')?.textContent).toBe('You can close this page.');
  });
});

describe('outcome texts', () => {
  it('maps every final status to a tone', () => {
    expect(outcomeFor('confirmed', '').tone).toBe('ok');
    expect(outcomeFor('active', '').tone).toBe('ok');
    expect(outcomeFor('late_paid', '1').tone).toBe('warn');
    expect(outcomeFor('refunded', '1').tone).toBe('warn');
    expect(outcomeFor('past_due', '').tone).toBe('warn');
    expect(outcomeFor('expired', '0').tone).toBe('bad');
    expect(outcomeFor('canceled', '').tone).toBe('bad');
    expect(outcomeFor('something_new', '').title).toBe('Checkout closed');
  });

  it('counts down to the return', () => {
    expect(redirectText('https://app.example.com/x', 3)).toBe(
      'Returning you to app.example.com in 3 s…',
    );
    expect(redirectText('https://app.example.com/x', 0)).toBe('Returning you to app.example.com…');
    expect(redirectText('not a url', 1)).toBe('Returning you to the merchant in 1 s…');
  });

  it('shows amounts the way the page does', () => {
    expect(displayAmount('3.2500000')).toBe('3.25');
    expect(displayAmount('10.0000000')).toBe('10.00');
    expect(displayAmount('0.1234567')).toBe('0.1234567');
  });
});
