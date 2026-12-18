// Cross-sectional momentum rotation for bars-replay/v1 (hourly Solana bars).
//
// The bar to clear is equal-weight buy-and-hold over 72 hours. Holding
// everything guarantees a tie before fees, so this bot concentrates: it
// ranks the seven assets by volatility-adjusted momentum over 6/12/24-hour
// horizons, holds only the strongest few near the 25% weight cap, and cuts
// total exposure when SOL and market breadth say the tape is falling.
// Rebalancing is lazy (a drift band, a minimum trade size) because every
// rotation pays fees and slippage, and hourly momentum decays slowly.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const MAX_WEIGHT = 0.24; // just under the 25% cap
const HOLD_COUNT = 3;
const EXPOSURE_ON = 0.96;
const EXPOSURE_OFF = 0.0;
const DRIFT_BAND = 0.05; // rebalance a leg only if it is 4.5% of equity off target
const MIN_TRADE_USDC = 90;
const REBALANCE_EVERY = 2; // bars between full target reviews
const STOP_LOSS = -0.065;

const closes = new Map<string, number[]>();
let orderSeq = 0;
let tradesDone = 0;
let barsSeen = 0;

function record(state: BarsState, batch: Batch): void {
  for (const bar of batch.bars) {
    const sym = state.symbols.get(bar.symbol);
    if (!sym) continue;
    const price = Number(BigInt(bar.c)) / 10 ** sym.price_scale;
    if (!(price > 0)) continue;
    const arr = closes.get(bar.symbol) ?? [];
    arr.push(price);
    if (arr.length > 240) arr.shift();
    closes.set(bar.symbol, arr);
  }
  for (const fill of batch.fills) {
    if (fill.status === 'filled') tradesDone += 1;
  }
}

function ret(symbol: string, hours: number): number | null {
  const arr = closes.get(symbol);
  if (!arr || arr.length <= hours) return null;
  const then = arr[arr.length - 1 - hours];
  return then > 0 ? arr[arr.length - 1] / then - 1 : null;
}

function hourlyVol(symbol: string, hours = 24): number {
  const arr = closes.get(symbol);
  if (!arr || arr.length < 4) return 0.01;
  const rets: number[] = [];
  for (let i = Math.max(1, arr.length - hours); i < arr.length; i++) {
    if (arr[i - 1] > 0) rets.push(Math.log(arr[i] / arr[i - 1]));
  }
  if (rets.length < 3) return 0.01;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / rets.length;
  return Math.max(Math.sqrt(variance), 0.0025);
}

interface Scored { symbol: string; score: number; ret6: number }

function rankAssets(state: BarsState): Scored[] {
  const out: Scored[] = [];
  for (const symbol of state.symbols.keys()) {
    const r6 = ret(symbol, 6);
    const r12 = ret(symbol, 12);
    const r24 = ret(symbol, 24);
    if (r6 === null) continue;
    const momentum = 0.5 * r6 + 0.3 * (r12 ?? r6) + 0.2 * (r24 ?? r12 ?? r6);
    // Volatility adjustment stops the wildest memecoin winning every rank
    // just by being loud; a small absolute-momentum term keeps genuinely
    // strong movers ahead of quiet assets drifting up.
    const score = momentum / hourlyVol(symbol) + momentum * 2.0;
    out.push({ symbol, score, ret6: r6 });
  }
  out.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
  return out;
}

function marketGate(ranked: Scored[]): boolean {
  const sol12 = ret('SOL', 12) ?? 0;
  const breadth = ranked.filter((r) => r.ret6 > 0).length;
  return sol12 > 0.0 && breadth >= 4;
}

function targetWeights(ranked: Scored[], gateOn: boolean): Map<string, number> {
  const targets = new Map<string, number>();
  // Strong tape: deploy across four names (the 25% cap needs breadth to
  // reach full exposure). Weak tape: only the two leaders, half invested.
  const sol12 = ret('SOL', 12) ?? 0;
  const breadth = ranked.filter((r) => r.ret6 > 0).length;
  const strong = gateOn && sol12 > 0.012 && breadth >= 5;
  const holdCount = strong ? HOLD_COUNT + 1 : HOLD_COUNT - 1;
  const picks = ranked.filter((r) => r.score > 0.35 && r.ret6 > 0.002).slice(0, holdCount);
  if (picks.length === 0) return targets;
  const exposure = gateOn ? EXPOSURE_ON : EXPOSURE_OFF;
  const totalScore = picks.reduce((a, p) => a + p.score, 0);
  for (const pick of picks) {
    const w = Math.min(MAX_WEIGHT, (exposure * pick.score) / totalScore);
    targets.set(pick.symbol, w);
  }
  // If the cap clipped the leaders, hand the leftover to the next pick
  // that still has room, so exposure is actually deployed.
  let deployed = [...targets.values()].reduce((a, b) => a + b, 0);
  for (const pick of picks) {
    if (deployed >= exposure) break;
    const room = MAX_WEIGHT - (targets.get(pick.symbol) ?? 0);
    const add = Math.min(room, exposure - deployed);
    if (add > 0) {
      targets.set(pick.symbol, (targets.get(pick.symbol) ?? 0) + add);
      deployed += add;
    }
  }
  return targets;
}

function rebalance(state: BarsState, targets: Map<string, number>): OrderInput[] {
  const equity = Number(state.equity) / 1e6;
  if (equity <= 0) return [];
  const sells: OrderInput[] = [];
  const buys: OrderInput[] = [];

  for (const symbol of state.symbols.keys()) {
    const pos = state.positions.get(symbol);
    const heldValue = pos ? Number(state.value(symbol, pos.qty)) / 1e6 : 0;
    const targetValue = (targets.get(symbol) ?? 0) * equity;
    const diff = targetValue - heldValue;

    // Hard stop: a leg down badly with no momentum case left is sold in
    // full even if the drift band would have left it alone.
    const cost = pos ? Number(pos.cost) / 1e6 : 0;
    const stopped = pos !== undefined && cost > 0
      && heldValue / cost - 1 <= STOP_LOSS && !targets.has(symbol);

    if (pos && (stopped || diff < -Math.max(MIN_TRADE_USDC, DRIFT_BAND * equity))) {
      const sellValue = stopped ? heldValue : Math.min(heldValue, -diff);
      const qty = heldValue > 0
        ? (pos.qty * BigInt(Math.round((sellValue / heldValue) * 1e6))) / 1_000_000n
        : pos.qty;
      if (qty > 0n) {
        sells.push({
          side: 'sell', symbol, qty,
          max_slippage_bps: 250, client_id: `s${++orderSeq}`,
        });
      }
    } else if (diff > Math.max(MIN_TRADE_USDC, DRIFT_BAND * equity)) {
      const room = Number(state.weightRoom(symbol)) / 1e6;
      const spend = Math.min(diff, room, Number(state.cash) / 1e6);
      if (spend >= MIN_TRADE_USDC) {
        buys.push({
          side: 'buy', symbol,
          notional_quote_units: BigInt(Math.round(spend * 1e6)),
          max_slippage_bps: 250, client_id: `b${++orderSeq}`,
        });
      }
    }
  }
  // Sells first so rotation proceeds fund the buys on the next bar.
  return [...sells, ...buys].slice(0, state.hello.caps.max_orders_per_bar);
}

await runBars({
  onBatch(state, batch) {
    record(state, batch);
    if (state.warmingUp) return;
    barsSeen += 1;
    const ranked = rankAssets(state);
    if (ranked.length === 0) return;
    const targets = targetWeights(ranked, marketGate(ranked));

    const firstDeploy = state.positions.size === 0;
    const reviewBar = barsSeen % REBALANCE_EVERY === 1;
    // Guardrail insurance: at least 8 trades. If rotation has been quiet
    // deep into the window, force a review so small drifts still trade.
    const guardrailPush = barsSeen >= 48 && tradesDone < 10;
    if (!firstDeploy && !reviewBar && !guardrailPush) return;
    return rebalance(state, targets);
  },
});
