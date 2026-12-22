/**
 * The confirmation sequence shown after "Pay with Varial": connect → approve → send → confirm,
 * then the outcome. The markup is server-rendered (apps/api/src/checkout/page.ts); this module
 * only flips attributes and textContent (Trusted Types: never innerHTML).
 */
import { setText } from './ui.js';

export type StepId = 'connect' | 'sign' | 'send' | 'confirm';
export type StepState = 'todo' | 'active' | 'done' | 'error';

/** Which part of the pay pane is visible: the ways to pay, the steps, or the outcome. */
export type Phase = 'options' | 'progress' | 'result';

export const STEP_ORDER: readonly StepId[] = ['connect', 'sign', 'send', 'confirm'];

function stepItem(doc: Document, id: StepId): HTMLElement | null {
  return doc.querySelector<HTMLElement>(`li[data-step="${id}"]`);
}

function show(doc: Document, id: string, visible: boolean): void {
  const el = doc.getElementById(id);
  if (el !== null) el.hidden = !visible;
}

export function setPhase(doc: Document, phase: Phase): void {
  show(doc, 'pay-options', phase === 'options');
  show(doc, 'progress', phase === 'progress');
  show(doc, 'result', phase === 'result');
}

/** One step's state, and optionally its line of detail (null restores the default text). */
export function setStep(
  doc: Document,
  id: StepId,
  state: StepState,
  detail: string | null = null,
): void {
  const item = stepItem(doc, id);
  if (item === null) return;
  item.setAttribute('data-state', state);
  if (state === 'active') item.setAttribute('aria-current', 'step');
  else item.removeAttribute('aria-current');
  const sub = doc.getElementById(`step-${id}-sub`);
  if (sub !== null) sub.textContent = detail ?? sub.getAttribute('data-default') ?? '';
}

/** Marks every step before `id` done, `id` active, and the rest to do. */
export function advanceTo(doc: Document, id: StepId, detail: string | null = null): void {
  const at = STEP_ORDER.indexOf(id);
  STEP_ORDER.forEach((step, i) => {
    if (i < at) setStep(doc, step, 'done');
    else if (i === at) setStep(doc, step, 'active', detail);
    else setStep(doc, step, 'todo');
  });
}

/** The step that is currently running (the one an error belongs to). */
export function activeStep(doc: Document): StepId | null {
  return (
    STEP_ORDER.find((id) => stepItem(doc, id)?.getAttribute('data-state') === 'active') ?? null
  );
}

/** Starts a fresh attempt: steps reset, message and retry buttons cleared. */
export function resetProgress(doc: Document): void {
  STEP_ORDER.forEach((id) => {
    setStep(doc, id, 'todo');
  });
  setText(doc, 'wallet-message', '');
  show(doc, 'progress-actions', false);
  show(doc, 'tx-link', false);
}

/** The running step failed: show why, and offer to try again. */
export function failStep(doc: Document, message: string): void {
  const step = activeStep(doc);
  if (step !== null) setStep(doc, step, 'error');
  setText(doc, 'wallet-message', message);
  show(doc, 'progress-actions', true);
}

const MAINNET_PASSPHRASE = 'Public Global Stellar Network ; September 2015';

/**
 * Explorer page for a transaction: fixed origin and path, plus a hash that must be 64 hex
 * characters. Nothing from the page or the network response can become part of the URL.
 */
export function explorerTxUrl(networkPassphrase: string, hash: string): string | null {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const network = networkPassphrase === MAINNET_PASSPHRASE ? 'public' : 'testnet';
  return `https://stellar.expert/explorer/${network}/tx/${hash}`;
}

export function showTxLink(doc: Document, networkPassphrase: string, hash: string): void {
  const link = doc.getElementById('tx-link');
  const url = explorerTxUrl(networkPassphrase, hash);
  if (link === null || url === null) return;
  link.setAttribute('href', url);
  link.hidden = false;
}

/**
 * Only a web return URL is followed, never `javascript:` or `data:` (the API already restricts
 * origins at creation; local development may use http://localhost).
 */
export function safeReturnUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export type Tone = 'ok' | 'warn' | 'bad';

export interface Outcome {
  readonly tone: Tone;
  readonly title: string;
  readonly text: string;
}

/** `3.2500000` → `3.25` (same value, trailing zeros dropped, two decimals kept). */
export function displayAmount(amount: string): string {
  const [whole, frac = ''] = amount.split('.');
  return `${whole ?? amount}.${frac.replace(/0+$/, '').padEnd(2, '0')}`;
}

/** What a final status means for the customer. */
export function outcomeFor(status: string, received: string): Outcome {
  switch (status) {
    case 'confirmed':
      return {
        tone: 'ok',
        title: 'Payment confirmed',
        text:
          received === ''
            ? 'Your payment arrived. Thank you!'
            : `${displayAmount(received)} USDC received. Thank you!`,
      };
    case 'active':
      return {
        tone: 'ok',
        title: 'Subscription active',
        text: 'Your first payment went through and the subscription is set up.',
      };
    case 'late_paid':
      return {
        tone: 'warn',
        title: 'Payment arrived after expiry',
        text: 'Your payment reached the merchant after this request expired. They will review it and contact you.',
      };
    case 'refunded':
      return { tone: 'warn', title: 'Payment refunded', text: 'This payment was refunded.' };
    case 'past_due':
      return {
        tone: 'warn',
        title: 'Subscription payment overdue',
        text: 'The merchant will tell you how to settle it.',
      };
    case 'expired':
      return {
        tone: 'bad',
        title: 'This payment request expired',
        text: 'No payment arrived in time. Go back to the merchant to start a new one.',
      };
    case 'canceled':
      return { tone: 'bad', title: 'Subscription canceled', text: 'This subscription has ended.' };
    default:
      return { tone: 'warn', title: 'Checkout closed', text: 'Go back to the merchant.' };
  }
}

/** Host of the return URL, to say where the customer is going (`app.example.com`). */
export function returnHost(returnUrl: string): string {
  try {
    return new URL(returnUrl).host;
  } catch {
    return 'the merchant';
  }
}

export function showOutcome(doc: Document, outcome: Outcome, returnUrl: string | null): void {
  doc.getElementById('result-icon')?.setAttribute('data-tone', outcome.tone);
  setText(doc, 'result-title', outcome.title);
  setText(doc, 'result-text', outcome.text);
  const back = doc.getElementById('result-return');
  if (back !== null) {
    back.hidden = returnUrl === null;
    if (returnUrl !== null) {
      back.setAttribute('href', returnUrl);
      back.textContent = `Return to ${returnHost(returnUrl)}`;
    }
  }
  setText(doc, 'result-redirect', returnUrl === null ? 'You can close this page.' : '');
  setPhase(doc, 'result');
  doc.getElementById('result-title')?.focus();
}

/** `Returning you to app.example.com in 3 s…`, counted down by the caller. */
export function redirectText(returnUrl: string, seconds: number): string {
  return seconds > 0
    ? `Returning you to ${returnHost(returnUrl)} in ${String(seconds)} s…`
    : `Returning you to ${returnHost(returnUrl)}…`;
}
