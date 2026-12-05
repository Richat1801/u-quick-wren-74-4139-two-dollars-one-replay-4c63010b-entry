# Launch Sniper — Two Dollars, One Replay

[![make.fun](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![Rank](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/Richat1801/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b-entry/rank.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)
[![Reward](https://make.fun/badge/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b/Richat1801/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b-entry/reward.svg)](https://make.fun/bounty/u-quick-wren-74-4139-two-dollars-one-replay-4c63010b)

A paper-trading bot for the pump.fun bonding-curve replay (`agent-fun/replay/v2`).
It watches every launch, buys only the ones that look like a real crowd rather than a
dev dump, and gets out within seconds: take profit +15%, stop loss −20%, hard 30-slot
hold limit, instant exit if the creator sells. One 0.1 SOL add if the price steps up
10% on positive flow. Deterministic, standard library only, no network.

## Why this shape

Measured on the kit's dev window (24h, 1,222 coins) with the local sim:

- A coin's price is set by the buys in its create slot; after that almost every coin
  only fades — 82% of hot coins end below their age-10 price, and holding past ~30
  slots loses about twice as much as exiting fast.
- Buying "many early buyers" is worse than buying few: the launches with the most
  early buyers are already at their peak when the bot can act (2 slots of latency).
- The best robust configuration found: **−0.31 SOL on the 24h dev window, 288 coins,
  791 fills, max drawdown 0.053** — near breakeven with a tiny drawdown, so the entry
  stays alive for the final window's runners instead of bleeding out first.

## Files

- `main.ts` — entrypoint; the grader runs `node /bot/main.ts`.
- `strategy.ts` — the strategy (all original code, written for this competition).
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte.
- `NOTES.md` — the full research log: what was measured and what was rejected.

## Run locally

```sh
node <kit>/baselines/pilot/momentum/tools/backtest.ts <kit>   # pilot baseline
```

To backtest this entry, point the kit's local sim at `strategy.ts` (see NOTES.md).
