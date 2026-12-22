# Stellar RPC provider outage

Use it when the admin **Network** page shows a provider down, or the logs or alarms show
`rpc_endpoint_down`, `rpc_unavailable` or `rpc_wrong_network`.

## How RPC failover works

The API and worker call Stellar RPC through one failover client
(`packages/stellar/src/rpc-failover.ts`) built from two settings:

| Variable                       | Meaning                                                                    |
| ------------------------------ | -------------------------------------------------------------------------- |
| `RP_STELLAR_RPC_URL`           | The primary provider (required on mainnet).                                |
| `RP_STELLAR_RPC_FALLBACK_URLS` | Up to 4 comma-separated https URLs, tried in order when the primary fails. |

- Each call goes to the first usable provider. When it fails **at the provider** (unreachable,
  TLS refused, timeout, any HTTP error including 429, JSON-RPC internal error), the same call is
  retried on the next one. The failed provider backs off (15 s, doubling to 5 min) and is then
  tried first again, so the primary takes over again by itself once it recovers.
- Request errors (bad parameters, account not found) are not provider failures: they are
  returned as they are and nothing fails over.
- Before a provider carries real calls it must report the configured network passphrase. One
  serving another network is never used; the worker refuses to start with one configured.
- **No provider answering no longer stops the services.** The worker keeps running and logs
  `rpc_unavailable`. One-time payments keep settling, because payment ingestion reads Horizon,
  not RPC. Subscription checkout, charges and contract events wait until a provider is back.
- `sendTransaction` is safe to retry on another provider: a signed transaction has one hash and
  lands at most once (a second submission reports it as a duplicate).

Where to see it:

- **Admin → Network**: each provider, checked live (status, ledger, lag, response time and _why_
  it fails, e.g. `unreachable (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)`, `HTTP 429`), Horizon, and
  the history of failures and recoveries the API and worker recorded (table
  `rpc_endpoint_events`, migration 0007). The overview shows `Stellar RPC: n of m up`.
- **Logs** (CloudWatch `/ecs/rodium-pay-prod`): `alert` = `rpc_endpoint_down` (warn),
  `rpc_unavailable` and `rpc_wrong_network` (error); `Stellar RPC provider answering again` on
  recovery. Provider hosts only, never URLs (provider URLs can contain an API key).
- **Worker metrics**: `rpc_endpoint_up{endpoint="<host>"}` and `rpc_endpoints_up`.

## Steps

1. Open **Admin → Network**. Note which provider fails and the reason.
2. **One provider down, others up**: nothing breaks. Within the day, check the provider's status
   page or account (plan, billing, rate limit, deleted endpoint). If it stays down, replace it
   (step 4).
3. **Every provider down**: check from outside AWS whether the providers answer:
   ```sh
   curl -s -H 'content-type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"getNetwork"}' https://rpc.lightsail.network/
   ```
   If they answer from outside but not from the services, suspect egress (security group, NAT,
   DNS). If they are really down, add a working provider (step 4).
4. **Replace or add a provider.** Pick one from the list below and test it with the `curl`
   above (mainnet passphrase, `protocolVersion` current). Update the key in the app secret (back
   up the current version first), then redeploy. Secrets are read once at start-up:
   ```sh
   aws secretsmanager get-secret-value --secret-id rodium-pay/production/app \
     --query SecretString --output text > /secure/place/app-secret-$(date +%s).json
   # edit RP_STELLAR_RPC_URL / RP_STELLAR_RPC_FALLBACK_URLS only, then put-secret-value
   aws ecs update-service --cluster rodiumai-cluster --service rodium-pay-production \
     --force-new-deployment
   ```
   Do the same for `rodium-pay/production/admin` so the Network page probes the same list.
5. Confirm: the worker logs `worker started` with `rpc: ["<host>:up", …]`, the service reaches a
   steady state with no further task starts, and Admin → Network shows the provider up.
6. Payments received while RPC was down need nothing: Horizon ingestion is unaffected, and the
   reconciliation job re-scans recent ledgers. Subscription charges that were due run on the next
   pass. Check **Receipts → unmatched** for payments that arrived after their checkout expired.

## Free public mainnet providers

From developers.stellar.org/docs/data/apis/rpc/providers, tested 2026-12-22 (20 parallel
requests each; all on protocol 30 with about 7 days of `getEvents` history):

| Provider                   | URL                                              | Result                                        |
| -------------------------- | ------------------------------------------------ | --------------------------------------------- |
| Lightsail Network (Quasar) | `https://rpc.lightsail.network/`                 | 20/20, ~710 ms. **Primary since 2026-12-22.** |
| sorobanrpc.com             | `https://mainnet.sorobanrpc.com`                 | 20/20, ~430 ms. Recommended fallback.         |
| Gateway.fm                 | `https://soroban-rpc.mainnet.stellar.gateway.fm` | 20/20, ~1.4 s. Recommended fallback.          |
| Ankr                       | `https://rpc.ankr.com/stellar_soroban`           | 19/20 (rate-limited). Last resort.            |

Not usable in production on that date: OnFinality and Tatum (rate-limited at once), Nodies (404),
Liquify (timed out). Free endpoints come with no SLA: always configure at least two fallbacks.

## Incident record: 2026-12-14 to 2026-12-22

- **What happened.** At 13:12 UTC on 2026-12-14 production was redeployed. From then on every
  new worker failed its start-up network check: the QuickNode mainnet endpoint refused the TLS
  handshake (`tlsv1 alert internal error`; the endpoint was no longer active). The worker exited,
  and because the worker and API share one ECS task, the API was killed with it. ECS replaced the
  task about every 90 seconds for eight days; `stellarpay.rodiumai.io` answered 503 or timed out.
- **Why nobody was told.** Each new task briefly ran and passed the load balancer health check,
  so `rodium-pay-prod-no-running-task` and `rodium-pay-prod-unhealthy-target` stayed OK. The
  dashboard had no view of the RPC provider.
- **Also found.** The crash printed the SDK's error object, which includes the request URL, so
  the QuickNode API key was written to CloudWatch thousands of times. Treat it as leaked:
  revoke it in QuickNode (see [rotation.md](rotation.md)).
- **Fix on the day.** `RP_STELLAR_RPC_URL` in `rodium-pay/production/app` was changed to
  Lightsail (`https://rpc.lightsail.network/`) after testing the public providers above, and the
  service was redeployed at 05:09 UTC on 2026-12-22. It was stable on the first task, became ingest
  leader and caught up through Horizon (2 receipts landed as unmatched for review).
- **Why Lightsail.** It was free and keyless, passed every check the services need (mainnet,
  protocol 30, `getEvents`, `simulateTransaction`), was not rate-limited under a burst, and is run
  by a known Stellar validator operator. The fastest option (sorobanrpc.com) has a less
  established operator, so it is a fallback rather than the primary.
- **Follow-ups.**
  - The failover client, the Network page and the failure history (this runbook).
  - Startup errors print messages without URLs.
  - Set `RP_STELLAR_RPC_FALLBACK_URLS` in production after the release (sorobanrpc.com,
    Gateway.fm).
  - Apply migration 0007.
  - Add CloudWatch metric filters and alarms for `rpc_unavailable` and for repeated task starts.
