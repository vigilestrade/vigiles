# Vigiles security review, December 2026

This is our own review plus open-source scanners. **No outside audit firm has reviewed Vigiles.** Keep amounts small until one has.

Contract source reviewed: `contracts/Vigiles.sol`, SHA-256 `6056c90a359db29f638d5b032f3b9b8236adcb2acd856c27f0c3097833b5a539`. Compiler 0.8.26, via-IR, 400 runs, cancun. The site serves the same file at https://vigiles.trade/contracts/Vigiles.sol, and https://vigiles.trade/proof checks that it still matches.

## What was done

| Check | Tool | Result |
|---|---|---|
| Line-by-line reading of all four contracts | manual | no critical or high issue found; 4 hardening changes made (below) |
| Static analysis | Slither 0.11, 102 detectors | 0 high. Remaining medium items reviewed: false positives (see notes) |
| Unit and property tests | `test/desk.test.cjs` a–f, `clock.test.cjs` | 94 + 3 pass, 0 fail. Includes 60 random trades where every unit of USDG is accounted for |
| Full night in a browser on a local chain | `test/e2e.sh` (Playwright) | 30 pass: deploy from the panel, post, fill, watch, bell, settle, buyback, dev burn |
| Mainnet simulation, nothing sent | `test/main.cjs`, `test/eth.cjs` with `eth_simulateV1` | 17 + 16 pass with real NVDA, USDG, Chainlink feeds and the Uniswap v4 pool manager |
| Server and panel | `robust.cjs`, `panel.test.cjs`, manual reading | 12 + 9 pass |
| JavaScript and secrets scan | Semgrep (javascript, nodejs, secrets rules) | 0 findings |
| Dependencies | `npm audit` | 0 vulnerabilities |
| Live site from outside | curl, TLS, path traversal, hidden files, bad input | everything that must be closed is closed; TLS 1.2 and 1.3 only |

## Changes made during this review

1. **Owner hand-over in two steps.** `setOwner` only proposes; the new wallet must call `acceptOwner`. A mistyped address can no longer take the desk.
2. **Events for every owner change:** `FeeSet`, `OwnerProposed`, `OwnerChanged`, `KeeperSet`.
3. **`WatchHouse.sync()` is guarded** like every other state-changing function.
4. **Web hardening:** a strict Content-Security-Policy on every page, no inline scripts, the service runs as its own user instead of root (systemd exposure 6.4 → 3.9), `ws` patched.

## Notes on scanner findings

- *reentrancy-no-eth / benign / events*: every function that moves tokens is `guarded`, USDG and stock tokens do not call back, and the Pyre callback only accepts the pool manager.
- *divide-before-multiply*: the order is deliberate. Rounding is always toward the desk keeping nothing extra; the random-trade test checks the total to the last unit.
- *incorrect-equality, timestamp, missing-zero-check*: intended (dust trades close at once, the clock is time-based by design, zero keeper means "nobody").

## Risks that remain, by design

- **Chainlink is trusted.** Prices and the opening print come from Robinhood's Chainlink feeds. A wrong feed means wrong settlement, up to the collar.
- **The night price can lag** by up to one feed step (0.5%). Makers set a spread or a limit price for this.
- **No sequencer-uptime feed** exists on Robinhood Chain, so the desk cannot pause itself during a chain outage. Fills refuse prices older than 25 hours.
- **The owner can list a new stock** with feeds of its choice. That never touches existing stocks or trades; check a new stock's feeds before trading it.
- **After 7 silent days anyone may burn $100 from the Pyre**, choosing their own minimum, so that one burn can be sandwiched.
- **The owner panel runs on our server.** It never holds a key: every transaction is shown in your wallet first.
