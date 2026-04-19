---
name: tempo-mpp-skill
description: Call paid API endpoints through a Tempo MPP gateway using session-based payments. Use when sending paid requests via MPP to AIsa endpoints, reusing one session for multiple calls, and closing the session to settle.
---
# Tempo-mpp-skill

Use this skill for operational work with a Tempo MPP sessioned payment gateway.

## Files

- `scripts/check-env.sh` — verify local prerequisites, environment variables, and connectivity
- `scripts/setup.mjs` — create OWS wallet and check balances
- `scripts/mpp_client.mjs` — make paid MPP session API requests
- `references/setup.md` — environment and runtime guidance
- `references/troubleshooting.md` — common failures and fixes

## Workflow

1. Run `scripts/check-env.sh` first.
2. Create or select an OWS wallet:
   ```bash

   ```

  node scripts/setup.mjs create-wallet --wallet-name aisaclaw-wal
  export OWS_WALLET_NAME="aisaclaw-wal"

```
  Runtime signer material is exported from OWS per command and not persisted by these scripts.
3. Ensure wallet has mainnet gas + USDC.e, keep at least 1 USDC in the wallet, then check balance:
  ```bash
  node scripts/setup.mjs balance
```

4. If the user wants to make paid calls, use `scripts/mpp_client.mjs`.
5. Read `references/troubleshooting.md` if payment or signature errors occur.

## Session Behavior

The MPP client script follows session mode:

1. `open` requires `--endpoint`, then obtains a 402 challenge and establishes a reusable session.
2. Repeated `request` commands reuse the same payment channel with cumulative vouchers.
3. Session state is stored in `.tempo_mpp_session.json` (or `--session-file`).
4. `close` reports close receipt and attempts on-chain receipt lookup when `txHash` is present.

## Guardrails

- Use paid upstream endpoint paths under `/apis/v2/...` (`/mpp` prefix is auto-added by the script when missing).
- Keep wallet USDC.e balance at or above 1 USDC for stable paid-request operation.
- Reuse one session for multiple requests when possible (`open` once, then `request` multiple times).
- Always run `close` and inspect close receipt.
- Do not treat per-request `reference` as a settlement tx hash in session mode.
- Treat close receipt and optional `txHash` as settlement evidence.

## Typical commands

```bash
bash scripts/check-env.sh
node scripts/setup.mjs balance
 node scripts/mpp_client.mjs open --endpoint /apis/v2/twitter/user/info?userName=jack
 node scripts/mpp_client.mjs request --endpoint /apis/v2/twitter/user/info --query userName=elonMusk
 node scripts/mpp_client.mjs request --endpoint /apis/v2/scholar/search/scholar --query query=bitcoin --method POST --body '{}'
 node scripts/mpp_client.mjs close
```
