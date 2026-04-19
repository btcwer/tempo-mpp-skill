# Setup

## OWS signer setup

Preferred signer source is an OWS wallet selected by name.

```bash
node scripts/setup.mjs create-wallet --wallet-name aisaclaw-wal
export OWS_WALLET_NAME="aisaclaw-wal"
```

Optional for policy/token access:

```bash
export OWS_PASSPHRASE="<wallet-passphrase-or-ows_key_token>"
```

## Base URL and RPC

- `AISA_MPP_BASE_URL=https://api.aisa.one`
- `TEMPO_RPC_URL` (optional, default `https://rpc.tempo.xyz`)

## Sanity checks

```bash
bash scripts/check-env.sh
node scripts/setup.mjs balance
```

## Minimum balance requirement

- Keep wallet USDC.e balance at or above 1 USDC.
- `node scripts/setup.mjs create-wallet` automatically checks balance and warns if USDC.e is below 1.
