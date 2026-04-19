# Tempo MPP Skill For AIsa Endpoints

Session-based paid API access to AIsa endpoints over Tempo MPP.

## What This Workspace Provides

- MPP session request client: `scripts/mpp_client.mjs`
- Environment checks: `scripts/check-env.sh`
- Wallet/bootstrap helpers: `scripts/setup.mjs`

## Key Environment Variables

- `OWS_WALLET_NAME` (required wallet name for signing)
- `OWS_PASSPHRASE` (optional owner passphrase or api key token)
- `TEMPO_RPC_URL` (optional RPC override, default `https://rpc.tempo.xyz`)

Signer note:

- Scripts export mnemonic/private key from OWS at runtime to build a viem account.
- Exported signer material is used in-memory and not persisted by these scripts.

## Quick Start

1. Install dependencies:

```bash
npm install
```

2. Verify environment:

```bash
bash scripts/check-env.sh
```

3. Prepare signer:

- Preferred (OWS):

```bash
node scripts/setup.mjs create-wallet --wallet-name aisaclaw-wal
export OWS_WALLET_NAME="aisaclaw-wal"
```

4. Ensure wallet has mainnet gas + USDC.e, and keep at least 1 USDC in the wallet at all times, then verify balance:

```bash
node scripts/setup.mjs balance
```

Note:

- `create-wallet` will automatically check on-chain balance and warn if USDC.e is below 1.

5. Open a reusable session:

```bash
node scripts/mpp_client.mjs open --endpoint /apis/v2/twitter/user/info?userName=jack
```

6. Send one or more paid requests on that session:

```bash
node scripts/mpp_client.mjs request --endpoint /apis/v2/twitter/user/info --query userName=elonMusk
node scripts/mpp_client.mjs request --endpoint /apis/v2/scholar/search/scholar --query query=bitcoin --method POST --body '{}'
```

7. Close the session to settle:

```bash
node scripts/mpp_client.mjs close
```

## Session Notes

- Session state is saved locally in `.tempo_mpp_session.json` (override with `--session-file`).
- `open` requires `--endpoint`.
- `open` creates/reuses a channel and stores `channelId` + cumulative amount.
- `request` signs vouchers against the stored channel and updates local cumulative state.
- `close` signs a close voucher and returns settlement receipt/tx status.
- Legacy one-shot mode is still available via `node scripts/mpp_client.mjs run ...` (or by omitting the command).

## Troubleshooting

- Repeated 402:
  - Verify URL/path mapping (`/apis/v2/...`; script auto-adds `/mpp` prefix).
  - Verify signer source (`OWS_WALLET_NAME`) and wallet passphrase if configured.
- Close fails:
  - Inspect `close.receipt` and `close.reference`.
  - If `txHash` exists, inspect on-chain status.
- Missing signer:
  - Set `OWS_WALLET_NAME` and rerun.

## Resources

- [Machine Payments Protocol](https://mpp.dev/overview) - HTTP payment standard
- [Open Wallet Standard](https://openwallet.sh/) - Local wallet management for agents
- [AIsa API Docs](https://docs.aisa.one/) - Full endpoint documentation
