import fs from "fs";
import path from "path";
import { exportWallet } from "@open-wallet-standard/core";
import { mnemonicToAccount, privateKeyToAccount } from "viem/accounts";

export function getArg(args, name, fallback = undefined) {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  return fallback;
}

export function getAllArgs(args, name) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === name && args[i + 1]) out.push(args[i + 1]);
  }
  return out;
}

export function loadDotEnvFromCwd() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;

  const envText = fs.readFileSync(envPath, "utf8");
  for (const line of envText.split(/\r?\n/)) {
    if (!line || line.trim().startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const key = line.slice(0, idx).trim();
    const value = line.slice(idx + 1).trim();
    if (!(key in process.env)) process.env[key] = value;
  }
}

export function defaultRpcUrl() {
  return "https://rpc.tempo.xyz";
}

function isHexPrivateKey(value) {
  return /^(0x)?[0-9a-fA-F]{64}$/.test(value);
}

function looksLikeMnemonic(value) {
  return value.trim().split(/\s+/).length >= 12;
}

export function createViemAccountFromOwsWallet({
  walletName,
  passphrase,
  vaultPath,
  index = 0,
}) {
  if (!walletName) {
    throw new Error("Missing wallet name. Set OWS_WALLET_NAME or pass --wallet-name.");
  }

  let secret = exportWallet(walletName, passphrase, vaultPath)?.trim();

  try {
    if (!secret) {
      throw new Error(`OWS wallet \"${walletName}\" did not return exportable key material.`);
    }

    if (isHexPrivateKey(secret)) {
      return privateKeyToAccount(secret.startsWith("0x") ? secret : `0x${secret}`);
    }

    if (looksLikeMnemonic(secret)) {
      return mnemonicToAccount(secret, { accountIndex: index });
    }

    throw new Error(`Unsupported OWS export format for wallet \"${walletName}\".`);
  } finally {
    // Best-effort memory hygiene for temporary signer material.
    secret = "";
  }
}