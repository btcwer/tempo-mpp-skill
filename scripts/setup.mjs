#!/usr/bin/env node
/**
 * Tempo MPP setup helper.
 *
 * Usage:
 *   node setup.mjs create-wallet [--wallet-name <name>] [--words <12|24>]
 *   node setup.mjs balance [--wallet-name <name>]
 *
 * Environment:
 *   OWS_WALLET_NAME   — wallet name used for OWS signing
 *   OWS_PASSPHRASE    — optional owner passphrase or api key token
 *   OWS_VAULT_PATH    — optional OWS vault path override
 *   TEMPO_RPC_URL     — optional rpc override
 */

import {
  createClient,
  http,
  formatUnits,
  publicActions,
} from "viem";
import { createWallet } from "@open-wallet-standard/core";
import { tempo as tempoMainnet } from "viem/chains";
import { Actions } from "viem/tempo";
import {
  createViemAccountFromOwsWallet,
  defaultRpcUrl,
  loadDotEnvFromCwd,
  getArg,
} from "./lib/utils.mjs";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

loadDotEnvFromCwd();

const USDC_E = "0x20c000000000000000000000b9537d11c60e8b50";
const MIN_USDC_E_RAW = 1_000_000n;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createClientForMainnet({ walletName, passphrase, walletIndex, vaultPath, rpcUrl }) {
  const chain = tempoMainnet;

  const account = createViemAccountFromOwsWallet({
    walletName,
    passphrase,
    vaultPath,
    index: walletIndex,
  });

  const client = createClient({
    account,
    chain,
    pollingInterval: 1_000,
    transport: rpcUrl ? http(rpcUrl) : http(),
  }).extend(publicActions);

  return { account, client, chain };
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function checkBalance({ account, client, chain }) {
  console.log(`\nWallet: ${account.address}`);
  console.log(`Network: ${chain.name}`);

  const nativeBal = await client.getBalance({ address: account.address });
  const tokenBal = await Actions.token.getBalance(client, {
    account,
    token: USDC_E,
  });

  console.log(`Native balance: ${formatUnits(nativeBal, 18)}`);
  console.log(`USDC.e:         ${formatUnits(tokenBal, 6)} USDC.e`);

  return {
    nativeBal,
    tokenBal,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === "--help" || command === "-h") {
    console.log(`Usage: node setup.mjs <command> [options]

Commands:
  create-wallet           Create an OWS wallet
  balance                 Check native and USDC.e balances

Options:
  --wallet-name <name>    OWS wallet name (or set OWS_WALLET_NAME)
  --passphrase <secret>   OWS owner passphrase or api key token (optional)
  --wallet-index <n>      OWS HD account index (default: 0)
  --vault-path <path>     Optional OWS vault path override
  --words <12|24>         Word count when creating a wallet (default: 12)
  --rpc-url <url>         Optional RPC URL override

Environment:
  OWS_WALLET_NAME         Wallet name used for signing
  OWS_PASSPHRASE          Optional owner passphrase or api key token
  OWS_VAULT_PATH          Optional OWS vault path override
  TEMPO_RPC_URL           Optional RPC URL override

Notes:
  setup.mjs auto-loads a local .env file from the current working directory when present.
  Signer key material is exported from OWS at runtime and not persisted by this script.`);
    process.exit(0);
  }

  if (command === "create-wallet") {
    const walletName = getArg(args, "--wallet-name", process.env.OWS_WALLET_NAME);
    const passphrase = getArg(args, "--passphrase", process.env.OWS_PASSPHRASE);
    const walletIndex = Number.parseInt(getArg(args, "--wallet-index", "0"), 10) || 0;
    const vaultPath = getArg(args, "--vault-path", process.env.OWS_VAULT_PATH);
    const words = Number.parseInt(getArg(args, "--words", "12"), 10);
    const rpcUrl = getArg(args, "--rpc-url", process.env.TEMPO_RPC_URL) || defaultRpcUrl();

    if (!walletName) {
      console.error("Error: wallet name not found. Set OWS_WALLET_NAME or pass --wallet-name.");
      process.exit(1);
    }
    if (![12, 24].includes(words)) {
      console.error("Error: --words must be 12 or 24.");
      process.exit(1);
    }

    const wallet = createWallet(walletName, passphrase, words, vaultPath);
    const evmAccount = wallet.accounts.find((account) => account.chainId.startsWith("eip155:"));

    console.log(`Created OWS wallet: ${wallet.name}`);
    if (evmAccount) console.log(`EVM address: ${evmAccount.address}`);

    try {
      const context = createClientForMainnet({
        walletName,
        passphrase,
        walletIndex,
        vaultPath,
        rpcUrl,
      });
      const { tokenBal } = await checkBalance(context);
      if (tokenBal < MIN_USDC_E_RAW) {
        console.warn("Warning: USDC.e balance is below 1. Please manually top up this wallet to at least 1 USDC.e before using paid requests.");
      }
    } catch (err) {
      console.warn(`Warning: wallet created, but failed to check on-chain balance automatically (${err.message}). Please run 'node scripts/setup.mjs balance' and top up to at least 1 USDC.e if needed.`);
    }

    process.exit(0);
  }

  const walletName = getArg(args, "--wallet-name", process.env.OWS_WALLET_NAME);
  const passphrase = getArg(args, "--passphrase", process.env.OWS_PASSPHRASE);
  const walletIndex = Number.parseInt(getArg(args, "--wallet-index", "0"), 10) || 0;
  const vaultPath = getArg(args, "--vault-path", process.env.OWS_VAULT_PATH);
  const rpcUrl = getArg(args, "--rpc-url", process.env.TEMPO_RPC_URL) || defaultRpcUrl();

  if (!walletName) {
    console.error("Error: wallet not configured. Set OWS_WALLET_NAME or pass --wallet-name.");
    process.exit(1);
  }

  const context = createClientForMainnet({
    walletName,
    passphrase,
    walletIndex,
    vaultPath,
    rpcUrl,
  });

  switch (command) {
    case "balance":
      await checkBalance(context);
      break;

    default:
      console.error(`Unknown command: ${command}`);
      process.exit(1);
  }
}

main().catch((err) => {
  console.error(`Fatal: ${err.message}`);
  process.exit(1);
});
