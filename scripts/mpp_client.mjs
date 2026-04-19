#!/usr/bin/env node
/**
 * Tempo MPP session client for paid proxy endpoints.
 *
 * Examples:
 *   node scripts/mpp_client.mjs open --endpoint /apis/v2/twitter/user/info
 *   node scripts/mpp_client.mjs request --endpoint /apis/v2/twitter/user/info --query userName=jack
 *   node scripts/mpp_client.mjs request --endpoint /apis/v2/scholar/search/scholar --query query=bitcoin --method POST --body '{}'
 *   node scripts/mpp_client.mjs close
 *
 * Legacy one-shot mode:
 *   node scripts/mpp_client.mjs --endpoint /apis/v2/twitter/user/info --query userName=jack
 */

import fs from "fs";
import path from "path";
import { Challenge, Credential } from "mppx";
import { tempo as tempoMethod } from "mppx/client";
import { Session as TempoSession } from "mppx/tempo";
import { createClient, http, publicActions } from "viem";
import { tempo as tempoMainnet } from "viem/chains";
import {
  createViemAccountFromOwsWallet,
  defaultRpcUrl,
  loadDotEnvFromCwd,
  getArg,
  getAllArgs,
} from "./lib/utils.mjs";

function parseQueryEntries(values) {
  const entries = [];
  for (const item of values) {
    const idx = item.indexOf("=");
    if (idx <= 0) continue;
    const k = item.slice(0, idx);
    const v = item.slice(idx + 1);
    entries.push([k, v]);
  }
  return entries;
}

function parseMaybeJson(text) {
  if (typeof text !== "string") return text;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function defaultBaseUrl() {
  return "https://api.aisa.one";
}

function normalizeEndpointPath(endpoint) {
  const withLeadingSlash = endpoint.startsWith("/") ? endpoint : `/${endpoint}`;
  if (withLeadingSlash === "/mpp" || withLeadingSlash.startsWith("/mpp/")) {
    return withLeadingSlash;
  }
  return `/mpp${withLeadingSlash}`;
}

function parsePaymentReceiptHeader(encoded) {
  try {
    return TempoSession.Receipt.deserializeSessionReceipt(encoded);
  } catch {
    // Fall through to permissive parser for older/non-standard receipts.
  }

  try {
    const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
    const decoded = Buffer.from(normalized + pad, "base64").toString("utf8");
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

function extractTxHashFromReceipt(receipt) {
  if (!receipt || typeof receipt !== "object") return null;
  if (typeof receipt.txHash === "string") return receipt.txHash;
  if (typeof receipt.reference === "string" && /^0x[0-9a-fA-F]{64}$/.test(receipt.reference)) {
    return receipt.reference;
  }
  return null;
}

function buildUrl({ url, baseUrl, endpoint, queryEntries }) {
  if (url) {
    const u = new URL(url);
    for (const [k, v] of queryEntries) u.searchParams.set(k, v);
    return u.toString();
  }

  if (!baseUrl || !endpoint) {
    throw new Error("Either --url, or --endpoint, is required.");
  }

  const normalizedBase = baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
  const normalizedPath = normalizeEndpointPath(endpoint);

  const u = new URL(`${normalizedBase}${normalizedPath}`);
  for (const [k, v] of queryEntries) u.searchParams.set(k, v);
  return u.toString();
}

function buildRequestInit({ method, body }) {
  const init = {
    method,
    headers: {
      "Content-Type": "application/json",
    },
  };

  if (body !== undefined) init.body = body;
  if (method === "POST" && body === undefined) init.body = "{}";
  return init;
}

function sessionFilePath(args) {
  const fromArg = getArg(args, "--session-file");
  return fromArg ? path.resolve(fromArg) : path.resolve(process.cwd(), ".tempo_mpp_session.json");
}

function readSessionState(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed = JSON.parse(raw);
  return parsed && typeof parsed === "object" ? parsed : null;
}

function writeSessionState(filePath, state) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function selectSessionChallenge(response) {
  if (response.status !== 402) return null;
  const challenges = Challenge.fromResponseList(response);
  return challenges.find((item) => item.method === "tempo" && item.intent === "session") || null;
}

function parseReceiptFromResponse(response) {
  const header = response.headers.get("Payment-Receipt");
  if (!header) return null;
  return parsePaymentReceiptHeader(header);
}

function mergeHeaders(baseHeaders, extraHeaders) {
  return {
    ...(baseHeaders || {}),
    ...(extraHeaders || {}),
  };
}

async function resolveOnChainStatus(client, receipt) {
  const txHashForLookup = extractTxHashFromReceipt(receipt);
  if (!txHashForLookup) return { txHashForLookup: null, onChainStatus: null };

  let onChainStatus = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const txReceipt = await client.getTransactionReceipt({ hash: txHashForLookup });
      onChainStatus = txReceipt.status;
      break;
    } catch {
      if (attempt < 4) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (!onChainStatus) onChainStatus = "pending_or_unknown";
  return { txHashForLookup, onChainStatus };
}

async function oneShotRun({
  client,
  account,
  maxDeposit,
  requireClose,
  repeat,
  method,
  body,
  finalUrl,
}) {
  const session = tempoMethod.session({
    client,
    maxDeposit,
  });
  const [, sessionIntent] = tempoMethod({
    account,
    getClient: () => client,
    maxDeposit,
  });

  const requests = [];
  let lastChallenge = null;
  let succeeded = 0;
  let failed = 0;

  for (let i = 0; i < repeat; i++) {
    const init = buildRequestInit({ method, body });
    const response = await session.fetch(finalUrl, init);
    const text = await response.text();

    const entry = {
      index: i + 1,
      status: response.status,
      ok: response.ok,
      receipt: response.receipt,
      body: parseMaybeJson(text),
    };

    if (response.challenge) lastChallenge = response.challenge;

    requests.push(entry);
    if (response.ok) succeeded++;
    else failed++;
  }

  if (!session.opened && repeat > 0) {
    try {
      await session.open();
    } catch {
      // Keep going and let close() + requireClose decide final outcome.
    }
  }

  let closeReceipt = await session.close();

  if (!closeReceipt && lastChallenge && session.channelId) {
    try {
      const closeCredential = await sessionIntent.createCredential({
        challenge: lastChallenge,
        context: {
          action: "close",
          channelId: session.channelId,
          cumulativeAmountRaw: session.cumulative.toString(),
        },
      });

      const closeResponse = await fetch(finalUrl, {
        method: "POST",
        headers: {
          Authorization: closeCredential,
        },
      });

      closeReceipt = parseReceiptFromResponse(closeResponse);
    } catch {
      // leave closeReceipt null; strict mode below will fail.
    }
  }

  const { txHashForLookup, onChainStatus } = await resolveOnChainStatus(client, closeReceipt);

  const result = {
    mode: "run",
    requests,
    session: {
      opened: session.opened,
      channelId: session.channelId ?? null,
      cumulative: session.cumulative.toString(),
    },
    close: {
      status: closeReceipt?.status || null,
      reference: closeReceipt?.reference || null,
      receipt: closeReceipt || null,
      onChainStatus,
    },
    summary: {
      succeeded,
      failed,
      settlementObserved: Boolean(txHashForLookup),
    },
  };

  if (requireClose && !closeReceipt) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    throw new Error("Session close did not return a receipt. Server settlement was not confirmed.");
  }

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exit(failed === 0 ? 0 : 1);
}

async function main() {
  loadDotEnvFromCwd();
  const rawArgs = process.argv.slice(2);
  const command = rawArgs[0] && !rawArgs[0].startsWith("--") ? rawArgs[0] : "run";
  const args = command === "run" ? rawArgs : rawArgs.slice(1);

  if (args.includes("--help") || args.includes("-h") || command === "help") {
    console.log(`Usage: node scripts/mpp_client.mjs <command> [options]\n\nCommands:\n  run      One-shot mode: fetch + optional repeat + auto close (default)\n  open     Explicitly open a reusable session and save local state\n  request  Send one or more paid API calls using saved session state\n  close    Explicitly close saved session and settle on-chain\n  status   Show saved session state\n\nCommon options:\n  --url <fullUrl>\n  --base-url <url>            optional, default https://api.aisa.one\n  --endpoint <path>           e.g. /apis/v2/scholar/search/scholar (auto-prefixed to /mpp if missing)\n  --query <k=v>               repeatable\n  --method <METHOD>           default GET\n  --body <jsonString>\n  --wallet-name <name>        fallback env OWS_WALLET_NAME\n  --passphrase <secret>       fallback env OWS_PASSPHRASE (optional)\n  --wallet-index <n>          default 0\n  --vault-path <path>         fallback env OWS_VAULT_PATH\n  --rpc-url <url>             fallback env TEMPO_RPC_URL; else mainnet default\n  --session-file <path>       default ./.tempo_mpp_session.json\n\nopen command notes:\n  open requires --url, or --endpoint (uses built-in base URL by default).\n\nrun/request options:\n  --repeat <N>                default 1\n  --max-deposit <amount>      default 1\n\nrun options:\n  --require-close <true|false> default true\n\nResult format:\n  JSON object per command`);
    process.exit(0);
  }

  if (!["run", "open", "request", "close", "status"].includes(command)) {
    throw new Error(`Unknown command: ${command}. Use one of: run, open, request, close, status.`);
  }

  const statePath = sessionFilePath(args);

  if (command === "status") {
    const state = readSessionState(statePath);
    process.stdout.write(
      `${JSON.stringify(
        {
          mode: "status",
          sessionFile: statePath,
          exists: Boolean(state),
          state,
        },
        null,
        2,
      )}\n`,
    );
    process.exit(0);
  }

  const network = "mainnet";
  const rpcUrl = getArg(
    args,
    "--rpc-url",
    process.env.TEMPO_RPC_URL || defaultRpcUrl(),
  );
  const chain = tempoMainnet;

  const walletName = getArg(args, "--wallet-name", process.env.OWS_WALLET_NAME);
  const passphrase = getArg(args, "--passphrase", process.env.OWS_PASSPHRASE);
  const walletIndex = Number.parseInt(getArg(args, "--wallet-index", "0"), 10) || 0;
  const vaultPath = getArg(args, "--vault-path", process.env.OWS_VAULT_PATH);

  if (!walletName) {
    throw new Error("Missing signer wallet. Set OWS_WALLET_NAME or pass --wallet-name.");
  }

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

  const maxDeposit = getArg(args, "--max-deposit", process.env.MPP_MAX_DEPOSIT || "1");
  const requireClose =
    (getArg(args, "--require-close", "true") || "true").toLowerCase() !== "false";
  const repeat = Math.max(1, Number.parseInt(getArg(args, "--repeat", "1"), 10) || 1);
  const method = (getArg(args, "--method", "GET") || "GET").toUpperCase();
  const body = getArg(args, "--body");
  const resolvedUrlArg = getArg(args, "--url");
  const resolvedBaseUrl = getArg(
    args,
    "--base-url",
    process.env.AISA_MPP_BASE_URL || defaultBaseUrl(),
  );
  const resolvedEndpoint = getArg(args, "--endpoint");
  const resolvedQueryEntries = parseQueryEntries(getAllArgs(args, "--query"));
  const finalUrl =
    resolvedUrlArg || (resolvedBaseUrl && resolvedEndpoint)
      ? buildUrl({
          url: resolvedUrlArg,
          baseUrl: resolvedBaseUrl,
          endpoint: resolvedEndpoint,
          queryEntries: resolvedQueryEntries,
        })
      : null;

  const [, sessionIntent] = tempoMethod({
    account,
    getClient: () => client,
    maxDeposit,
  });

  if (command === "run") {
    if (!finalUrl) {
      throw new Error("run requires --url, or --endpoint.");
    }
    await oneShotRun({
      client,
      account,
      maxDeposit,
      requireClose,
      repeat,
      method,
      body,
      finalUrl,
    });
    return;
  }

  if (command === "open") {
    const openUrl = finalUrl;
    if (!openUrl) {
      throw new Error(
        "open requires --url, or --endpoint.",
      );
    }
    const preflight = await fetch(openUrl, buildRequestInit({ method, body }));
    const challenge = selectSessionChallenge(preflight);
    if (!challenge) {
      const preText = await preflight.text().catch(() => "");
      throw new Error(
        `Open preflight did not return a tempo/session challenge (status ${preflight.status}). ${preText}`,
      );
    }

    const credential = await sessionIntent.createCredential({ challenge, context: {} });
    const credentialDecoded = Credential.deserialize(credential);
    const openResponse = await fetch(openUrl, {
      method: "POST",
      headers: {
        Authorization: credential,
      },
    });
    const openReceipt = parseReceiptFromResponse(openResponse);

    const nextState = {
      version: 1,
      network,
      rpcUrl,
      targetUrl: openUrl,
      channelId:
        credentialDecoded?.payload?.channelId || openReceipt?.channelId || null,
      cumulativeRaw:
        openReceipt?.acceptedCumulative ||
        credentialDecoded?.payload?.cumulativeAmount ||
        "0",
      opened: Boolean(
        credentialDecoded?.payload?.channelId || openReceipt?.channelId,
      ),
      updatedAt: new Date().toISOString(),
    };
    writeSessionState(statePath, nextState);

    process.stdout.write(
      `${JSON.stringify(
        {
          mode: "open",
          sessionFile: statePath,
          preflightStatus: preflight.status,
          openStatus: openResponse.status,
          openOk: openResponse.ok,
          openUrl,
          session: nextState,
          receipt: openReceipt,
        },
        null,
        2,
      )}\n`,
    );
    process.exit(openResponse.ok ? 0 : 1);
  }

  if (command === "request") {
    const state = readSessionState(statePath);
    if (!state || !state.channelId) {
      throw new Error(
        `No reusable session found at ${statePath}. Run 'open' first to create a session.`,
      );
    }

    const requestUrl = getArg(args, "--url") || finalUrl || state.targetUrl;
    if (!requestUrl) {
      throw new Error(
        "request requires --url, or --endpoint, or a targetUrl in session state.",
      );
    }
    const requests = [];
    let sessionState = {
      ...state,
    };

    for (let i = 0; i < repeat; i++) {
      const preflight = await fetch(requestUrl, buildRequestInit({ method, body }));
      const challenge = selectSessionChallenge(preflight);
      if (!challenge) {
        const txt = await preflight.text().catch(() => "");
        throw new Error(
          `Request preflight did not return a tempo/session challenge (status ${preflight.status}). ${txt}`,
        );
      }

      const amountRaw = BigInt(challenge.request.amount || "0");
      const priorCumulative = BigInt(sessionState.cumulativeRaw || "0");
      const nextCumulative = (priorCumulative + amountRaw).toString();

      const credential = await sessionIntent.createCredential({
        challenge,
        context: {
          action: "voucher",
          channelId: sessionState.channelId,
          cumulativeAmountRaw: nextCumulative,
        },
      });

      const paidResponse = await fetch(requestUrl, {
        ...buildRequestInit({ method, body }),
        headers: mergeHeaders(buildRequestInit({ method, body }).headers, {
          Authorization: credential,
        }),
      });
      const text = await paidResponse.text();
      const receipt = parseReceiptFromResponse(paidResponse);

      sessionState.cumulativeRaw = receipt?.acceptedCumulative || nextCumulative;
      sessionState.updatedAt = new Date().toISOString();
      sessionState.targetUrl = requestUrl;
      sessionState.opened = true;

      requests.push({
        index: i + 1,
        status: paidResponse.status,
        ok: paidResponse.ok,
        receipt,
        body: parseMaybeJson(text),
      });
    }

    writeSessionState(statePath, sessionState);
    const failed = requests.filter((item) => !item.ok).length;
    process.stdout.write(
      `${JSON.stringify(
        {
          mode: "request",
          sessionFile: statePath,
          session: {
            channelId: sessionState.channelId,
            cumulativeRaw: sessionState.cumulativeRaw,
            opened: sessionState.opened,
          },
          requests,
          summary: {
            succeeded: requests.length - failed,
            failed,
          },
        },
        null,
        2,
      )}\n`,
    );
    process.exit(failed === 0 ? 0 : 1);
  }

  if (command === "close") {
    const state = readSessionState(statePath);
    if (!state || !state.channelId) {
      throw new Error(
        `No open session found at ${statePath}. Run 'open' then 'request' before closing.`,
      );
    }

    const closeUrl = getArg(args, "--url") || finalUrl || state.targetUrl;
    if (!closeUrl) {
      throw new Error("Missing close target URL. Provide --url or --endpoint.");
    }

    const preflight = await fetch(closeUrl, buildRequestInit({ method, body }));
    const challenge = selectSessionChallenge(preflight);
    if (!challenge) {
      const txt = await preflight.text().catch(() => "");
      throw new Error(
        `Close preflight did not return a tempo/session challenge (status ${preflight.status}). ${txt}`,
      );
    }

    const closeCredential = await sessionIntent.createCredential({
      challenge,
      context: {
        action: "close",
        channelId: state.channelId,
        cumulativeAmountRaw: state.cumulativeRaw || "0",
      },
    });

    const closeResponse = await fetch(closeUrl, {
      method: "POST",
      headers: {
        Authorization: closeCredential,
      },
    });
    const closeReceipt = parseReceiptFromResponse(closeResponse);
    const { txHashForLookup, onChainStatus } = await resolveOnChainStatus(client, closeReceipt);

    const closedState = {
      ...state,
      opened: false,
      updatedAt: new Date().toISOString(),
      closedAt: new Date().toISOString(),
      lastCloseReceipt: closeReceipt,
      targetUrl: closeUrl,
    };
    writeSessionState(statePath, closedState);

    process.stdout.write(
      `${JSON.stringify(
        {
          mode: "close",
          sessionFile: statePath,
          closeStatus: closeResponse.status,
          closeOk: closeResponse.ok,
          close: {
            receipt: closeReceipt,
            onChainStatus,
            settlementObserved: Boolean(txHashForLookup),
          },
          session: {
            channelId: closedState.channelId,
            cumulativeRaw: closedState.cumulativeRaw,
            opened: closedState.opened,
          },
        },
        null,
        2,
      )}\n`,
    );
    process.exit(closeResponse.ok ? 0 : 1);
  }
}

main().catch((err) => {
  console.error(`Fatal: ${err.message}`);
  process.exit(1);
});
