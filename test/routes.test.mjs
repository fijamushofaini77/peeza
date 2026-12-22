// The money path of the paid route, against a stand-in facilitator that counts what it is asked to settle.
// Offline: nothing leaves this machine, nothing is signed.
import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { decodePaymentRequiredHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import express from "express";
import { LIFETIME_SECONDS, ROUTE, createRoutes } from "../src/routes.mjs";

const USDC = {
  "stellar:testnet": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "stellar:pubnet": "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
};

// Stand-in for Horizon, so the tests never leave this machine.
const ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const usdc = (extra = {}) => ({ asset_code: "USDC", asset_issuer: ISSUER, balance: "0.0000000", limit: "100.0000000", buying_liabilities: "0.0000000", is_authorized: true, ...extra });
let horizon = () => Response.json({ balances: [usdc()] });
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  String(input).startsWith("https://horizon") ? Promise.resolve(horizon()) : realFetch(input, init);
const ADDRESS = Keypair.random().publicKey();
const VALID = JSON.stringify({ address: ADDRESS });

function standInFacilitator(network) {
  const calls = { verify: 0, settle: 0 };
  const payer = Keypair.random().publicKey();
  return {
    calls,
    async getSupported() {
      return { kinds: [{ x402Version: 2, scheme: "exact", network, extra: { areFeesSponsored: true } }], extensions: [], signers: {} };
    },
    async verify() {
      calls.verify += 1;
      return { isValid: true, payer };
    },
    async settle() {
      calls.settle += 1;
      return { success: true, transaction: "stand-in-transaction", network, payer };
    },
  };
}

async function withSeller(network, run) {
  const payTo = Keypair.random().publicKey();
  const facilitator = standInFacilitator(network);
  const app = express().use(createRoutes({ facilitatorClient: facilitator, network, payTo })); // as server.mjs does
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${server.address().port}${ROUTE}`;
  try {
    await run({ url, payTo, facilitator });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function challenge(url) {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(response.status, 402);
  return decodePaymentRequiredHeader(response.headers.get("payment-required"));
}

async function pay(url, required, body, contentType = "application/json") {
  const payload = { x402Version: 2, accepted: required.accepts[0], resource: required.resource, payload: { transaction: "AAAA" } };
  return fetch(url, {
    method: "POST",
    headers: { "content-type": contentType, "payment-signature": encodePaymentSignatureHeader(payload) },
    body,
  });
}

for (const network of ["stellar:testnet", "stellar:pubnet"]) {
  test(`${network}: the 402 asks for the configured payTo, network, USDC and lifetime`, async () => {
    await withSeller(network, async ({ url, payTo, facilitator }) => {
      const required = await challenge(url);
      assert.equal(required.accepts.length, 1);
      const [offer] = required.accepts;
      assert.equal(offer.scheme, "exact");
      assert.equal(offer.network, network);
      assert.equal(offer.payTo, payTo);
      assert.equal(offer.asset, USDC[network]);
      assert.equal(offer.amount, "100000");
      assert.equal(offer.maxTimeoutSeconds, LIFETIME_SECONDS);
      assert.deepEqual(facilitator.calls, { verify: 0, settle: 0 });
    });
  });
}

test("a valid request with a payment is answered 200 and settled once", async () => {
  await withSeller("stellar:testnet", async ({ url, facilitator }) => {
    const response = await pay(url, await challenge(url), VALID);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).ready, true);
    assert.deepEqual(facilitator.calls, { verify: 1, settle: 1 });
  });
});

const refused = [
  ["the reject case (not an address)", JSON.stringify({ address: "not-an-address" }), "application/json", 400],
  ["a body without address", JSON.stringify({ note: "nothing" }), "application/json", 400],
  ["a body that is not JSON", "{not json", "application/json", 400],
  ["a body over 16 KB", JSON.stringify({ address: "x".repeat(17 * 1024) }), "application/json", 413],
  ["a body that is not sent as JSON", "address=x", "application/x-www-form-urlencoded", 400],
];
for (const [what, body, contentType, status] of refused) {
  test(`${what}: refused with ${status} after the payment is verified, and not settled`, async () => {
    await withSeller("stellar:testnet", async ({ url, facilitator }) => {
      const response = await pay(url, await challenge(url), body, contentType);
      assert.equal(response.status, status);
      assert.equal(facilitator.calls.verify, 1, "the payment was verified, so X402-11 has something to watch");
      assert.equal(facilitator.calls.settle, 0, "a refused request is not settled");
    });
  });
}

const verdicts = [
  ["account_not_found", () => new Response("", { status: 404 })],
  ["no_trustline", () => Response.json({ balances: [{ asset_type: "native", balance: "10.0000000" }] })],
  ["no_trustline", () => Response.json({ balances: [usdc({ asset_issuer: Keypair.random().publicKey() })] })],
  ["not_authorized", () => Response.json({ balances: [usdc({ is_authorized: false })] })],
  ["limit_reached", () => Response.json({ balances: [usdc({ balance: "100.0000000" })] })],
];
for (const [reason, answer] of verdicts) {
  test(`${reason}: answered 200 with ready false, and settled`, async () => {
    const normal = horizon;
    horizon = answer;
    try {
      await withSeller("stellar:testnet", async ({ url, facilitator }) => {
        const response = await pay(url, await challenge(url), VALID);
        assert.equal(response.status, 200);
        const body = await response.json();
        assert.equal(body.ready, false);
        assert.equal(body.reason, reason);
        assert.equal(facilitator.calls.settle, 1);
      });
    } finally {
      horizon = normal;
    }
  });
}

test("when Horizon fails: 502, and not settled", async () => {
  const normal = horizon;
  horizon = () => new Response("", { status: 503 });
  try {
    await withSeller("stellar:testnet", async ({ url, facilitator }) => {
      const response = await pay(url, await challenge(url), VALID);
      assert.equal(response.status, 502);
      assert.equal(facilitator.calls.settle, 0);
    });
  } finally {
    horizon = normal;
  }
});

test("without a payment, the paid route answers 402 and the facilitator is not asked to settle", async () => {
  await withSeller("stellar:testnet", async ({ url, facilitator }) => {
    for (const path of ["", "/", "?x=1"]) {
      const response = await fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      assert.equal(response.status, 402, `POST ${ROUTE}${path}`);
    }
    assert.equal(facilitator.calls.settle, 0);
  });
});

test("/health is free", async () => {
  await withSeller("stellar:testnet", async ({ url }) => {
    const response = await fetch(url.replace(ROUTE, "/health"));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, network: "stellar:testnet" });
  });
});
