import { readCheckoutData, type StatusResponse } from './checkout-data.js';
import {
  advanceTo,
  failStep,
  outcomeFor,
  redirectText,
  resetProgress,
  safeReturnUrl,
  setPhase,
  setStep,
  showOutcome,
  showTxLink,
} from './progress.js';
import './styles.css';
import { setBusy, setStatus, setText } from './ui.js';

const data = readCheckoutData(document);
const root = document.documentElement;
const THEME_KEY = 'stelpay-theme'; // shared with the docs on the same origin

try {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
} catch {
  // Storage blocked: follow the system setting.
}
document.getElementById('theme')?.addEventListener('click', () => {
  const current =
    root.getAttribute('data-theme') ??
    (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
});

// Copy buttons for the destination, memo and contract id.
document.querySelectorAll<HTMLButtonElement>('button[data-copy]').forEach((button) => {
  button.addEventListener('click', () => {
    const value = document.getElementById(button.dataset['copy'] ?? '')?.textContent ?? '';
    void navigator.clipboard.writeText(value).then(() => {
      button.textContent = 'Copied';
      button.classList.add('done');
      setTimeout(() => {
        button.textContent = 'Copy';
        button.classList.remove('done');
      }, 1600);
    });
  });
});

// ── status polling ──────────────────────────────────────────────────────────
/** Idle polling backs off 3 s → 15 s (§11.1). */
const IDLE_FIRST_MS = 3000;
const IDLE_MAX_MS = 15_000;
/** Once a wallet payment is on its way, check often: confirmation takes seconds. */
const CONFIRMING_MS = 2000;
/** After this long without a final status, say it is slow (polling continues). */
const SLOW_AFTER_MS = 60_000;
/** Seconds the outcome stays on screen before returning to the merchant. */
const REDIRECT_SECONDS = 5;

let etag: string | null = null;
let idleDelayMs = IDLE_FIRST_MS;
let timer: ReturnType<typeof setTimeout> | undefined;
let finished = false;
/** When the wallet flow reached "confirm" (null: not waiting on a sent payment). */
let confirmingSince: number | null = null;

function schedule(ms: number): void {
  if (finished) return;
  clearTimeout(timer);
  timer = setTimeout(() => void poll(), ms);
}

function startConfirming(): void {
  confirmingSince ??= Date.now();
  schedule(0);
}

/** Shows the outcome, then returns to the merchant after a short countdown. */
function finish(s: StatusResponse): void {
  finished = true;
  clearTimeout(timer);
  if (confirmingSince !== null) setStep(document, 'confirm', 'done');
  const returnUrl = safeReturnUrl(s.return_url);
  showOutcome(document, outcomeFor(s.status, s.amount_received), returnUrl);
  if (returnUrl === null) return;
  let left = REDIRECT_SECONDS;
  setText(document, 'result-redirect', redirectText(returnUrl, left));
  const tick = setInterval(() => {
    left -= 1;
    setText(document, 'result-redirect', redirectText(returnUrl, left));
    if (left <= 0) {
      clearInterval(tick);
      window.location.assign(returnUrl);
    }
  }, 1000);
}

async function poll(): Promise<void> {
  try {
    const res = await fetch(data.statusUrl, {
      headers: etag === null ? {} : { 'if-none-match': etag },
      cache: 'no-store',
    });
    if (res.status === 200) {
      etag = res.headers.get('etag');
      const s = (await res.json()) as StatusResponse;
      setStatus(document, s.status);
      setText(document, 'received', s.amount_received);
      if (s.final) {
        finish(s);
        return;
      }
    }
  } catch {
    // Network blips: keep polling.
  }
  if (confirmingSince !== null) {
    if (Date.now() - confirmingSince > SLOW_AFTER_MS) {
      setStep(
        document,
        'confirm',
        'active',
        'Taking longer than usual. This page updates by itself as soon as it is confirmed.',
      );
    }
    schedule(CONFIRMING_MS);
    return;
  }
  idleDelayMs = Math.min(IDLE_MAX_MS, Math.round(idleDelayMs * 1.5));
  schedule(idleDelayMs);
}

// Coming back from a mobile wallet app (or another tab): check right away.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    idleDelayMs = IDLE_FIRST_MS;
    schedule(0);
  }
});
document.getElementById('open-wallet')?.addEventListener('click', () => {
  idleDelayMs = IDLE_FIRST_MS;
  schedule(IDLE_FIRST_MS);
});

// ── wallet flow: connect → approve → send → confirm ─────────────────────────
let paying = false;

function payWithWallet(): void {
  if (paying || finished) return;
  paying = true;
  setBusy(document, true);
  resetProgress(document);
  setPhase(document, 'progress');
  advanceTo(document, 'connect');
  // Wallet code loads only on interaction (§11.4: initial JS budget).
  void import('./wallet.js')
    .then(({ payWithFreighter }) =>
      payWithFreighter(data, (step) => {
        advanceTo(document, step);
      }),
    )
    .then((sent) => {
      if (sent.hash !== null) showTxLink(document, data.networkPassphrase, sent.hash);
      advanceTo(
        document,
        'confirm',
        sent.status === 'active' ? 'Done on Stellar. Finishing up…' : null,
      );
      startConfirming();
    })
    .catch((error: unknown) => {
      failStep(document, error instanceof Error ? error.message : 'Payment failed');
    })
    .finally(() => {
      paying = false;
      setBusy(document, false);
    });
}

document.getElementById('pay-freighter')?.addEventListener('click', payWithWallet);
document.getElementById('retry')?.addEventListener('click', payWithWallet);
document.getElementById('pay-other')?.addEventListener('click', () => {
  setPhase(document, 'options');
});

schedule(IDLE_FIRST_MS);
