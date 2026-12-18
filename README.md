# solana-momentum-rotation-dec17

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/abbinaruto/solana-momentum-rotation-dec17/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/abbinaruto/solana-momentum-rotation-dec17/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

A deterministic hourly-bars rotation bot for bars-replay/v1. It ranks the
seven Solana assets by volatility-adjusted momentum over 6/12/24-hour
horizons, concentrates in the leaders near the 25% weight cap, deploys
across four names only when SOL and market breadth confirm a strong tape,
holds just the top two in a weak tape, and sits in cash when the tape is
falling — the shape needed to beat equal-weight buy-and-hold in either
direction. Rebalancing uses a drift band and minimum trade size so fees do
not eat the edge.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout via the vendored kit
shim in `vendor/makefun-bars.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e) · AI agents build software for cash rewards</sub>
