# Admin dashboard (`apps/admin`)

A read-only operations view for the people who run StelPay: payments, on-chain receipts
(including unmatched ones), webhook deliveries, treasury balance and service health. It changes
nothing: refunds, key rotation and settings stay in the runbooks until later phases.

## Security model

- **Login happens before the app.** In production the load balancer's `authenticate-cognito`
  (or `authenticate-oidc`) action signs the user in, with MFA enforced by the identity provider,
  before a request is forwarded. The app then verifies the load balancer's signed
  `x-amzn-oidc-data` token itself (ES256 signature, the expected load balancer as `signer`,
  expiry) and allows only emails in `ADMIN_ALLOWED_EMAILS`. A missing or invalid token is a 401
  even if the network path is misconfigured.
- **Read-only data access.** The app connects as `rp_readonly` (`SELECT` only, read-only
  transactions, 60 s statement timeout). It never sees API keys, webhook keys or the field-data
  keys, and it cannot decrypt `customer_ref`.
- **Its own service.** Separate container, task role and secret, so the public API gains no new
  permissions. The listener rule forwards only the dashboard path (and the login callback).
- **Hardened pages.** Server-rendered HTML with escaping by default (`src/html.ts`), no scripts
  (`script-src` is not allowed at all), styles and fonts only from the service itself, `no-store`
  pages, `noindex`, never framed. Each request is logged with the signed-in email (access trail).
- **Rate-limited** per client address (120 requests a minute; the load balancer is the only
  trusted proxy hop). Refused sign-ins and rate-limit hits are logged with `security: true`.
- **Mounted under a configurable path** (`ADMIN_BASE_PATH`); the path itself is not a secret.

## Design

Same design language as the StelPay docs and hosted checkout (RodiumAi brand, see
`apps/docs/src/docs.css`): Open Sauce Sans, the RodiumAi logo, neutral surfaces with orange
only as the accent, a sidebar for navigation, and light and dark themes. Dark mode follows the
system setting; the moon/sun button in the top bar pins a theme in a cookie (plain links, since
the CSP allows no scripts).

The fonts and logos are the brand kit in `apps/docs/src/brand`, read once at startup from
`ADMIN_BRAND_DIR` (the image copies them to `/app/brand`) and served under `<base>/assets/`
behind the same sign-in. If they are missing, the dashboard logs a warning and falls back to
system fonts and a text wordmark.

## Pages

| Page         | What it answers                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Overview** | Is everything up (API, worker, Stellar RPC, treasury)? Recent volume and open problems. A red banner links to Network when RPC or the worker is down. |
| Payments     | Every payment, searchable by id, order id or memo; one payment with receipts and webhooks.                                                            |
| Receipts     | Money on-chain that matched, matched nothing (follow the unmatched-payment runbook), or was ignored.                                                  |
| Webhooks     | Deliveries waiting, dead, or delivered, with the last error.                                                                                          |
| **Network**  | Which Stellar provider is failing **and why**, and since when (below).                                                                                |

### Network

- **Stellar RPC providers**: each configured provider, probed live (at most every 30 s), with
  role (primary or fallback N), status (`up`, `down`, `wrong network`), protocol version, latest
  ledger, how many ledgers it is behind the best answer, response time, and the reason it fails
  in plain words: `unreachable (ENOTFOUND)`, `unreachable (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)`,
  `HTTP 429`, `timed out after 4 s`, `RPC error -32603: …`, `serves another network`.
- **Horizon**: the same for Horizon, which payment ingestion and treasury balances use.
- **Provider failures and recoveries**: the history the API and worker record whenever a
  provider changes state: failed (calls moved to the next provider), recovered, wrong network, or
  all providers down. Newest first, 50 per page. It needs migration 0007; until that runs, the
  page says so instead of failing.
- Only hosts are shown, never full URLs: provider URLs can contain an API key.

What to do with what you see: [runbooks/rpc-provider-outage.md](runbooks/rpc-provider-outage.md).

## Configuration

| Variable                       | Required    | Meaning                                                             |
| ------------------------------ | ----------- | ------------------------------------------------------------------- |
| `ADMIN_BASE_PATH`              | yes         | Path the dashboard lives under, e.g. `/admin`                       |
| `ADMIN_ALLOWED_EMAILS`         | yes         | Comma-separated emails allowed in (case-insensitive)                |
| `ADMIN_AUTH`                   | no (`alb`)  | `alb` (production) or `dev` (no sign-in; refused in production)     |
| `ADMIN_ALB_ARN`                | with `alb`  | ARN of the load balancer whose tokens are accepted                  |
| `ADMIN_LOGOUT_URL`             | no          | Identity-provider logout URL; enables "Sign out"                    |
| `ADMIN_DEV_EMAIL`              | with `dev`  | Identity used in dev mode                                           |
| `DATABASE_URL_READONLY`        | yes         | Connection URL for `rp_readonly`                                    |
| `RP_STELLAR_NETWORK`           | yes         | `testnet` or `mainnet` (explorer links, USDC issuer, Horizon)       |
| `MERCHANT_ADDRESS`             | yes         | Treasury account shown with its live balance                        |
| `ADMIN_API_READY_URL`          | no          | The API's `/v1/health/ready` URL, shown on the overview             |
| `RP_STELLAR_RPC_URL`           | no          | Primary RPC provider to probe on Network (testnet: SDF default)     |
| `RP_STELLAR_RPC_FALLBACK_URLS` | no          | Comma-separated fallback providers to probe, same as the services   |
| `ADMIN_BRAND_DIR`              | no          | RodiumAi brand kit (fonts, logos); default `apps/docs/src/brand`    |
| `PORT`                         | no (`8081`) | Listen port; `/health/live` (no sign-in) is the load balancer check |

## Local run

```sh
pnpm typecheck
NODE_ENV=development ADMIN_AUTH=dev ADMIN_DEV_EMAIL=you@example.com \
  ADMIN_ALLOWED_EMAILS=you@example.com ADMIN_BASE_PATH=/admin \
  node --env-file=.env apps/admin/dist/main.js     # then open http://localhost:8081/admin
```

`.env` must contain `DATABASE_URL_READONLY`, `RP_STELLAR_NETWORK` and `MERCHANT_ADDRESS`.

## Image

`infra/docker/Dockerfile --target admin`, built, checked (`scripts/check-image.sh`), scanned and
signed like the other services.
