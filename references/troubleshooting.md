# Troubleshooting

## Missing signer

Cause:
- `OWS_WALLET_NAME` is not set or points to a wallet that does not exist.

Fix:
- Set wallet name:
  - `export OWS_WALLET_NAME="aisaclaw-wal"`
- If wallet is passphrase-protected, set:
  - `export OWS_PASSPHRASE="..."`

## Repeated 402 responses

Cause:
- Path mapping mismatch, wrong base URL, or signer/network mismatch.

Fix:
- Verify `AISA_MPP_BASE_URL` and `--endpoint` path.
- Ensure request path is under `/apis/v2/...`.
- Confirm RPC consistency (`TEMPO_RPC_URL`).

## Close/settlement unclear

Cause:
- Session closes without an on-chain hash in receipt.

Fix:
- Inspect `close.receipt` and `close.reference`.
- If `txHash` exists, query chain receipt status.

## Runtime env mismatch

Cause:
- Variables exported in terminal are not visible to the agent process.

Fix:
- Ensure variables are exported in the shell where commands run, or load them from a local `.env`.
- Required signer variable is `OWS_WALLET_NAME`.
