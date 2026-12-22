// The seller's routes, as an Express router: one free route (/health) and one paid route (POST /paid). Kept apart
// from server.mjs so the tests can run them against a stand-in facilitator, without a network.
// server.mjs creates the Express app and mounts this router. Not named app.mjs or index.mjs: hosts such as Vercel
// take app.*, index.* and server.* (also under src/) as the entrypoint, and the entrypoint must import express.
//
// The route answers 400 to a body without `topic`. The payment middleware has verified the payment by then, and it
// does not settle it because the answer is 400 or above: that is the request wasit.config.json declares invalid
// (its `reject` case), which Wasit's check X402-11 sends to prove that a refused request is not charged.
// Note: @x402/express settles every answer below 400, redirects included. Refuse with 4xx or 5xx only.
import express from "express";
import { StrKey } from "@stellar/stellar-sdk";
import { paymentMiddlewareFromConfig } from "@x402/express";
import { ExactStellarScheme } from "@x402/stellar/exact/server";

export const PRICE = "$0.01"; // keep it low: on mainnet the run pays it with your own funds
export const LIFETIME_SECONDS = 60; // how long a signed payment stays valid (maxTimeoutSeconds); X402-11 needs 30 to 300
export const ROUTE = "/paid";

// Where accounts are read from, and Circle's USDC issuer, on each network.
const HORIZON = {
  "stellar:testnet": "https://horizon-testnet.stellar.org",
  "stellar:pubnet": "https://horizon.stellar.org",
};
const USDC_ISSUER = {
  "stellar:testnet": "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  "stellar:pubnet": "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
};

// Amounts have 7 decimals: compare them as whole stroops, not as floating point.
const stroops = (amount) => BigInt(String(amount ?? "0").replace(".", ""));

/** Can this account receive USDC now? `account` is Horizon's record, or null when there is no such account. */
function readiness(account, network) {
  if (account === null) {
    return { ready: false, reason: "account_not_found", detail: "The account does not exist on this network." };
  }
  const line = account.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER[network]);
  if (!line) {
    return { ready: false, reason: "no_trustline", detail: "The account has no trustline to Circle's USDC." };
  }
  if (line.is_authorized === false) {
    return { ready: false, reason: "not_authorized", detail: "The issuer has not authorized this trustline." };
  }
  const room = stroops(line.limit) - stroops(line.balance) - stroops(line.buying_liabilities);
  if (room <= 0n) {
    return { ready: false, reason: "limit_reached", detail: "The trustline has no room for more USDC." };
  }
  return { ready: true, reason: "ok", detail: "The account can receive USDC." };
}

export function createRoutes({ facilitatorClient, network, payTo }) {
  const router = express.Router();

  // Free: Wasit waits for this address before a run (service.ready in wasit.config.json).
  router.get("/health", (_req, res) => res.json({ ok: true, network }));

  router.use(
    paymentMiddlewareFromConfig(
      {
        [`POST ${ROUTE}`]: {
          accepts: { scheme: "exact", price: PRICE, network, payTo, maxTimeoutSeconds: LIFETIME_SECONDS },
        },
      },
      facilitatorClient,
      [{ network, server: new ExactStellarScheme() }],
    ),
  );

  // Paid: is this address ready to receive USDC? A 4xx or 5xx answer is not charged.
  router.post(ROUTE, express.json({ limit: "16kb" }), async (req, res) => {
    const address = req.body?.address;
    if (typeof address !== "string" || !StrKey.isValidEd25519PublicKey(address)) {
      return res.status(400).json({ error: "address is required (a Stellar account address, G...)" });
    }
    try {
      const upstream = await fetch(`${HORIZON[network]}/accounts/${address}`, { signal: AbortSignal.timeout(5000) });
      if (!upstream.ok && upstream.status !== 404) {
        return res.status(502).json({ error: "Horizon did not answer" });
      }
      const account = upstream.status === 404 ? null : await upstream.json();
      return res.json({ address, network, asset: "USDC", ...readiness(account, network) });
    } catch {
      return res.status(502).json({ error: "Horizon did not answer" });
    }
  });

  // A body that is not JSON, or too large, gets a short JSON error (no stack trace). An error answer is never settled.
  router.use((error, _req, res, _next) => {
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 500 ? error.status : 500;
    res.status(status).json({ error: status === 500 ? "internal error" : "bad request" });
  });

  return router;
}
