# PayReady

**Can this Stellar address receive USDC right now?** PayReady answers that over [x402](https://developers.stellar.org/docs/build/agentic-payments/x402), for $0.01 USDC a call.

A payment to an account that does not exist, or that has no USDC trustline, fails. An agent or a wallet can ask PayReady
before it pays.

Built from [wasit-starter](https://github.com/wasit-labs/wasit-starter) and checked with
[Wasit](https://github.com/wasit-labs/wasit) 0.8.0.

## The paid route

`POST /paid`

```json
{ "address": "GCRXK4TEBGJ7K35WVYQZ7IWAPTDFXUSO27OINEYRCZHSLYQIZMCG3VGX" }
```

```json
{
  "address": "GCRXK4TEBGJ7K35WVYQZ7IWAPTDFXUSO27OINEYRCZHSLYQIZMCG3VGX",
  "network": "stellar:testnet",
  "asset": "USDC",
  "ready": true,
  "reason": "ok",
  "detail": "The account can receive USDC."
}
```

| `reason` | `ready` | Meaning |
| --- | --- | --- |
| `ok` | true | The account can receive USDC |
| `account_not_found` | false | No such account on this network |
| `no_trustline` | false | No trustline to Circle's USDC |
| `not_authorized` | false | The issuer has not authorized the trustline |
| `limit_reached` | false | The trustline has no room left |

The answer comes from Horizon at the moment of the call. It does not promise that a later payment will succeed, and it
does not say how much room is left.

**What is charged.** A verdict is charged, whether `ready` is true or false. A request without a valid `G...` address gets
400 and a Horizon failure gets 502; neither is charged. Contract (`C...`) and muxed (`M...`) addresses are not supported.

`GET /health` is free.

## Run it

Node 22 or later. Put your receiving address (public `G...`, with a USDC trustline) in `pinned.payTo` of
`wasit.config.json`, then:

```sh
npm ci
npm test
npm start          # testnet, http://127.0.0.1:4413
```

A request without payment answers 402:

```sh
curl -i -X POST -H 'content-type: application/json' \
  -d '{"address":"GCRXK4TEBGJ7K35WVYQZ7IWAPTDFXUSO27OINEYRCZHSLYQIZMCG3VGX"}' http://127.0.0.1:4413/paid
```

For mainnet, set `OZ_API_KEY` (an OpenZeppelin mainnet key) and `X402_NETWORK=stellar:pubnet`; the seller listens on 4414.

## Check it with Wasit

```sh
npx -y @wasit-dev/cli@0.8.0 run --read-only --start   # free checks, X402-01 to X402-05
npx -y @wasit-dev/cli@0.8.0 run --start               # testnet payments, X402-01 to X402-11 (needs STELLAR_PRIVATE_KEY)
```

For the paid run use a testnet key made only for testing. Set `OZ_API_KEY` to a testnet key too: when testnet fees were
high, the public x402.org facilitator refused valid payments with `fee_exceeds_maximum`.

## CI

`.github/workflows/wasit.yml` runs Wasit on every pull request (free checks) and on a push to `main` (testnet payments and
mainnet read-only). Repository secrets:

| Secret | Used for |
| --- | --- |
| `WASIT_TESTNET_PAYER` | testnet payer key, made only for testing |
| `OZ_TESTNET_API_KEY` | OpenZeppelin testnet facilitator |
| `OZ_MAINNET_API_KEY` | seller on mainnet, read-only job |

None of them is given to a pull request run.

## What was tested (2026-12-22 UTC)

- `npm test`: 35 tests pass.
- Testnet, paid: X402-01 to X402-11 pass, from a terminal and in CI.
- Mainnet, read-only: X402-01 to X402-05 pass, from a terminal and in CI.
- Not run: a paid check on mainnet, and a deployed instance.

## License

MIT, from wasit-starter. See `LICENSE`.
