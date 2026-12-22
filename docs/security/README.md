# Security records

- `contract-review.md` — self-run contract security review (plan §6); started in Sprint 4.
- Record here every new secret, external host or capability (context §21).

## External hosts

- **Stellar RPC providers (2026-12-22).** The API, worker and admin call the providers in
  `RP_STELLAR_RPC_URL` and `RP_STELLAR_RPC_FALLBACK_URLS`. Mainnet production uses free public
  endpoints with no API key: `rpc.lightsail.network`, with `mainnet.sorobanrpc.com` and
  `soroban-rpc.mainnet.stellar.gateway.fm` as fallbacks. They see only public chain data and
  signed transactions; no secret is sent. A provider serving another network passphrase is never
  used. Provider URLs can contain keys, so only hosts are logged, stored (`rpc_endpoint_events`)
  or shown. Add the hosts to the egress allow-list where one applies
  (`infra/k8s/base/cilium-fqdn.yaml.example`). See
  [../runbooks/rpc-provider-outage.md](../runbooks/rpc-provider-outage.md).
- **Retired:** the QuickNode mainnet endpoint. Its key was printed to CloudWatch by crash logs
  (2026-12-14 to 22), so it must be revoked.
