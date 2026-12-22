import {
  getAddress,
  getNetworkDetails,
  isConnected,
  requestAccess,
  signTransaction,
} from '@stellar/freighter-api';
import type { CheckoutData } from './checkout-data.js';
import type { StepId } from './progress.js';

async function postJson(url: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const error = json['error'] as { message?: string } | undefined;
    throw new Error(error?.message ?? 'Request failed');
  }
  return json;
}

export interface Submitted {
  /** Transaction hash, for the explorer link. */
  readonly hash: string | null;
  /** `submitted` (on-chain, being matched) or `active` (subscription already set up). */
  readonly status: string;
}

/**
 * Freighter flow (§11.1): connect → server builds the exact payment → user signs →
 * server validates (§13.3) and submits. The browser never talks to Stellar directly.
 * `onStep` is called as each step starts, so the page can show where it is.
 */
export async function payWithFreighter(
  data: CheckoutData,
  onStep: (step: StepId) => void,
): Promise<Submitted> {
  onStep('connect');
  if (!(await isConnected()).isConnected) {
    throw new Error('Freighter is not installed. Scan the QR code with a mobile wallet instead.');
  }
  const access = await requestAccess();
  if (access.error !== undefined) throw new Error('Freighter access was declined.');
  const network = await getNetworkDetails();
  if (network.networkPassphrase !== data.networkPassphrase) {
    throw new Error('Switch Freighter to the network shown on this page and try again.');
  }
  const { address } = await getAddress();
  const prepared = await postJson(data.prepareUrl, { address });

  onStep('sign');
  const signed = await signTransaction(String(prepared['xdr']), {
    networkPassphrase: data.networkPassphrase,
    address,
  });
  if (signed.error !== undefined) throw new Error('Signing was cancelled.');

  onStep('send');
  const result = await postJson(data.submitUrl, { xdr: signed.signedTxXdr });
  const hash = result['hash'];
  const status = result['status'];
  return {
    hash: typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash) ? hash : null,
    status: typeof status === 'string' ? status : 'submitted',
  };
}
