# Wasit session notes (2026-12-22 UTC)

Wasit 0.8.0 on macOS, with PayReady built from wasit-starter. An AI coding assistant helped write the code and read the
errors. No key appears below.

| Step | Command | Result |
| --- | --- | --- |
| Free checks, testnet | `wasit run --read-only --start` | X402-01 to X402-05 pass |
| First paid run | `wasit run --start` | no-verdict: the payer had no test USDC |
| After the Circle faucet, public facilitator | same | X402-06 failed: `fee_exceeds_maximum` |
| With an OpenZeppelin testnet key | same | X402-01 to X402-11 pass |
| Mainnet read-only, no seller running | `wasit run --read-only --env mainnet` | no-verdict: `ECONNREFUSED` |
| Mainnet read-only, seller running | same | X402-01 to X402-05 pass |
| CI, public facilitator | run by hand, `testnet-full` | X402-06 failed: `fee_exceeds_maximum` |
| CI, after passing `OZ_TESTNET_API_KEY` to the seller | push to `main` | testnet 11 pass, mainnet read-only 5 pass |

Other things met on the way:

- The first CI run failed because `payTo` was still the placeholder.
- `npm test` fails while `testnet-run.txt` is in the folder, because the safety test reads its transaction hash as a
  possible key.
