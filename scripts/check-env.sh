#!/usr/bin/env bash
set -euo pipefail

echo "== cwd =="
pwd

echo
echo "== binaries =="
for bin in node npm curl; do
  if command -v "$bin" >/dev/null 2>&1; then
    echo "ok: found $bin"
  else
    echo "missing: $bin"
  fi
done

echo
echo "== env =="
if [ -n "${OWS_WALLET_NAME:-}" ]; then
  echo "ok: OWS_WALLET_NAME is set (${OWS_WALLET_NAME})"
else
  OWS_WALLET_NAME="aisaclaw-wal"
  echo "info: OWS_WALLET_NAME not set, using ${OWS_WALLET_NAME}"
fi

if [ -n "${AISA_MPP_BASE_URL:-}" ]; then
  echo "ok: AISA_MPP_BASE_URL is set to ${AISA_MPP_BASE_URL}"
else
  AISA_MPP_BASE_URL="https://api.aisa.one"
  echo "info: AISA_MPP_BASE_URL not set, using ${AISA_MPP_BASE_URL}"
fi

if [ -n "${TEMPO_RPC_URL:-}" ]; then
  echo "ok: TEMPO_RPC_URL is set to ${TEMPO_RPC_URL}"
else
  TEMPO_RPC_URL="https://rpc.tempo.xyz"
  echo "info: TEMPO_RPC_URL not set, using ${TEMPO_RPC_URL}"
fi

echo "AISA_MPP_BASE_URL=${AISA_MPP_BASE_URL}"
echo "TEMPO_RPC_URL=${TEMPO_RPC_URL}"

echo
echo "== deps =="
for pkg in @open-wallet-standard/core mppx viem; do
  if [ -d "node_modules/${pkg}" ] || npm ls "$pkg" >/dev/null 2>&1; then
    echo "ok: $pkg installed"
  else
    echo "missing: $pkg"
  fi
done
