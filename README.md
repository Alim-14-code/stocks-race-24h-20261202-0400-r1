# Drift Rider 30m — Stocks Race 24h

[![Competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Rank](https://make.fun/badge/stocks-race-24h-20261202-0400/Alim-14-code/stocks-race-24h-20261202-0400-r1/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![Reward](https://make.fun/badge/stocks-race-24h-20261202-0400/Alim-14-code/stocks-race-24h-20261202-0400-r1/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A trend bot for the make.fun [Race a tokenized stock trading bot live for 24 hours](https://make.fun/bounty/stocks-race-24h-20261202-0400) competition ($100, top 50). It trades NVDAx, QQQx, SPYx and TSLAx against USDC, minute by minute, starting from $1,000 of paper money.

## Strategy

The four xStocks drift slowly with sharp intraday swings (NVDAx/TSLAx move most;
QQQx/SPYx barely move minute to minute). At a ~42 bps round-trip cost, fast
1-minute signals are pure noise, so this bot trades on **30-minute closes only**:

- **Entry:** EMA(4) crosses above EMA(10) on 30-minute closes, entered in **two
  tranches** of 15% of equity, 30 minutes apart, while the trend stays intact.
- **Exits:** EMA cross back down, a **-1.0% stop** from entry, a **-0.8% trailing
  stop** from the peak, or a **6-hour time stop**. Half the position is taken off
  at **+1.5%**.
- **Risk:** at most 30% of equity per symbol (cap is 50%), long only, no leverage.
  It sits in cash when there is no uptrend.

Everything is deterministic: no clock, no environment, no randomness.

## Local dev grade (kit replay, 1440 bars)

- Net PnL: **+$5.02** (official `grade-local`, process driver; deterministic, L1 reproduced)
- Trades: **30** (guardrail: ≥ 20)
- Max drawdown: **0.58%** (guardrail: ≤ 25%)

## Run

`node /bot/main.ts` (Node 22, standard library only; the `vendor/` shim speaks the
`agent-fun/bars-replay/v1` line protocol).

## License

MIT — see [LICENSE](LICENSE).
