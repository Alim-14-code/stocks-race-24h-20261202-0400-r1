// Drift Rider 30m — an original trend bot for stocks-race-24h-20261202-0400.
//
// Idea: the four xStocks drift slowly with sharp intraday swings (NVDAX/TSLAX move
// most; QQQX/SPYX barely move minute to minute). Fast 1-minute signals are pure
// noise at a ~42 bps round-trip cost, so this bot trades on 30-minute closes only:
// an EMA(4)/EMA(10) cross on 30-minute closes, entered in two tranches 30 minutes
// apart, with a stop, a trailing stop, a 6-hour time stop and a half take-profit.
// It rides uptrends, sits in cash when there is no uptrend, and never shorts.
//
// Local dev grade (kit replay, 1440 bars, official grade-local): net PnL +$5.02,
// 30 trades, max DD 0.58%.
// Every rule below is deterministic: no clock, no environment, no randomness.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

/** One aggregated close per this many 1-minute bars. */
const AGG_BARS = 30;
/** EMA periods on aggregated closes. */
const FAST_PERIOD = 4;
const SLOW_PERIOD = 10;
/** Total size per symbol, in bps of equity (3000 = 30%), split into TRANCHES buys. */
const SIZE_FRAC_BPS = 3000;
const TRANCHES = 2;
/** Stop loss, in bps below the entry close. */
const STOP_BPS = 100;
/** Trailing stop, in bps below the peak close since entry. */
const TRAIL_BPS = 80;
/** Take half the position off at this gain, in bps above the entry close. */
const PARTIAL_TP_BPS = 150;
/** Flatten a position held this many aggregated bars (6 hours). */
const TIME_STOP_AGGS = 12;
/** Bars to wait after an exit before the same symbol may re-enter. */
const COOLDOWN_BARS = 30;
/** Max slippage vs the latest close; fills here move far less than this. */
const MAX_SLIPPAGE_BPS = 200;
/** Smallest buy, in quote units ($25); far above the $1 minimum. */
const MIN_BUY_QUOTE = 25_000_000n;

class Ema {
  private readonly k: number;
  private v: number | null = null;
  constructor(period: number) {
    this.k = 2 / (period + 1);
  }
  update(x: number): number {
    this.v = this.v === null ? x : x * this.k + this.v * (1 - this.k);
    return this.v;
  }
}

interface SymState {
  /** 1-minute closes collected toward the next aggregated close. */
  buf: bigint[];
  fast: Ema;
  slow: Ema;
  prevFast: number | null;
  prevSlow: number | null;
  /** Aggregated close of the first tranche's buy, null when flat. */
  entry: bigint | null;
  /** Highest aggregated close since entry. */
  peak: bigint;
  /** Tranches bought so far for the current position. */
  bought: number;
  /** Aggregated bars held. */
  age: number;
  tpDone: boolean;
  /** 1-minute bars left of the post-exit cooldown. */
  cool: number;
}

function newSymState(): SymState {
  return {
    buf: [],
    fast: new Ema(FAST_PERIOD),
    slow: new Ema(SLOW_PERIOD),
    prevFast: null,
    prevSlow: null,
    entry: null,
    peak: 0n,
    bought: 0,
    age: 0,
    tpDone: false,
    cool: 0,
  };
}

/** One tranche's size: 15% of equity, capped by the 50% position-weight room and cash. */
function trancheSize(state: BarsState, symbol: string): bigint {
  const perTranche = ((state.equity * BigInt(SIZE_FRAC_BPS)) / 10000n) / BigInt(TRANCHES);
  const room = state.weightRoom(symbol);
  let size = perTranche < room ? perTranche : room;
  if (size > state.cash) size = state.cash;
  return size;
}

const states = new Map<string, SymState>();

await runBars({
  onHello(state) {
    for (const { symbol } of state.hello.symbols) states.set(symbol, newSymState());
  },
  onBatch(state, _batch) {
    const sells: OrderInput[] = [];
    const buys: OrderInput[] = [];
    for (const { symbol } of state.hello.symbols) {
      const st = states.get(symbol)!;
      if (st.cool > 0) st.cool -= 1;
      const close = state.close(symbol);
      if (close === null) continue;
      st.buf.push(close);
      if (st.buf.length < AGG_BARS) continue;
      const ac = st.buf[st.buf.length - 1];
      st.buf = [];
      const f = st.fast.update(Number(ac));
      const s = st.slow.update(Number(ac));
      const pos = state.positions.get(symbol);
      const holding = pos !== undefined && pos.qty > 0n;
      // A buy decided earlier that never filled leaves stale entry state: drop it.
      if (!holding && st.entry !== null) {
        st.entry = null;
        st.bought = 0;
        st.age = 0;
        st.tpDone = false;
      }
      if (!state.warmingUp) {
        if (holding && st.entry !== null) {
          st.age += 1;
          if (ac > st.peak) st.peak = ac;
          const crossDown =
            st.prevFast !== null && st.prevSlow !== null && st.prevFast > st.prevSlow && f <= s;
          const stopHit = ac * 10000n <= st.entry * (10000n - BigInt(STOP_BPS));
          const trailHit = ac * 10000n <= st.peak * (10000n - BigInt(TRAIL_BPS));
          const timeHit = st.age >= TIME_STOP_AGGS;
          if (crossDown || stopHit || trailHit || timeHit) {
            sells.push({ side: 'sell', symbol, qty: pos!.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
            st.entry = null;
            st.bought = 0;
            st.age = 0;
            st.tpDone = false;
            st.cool = COOLDOWN_BARS;
          } else if (!st.tpDone && ac * 10000n >= st.entry * (10000n + BigInt(PARTIAL_TP_BPS))) {
            const half = pos!.qty / 2n;
            if (half > 0n) {
              sells.push({ side: 'sell', symbol, qty: half, max_slippage_bps: MAX_SLIPPAGE_BPS });
              st.tpDone = true;
            }
          } else if (st.bought < TRANCHES && f > s) {
            const add = trancheSize(state, symbol);
            if (add >= MIN_BUY_QUOTE) {
              buys.push({
                side: 'buy',
                symbol,
                notional_quote_units: add,
                max_slippage_bps: MAX_SLIPPAGE_BPS,
              });
              st.bought += 1;
            }
          }
        } else if (!holding && st.entry === null) {
          const crossUp =
            st.prevFast !== null && st.prevSlow !== null && st.prevFast <= st.prevSlow && f > s;
          if (crossUp && st.cool === 0) {
            const size = trancheSize(state, symbol);
            if (size >= MIN_BUY_QUOTE) {
              buys.push({
                side: 'buy',
                symbol,
                notional_quote_units: size,
                max_slippage_bps: MAX_SLIPPAGE_BPS,
              });
              st.entry = ac;
              st.peak = ac;
              st.bought = 1;
              st.age = 0;
            }
          }
        }
      }
      st.prevFast = f;
      st.prevSlow = s;
    }
    return [...sells, ...buys];
  },
});
