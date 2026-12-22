import type { Executor } from './connection.js';
import type { RpcEventKind } from './schema.js';

export interface RpcEventEntry {
  readonly id: string;
  readonly service: 'api' | 'worker';
  /** Host only, never the full provider URL (it can contain an API key). */
  readonly endpoint: string;
  readonly kind: RpcEventKind;
  readonly method: string | null;
  readonly reason: string | null;
}

/** Records one RPC provider state change (append-only; read by the admin dashboard). */
export async function recordRpcEvent(db: Executor, entry: RpcEventEntry): Promise<void> {
  await db
    .insertInto('rpc_endpoint_events')
    .values({
      id: entry.id,
      service: entry.service,
      endpoint: entry.endpoint.slice(0, 255),
      kind: entry.kind,
      method: entry.method?.slice(0, 64) ?? null,
      reason: entry.reason?.slice(0, 1000) ?? null,
    })
    .execute();
}
