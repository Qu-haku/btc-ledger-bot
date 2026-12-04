import { createInterface } from "node:readline";

const MA_LEN = 48;
const ENTER_ABOVE = 0.005;
const ENTER_RET = 0.010;
const EXIT_BELOW = 0.005;
const EXIT_RET = 0.005;
const CONFIRM = 8;
const REENTRY_COOLDOWN = 24;
const WEIGHT_PCT = 30n;
const MAX_INVESTED = 90n; // 0.90, in hundredths
const BRAKE_DD = 5n; // 0.05, in hundredths
const BRAKE_COOLDOWN = 48;
const FALLBACK_STEP = 192;
const UNIT = 10n ** 12n;
const HISTORY_SIZE = MA_LEN + 8;

type Asset = "ETH" | "SOL" | "RAY";
type Candle = { asset: Asset; t: number; open: bigint; close: bigint };
type Order = { side: "buy" | "sell"; amount: bigint; step: number };
type Position = {
  qty: bigint;
  close: bigint;
  history: bigint[];
  nextClose: number;
  maSum: bigint;
  confirmed: number;
  lastExit: number;
  pending?: Order;
};

function emptyPosition(): Position {
  return {
    qty: 0n, close: 0n, history: [], nextClose: 0, maSum: 0n,
    confirmed: 0, lastExit: -Infinity,
  };
}

const positions: Record<Asset, Position> = {
  ETH: emptyPosition(),
  SOL: emptyPosition(),
  RAY: emptyPosition(),
};
const assets: Asset[] = ["ETH", "SOL", "RAY"];
const HOLD = '{"action":"hold"}';
let btc = UNIT;
let peak = UNIT;
let step = -1;
let previousTime = -Infinity;
let brakeUntil = -1;
let filledTrades = 0;

function afterFee(amount: bigint): bigint {
  return amount * 9970n / 10000n;
}

function updateTrend(position: Position): boolean {
  const { history, nextClose } = position;
  const lookback = history[(nextClose + HISTORY_SIZE - MA_LEN) % HISTORY_SIZE];
  position.maSum += position.close - (lookback ?? 0n);
  history[nextClose] = position.close;
  position.nextClose = (nextClose + 1) % HISTORY_SIZE;
  if (lookback === undefined) {
    position.confirmed = 0;
    return false;
  }
  const close = Number(position.close);
  const above = close / (Number(position.maSum) / MA_LEN) - 1;
  const ret = close / Number(lookback) - 1;
  position.confirmed = above > ENTER_ABOVE && ret > ENTER_RET ? position.confirmed + 1 : 0;
  return above < -EXIT_BELOW || ret < -EXIT_RET;
}

function decide(candle: Candle): string {
  if (candle.t > previousTime) {
    previousTime = candle.t;
    step++;
    for (const asset of assets) {
      const position = positions[asset];
      // A missing candle in the fill step cancels the order.
      if (position.pending && position.pending.step < step - 1) {
        delete position.pending;
      }
    }
  }

  const position = positions[candle.asset];
  const waiting = position.pending;
  if (waiting && waiting.step < step) {
    const open = candle.open;
    if (open > 0n) {
      if (waiting.side === "buy") {
        btc -= waiting.amount;
        position.qty += afterFee(waiting.amount) * UNIT / open;
      } else {
        position.qty -= waiting.amount;
        btc += afterFee(waiting.amount * open / UNIT);
      }
      filledTrades++;
    }
    delete position.pending;
  }

  position.close = candle.close;
  const trendBroken = updateTrend(position);
  let invested = 0n;
  let reserved = 0n;
  let hasPosition = false;
  let hasPending = false;
  for (const asset of assets) {
    const holding = positions[asset];
    invested += holding.qty * holding.close / UNIT;
    if (holding.qty > 0n) hasPosition = true;
    if (holding.pending) hasPending = true;
    if (holding.pending?.side === "buy") reserved += holding.pending.amount;
  }
  const equity = btc + invested;
  if (equity > peak) peak = equity;
  if (step >= brakeUntil && hasPosition && equity * 100n < peak * (100n - BRAKE_DD)) {
    brakeUntil = step + BRAKE_COOLDOWN;
  }
  if (position.pending || equity === 0n) return HOLD;

  const braking = step < brakeUntil;
  if (position.qty > 0n) {
    if (!braking && !trendBroken) return HOLD;
    const requestedQty = equity * UNIT / position.close;
    const amount = requestedQty < position.qty ? requestedQty : position.qty;
    position.pending = { side: "sell", amount, step };
    position.lastExit = step;
    return '{"action":"sell","pct":100}';
  }
  if (braking || 100n * invested >= MAX_INVESTED * equity) return HOLD;

  // Retry the fallback on later candles if its first buy never fills.
  const fallback = step >= FALLBACK_STEP && filledTrades === 0 && !hasPosition
    && !hasPending && position.history.length > MA_LEN;
  if (!fallback && (position.confirmed < CONFIRM || step - position.lastExit < REENTRY_COOLDOWN)) {
    return HOLD;
  }
  const desired = fallback ? 20n : WEIGHT_PCT;
  const affordable = 100n * (btc - reserved) / equity;
  const pct = desired < affordable ? desired : affordable;
  if (pct < 20n) return HOLD;
  position.pending = { side: "buy", amount: equity * pct / 100n, step };
  return `{"action":"buy","pct":${pct}}`;
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  let answer = HOLD;
  try {
    const { asset, t, open, high, low, close, volume } = JSON.parse(line);
    if (assets.includes(asset) && Number.isFinite(t) && typeof open === "string"
      && typeof high === "string" && typeof low === "string"
      && typeof close === "string" && typeof volume === "string") {
      answer = decide({ asset, t, open: BigInt(open), close: BigInt(close) });
    }
  } catch {
    // Keep the protocol in lockstep even when a line cannot be processed.
  }
  process.stdout.write(answer + "\n");
});
