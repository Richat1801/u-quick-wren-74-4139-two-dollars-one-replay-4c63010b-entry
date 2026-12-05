# Research notes — Two Dollars, One Replay (dev window: 24h, 1,222 coins, 128,058 events)

## What the data says

- Median coin's max price multiple from create: 1.24x. Mean: 2.04x (skewed by runners).
- 44 coins reached ≥10x, 76 ≥5x, 142 ≥3x, 284 ≥2x. Max multiple caps at 14.70x — the
  bonding-curve completion multiple; 35 coins completed.
- The run happens in the CREATE slot: hot coins (real SOL ≥10 in 3 slots) are already at
  2–9x by age 3 (median 2.16x). After age 10 the average max is BELOW the age-10 price,
  and 82% of hot coins end below it. The early run is uncatchable at 2 slots of latency.
- Early-feature hit rates for max ≥3x: buyers≥8 & real SOL≥10 in 3 slots: 53% (n=87);
  real SOL≥20 in 3 slots: 97% (n=60) — but those coins are already 6–9x by the time a
  bot can buy, so the remaining upside is small and the dump eats it.

## Families tested (local sim, mean over fail keys)

- Pilot momentum (pyramid + slow exits): −9.39 SOL, dd 0.95. Breakouts fade; stops work
  but the win rate (5/76) cannot pay for them.
- Pilot reversion (buy 30–45% dips): −4.0 to +0.88 depending on the failed-tx draw —
  its bookkeeping desyncs on failed transactions; not robust.
- Pilot sniper (buy launches ≤3 slots, exit fast): −0.49 SOL, dd 0.054. Best family.
- Equal-weight buy-and-hold: only 5 coins fit the 5-position cap; −0.02 SOL, and the
  2x-take-profit variant +0.04 on 6 coins (one lucky coin, not an edge).

## Sweeps on the sniper shape (grid tool, halves shown)

- TP/SL/hold: best tp +15% / sl −20% / hold 30 slots → −0.35. Longer holds are much
  worse (−0.67 at 300 slots, −1.13 at 1500). Higher TPs are worse (win rate collapses).
- One add (+10% step, 0.1 SOL): −0.35 → −0.33.
- Entry filters: "many buyers" (≥5–8) is WORSE (−0.72…−0.80) than few (≤3) — the
  many-buyer launches are already at their peak. Selective cells (minTrades≥5,
  real SOL≥3) print +0.04…+0.05 but on 3 coins only: a single lucky coin, and they
  FAIL the 20-coin guardrail, so they are unusable.
- Final parameters: minRealSol 1 SOL (so every buy is ≥0.01 SOL and counts toward the
  guardrail), maxBuyers 3, maxAge 3, stake 0.1 SOL, 1 add, tp +15%, sl −20%,
  hold 30 slots → **−0.31 SOL, 288 coins, 791 fills, dd 0.053**, halves [−0.22, −0.09].

## Honest assessment

No family shows a robust positive edge on dev — the dev leaderboard agrees (best of
320 entries: +0.011 SOL). This entry is built to be near-breakeven with a tiny
drawdown and full guardrail compliance, so it stays alive for the final window and
takes its shot at the runners there. The $2 goes to the best final PnL above 0;
a low-drawdown, high-breadth entry maximises the chance of landing on the right
side of zero on fresh data.
