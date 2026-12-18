<p align="center"><a href="https://vigiles.trade"><img src="art/banner.jpg" alt="Vigiles, the night desk for tokenized stocks" width="100%"></a></p>

# Vigiles

A desk on Robinhood Chain where two people trade a tokenized stock while NYSE is closed. Shares and dollars swap at once at a Chainlink price. The jump to the next opening price, up to a collar, is settled between them from margins they both post.

[Website](https://vigiles.trade) · [How it works](https://vigiles.trade/docs.html) · [Proof](https://vigiles.trade/proof) · [X](https://x.com/vigilestrade)

**Status:** the [proof page](https://vigiles.trade/proof) checks every claim against the chain and says what is live and what is not yet, including whether the contracts are deployed and the token exists. Any VIGIL address that is not shown on vigiles.trade is not ours.

## A night at the desk

1. NYSE closes at 1:00 PM PT. Two people agree on a trade, NVDA for example, at the Chainlink price.
2. Shares and dollars change hands at once. Both sides post a margin.
3. The bell rings at 6:30 AM PT. The first Chainlink round after it is the opening price.
4. The gap between the two prices, up to the collar, is paid from one margin to the other. The rest goes back.

## Contracts

All in `contracts/Vigiles.sol` (Solidity 0.8.26). The exact compiler input is `contracts/standard-input.json`.

| Contract | Job |
|---|---|
| NyseClock | Opening hours, daylight saving, holidays and half days through 2028 |
| VigilesDesk | Offers, trades, margins, the opening print, settlement |
| WatchHouse | Splits desk fees: 70% to VIGIL on watch, 30% to the Pyre |
| Pyre | Can only swap its USDG to ETH, buy VIGIL on its own pool and send it to 0x…dEaD |

The opening print is the first Chainlink round within 15 minutes of the bell. If there is none, the last round before the bell counts.

## What you trust

- The owner can list another stock with its feeds, pause new trades in one, set the fee up to 0.30%, and hand the role to another wallet, which has to accept it. The owner can't move a margin, set a price, or change a listed stock's feed or collar.
- The creator fee of VIGIL trades on Pons goes to the owner's wallet in ETH. No contract splits it.
- The owner's wallet chooses when the Pyre burns, up to $1,000 an hour. After a silent week anyone can burn up to $100.
- Anyone can settle a trade after the bell. `engine/keeper.mjs` does it automatically when it has gas, and has no rights in any contract.
- No outside firm has audited the contracts. Our own review and scanner results are in [AUDIT.md](AUDIT.md). Keep amounts small.

## Run the tests

```
cd test && npm install
node build.cjs && node sync.cjs
node clock.test.cjs
node desk.test.cjs a      # a, b, c, d, e, f
node robust.cjs
bash e2e.sh               # a full night and morning in a browser, on a local chain
```

`main.cjs` runs the same trade as a simulation against mainnet, with real NVDA and USDG. `eth.cjs` does the same for linking, burning and buying back. They send nothing.

## Layout

`site/` pages · `engine/` API, proof page, owner panel, keeper · `contracts/` · `test/`

MIT license.
