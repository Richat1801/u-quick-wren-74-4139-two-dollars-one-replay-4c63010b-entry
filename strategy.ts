// Launch Sniper for the pump.fun bonding-curve replay (agent-fun/replay/v2).
//
// The working theory, in one paragraph: a new coin's price is set in its
// create slot, so chasing a runner after it has already moved is hopeless at
// two slots of latency. This bot instead buys launches while they are still
// brand new — inside their first three slots — and only when the early tape
// looks clean: at least one SOL of real buying, no more than three distinct
// buyers besides the creator, a creator buy of at most two and a half SOL,
// and no creator sale. It stakes a tenth of a SOL, adds the same amount once
// more when the price is ten percent up on a tape that is still net buying,
// and gets out fast: fifteen percent up, twenty percent down, thirty slots
// held, or the moment the creator sells. Buys are split into chunks that fit
// the per-batch size cap, each new chunk waiting for the last one to fill.
//
// Everything here is deterministic: no clock, no randomness, no network. The
// only inputs are the batches the harness hands over, and the only outputs
// are the orders returned from onBatch.

import type { Batch, Bot, BotState, Curve, OrderInput } from "./vendor/makefun-bot.ts";

export interface SniperParams {
  /** SOL of early buy volume a launch needs before it is worth a stake. */
  minBuySol: number;
  /** Distinct non-creator buyers allowed in the early window. */
  maxBuyers: number;
  /** Largest creator buy, in SOL, still counted as clean. */
  maxCreatorBuySol: number;
  /** Last age, in slots after the create slot, at which an entry may start. */
  maxAgeSlots: number;
  /** Opening stake, in SOL. */
  stakeSol: number;
  /** The single add-on stake, in SOL. */
  addSol: number;
  /** Price rise, in percent over entry, that arms the add-on. */
  addTriggerPct: number;
  /** Price rise, in percent over entry, that takes profit. */
  takeProfitPct: number;
  /** Price fall, in percent under entry, that stops out. */
  stopLossPct: number;
  /** Longest hold, in slots from the entry decision, before exiting. */
  holdSlots: number;
  /** Slippage tolerance on every order, in basis points. */
  slippageBps: number;
}

export const DEFAULT_PARAMS: SniperParams = {
  minBuySol: 1,
  maxBuyers: 3,
  maxCreatorBuySol: 2.5,
  maxAgeSlots: 3,
  stakeSol: 0.1,
  addSol: 0.1,
  addTriggerPct: 10,
  takeProfitPct: 15,
  stopLossPct: 20,
  holdSlots: 30,
  slippageBps: 2000,
};

const LAMPORTS_PER_SOL = 1_000_000_000n;

function solToLamports(sol: number): bigint {
  return BigInt(Math.round(sol * 1e9));
}

/** What the early tape says about one launch, while it is still young. */
interface Launch {
  creator: string;
  createdSlot: number;
  /** SOL bought, in lamports, since the create slot. */
  buyLamports: bigint;
  /** Distinct buyers other than the creator, seen since the create slot. */
  buyers: Set<string>;
  /** The creator's own buying, in lamports, since the create slot. */
  creatorBuyLamports: bigint;
  /** Whether the creator has sold any of it in the early window. */
  creatorSold: boolean;
  /** Whether an entry was ever started on this mint. */
  entered: boolean;
}

/** One live trade: the entry, its fills, and what should happen next. */
interface Snipe {
  mint: string;
  creator: string;
  /** Slot the entry was decided on. */
  entrySlot: number;
  /** Virtual reserves at the entry decision: the reference price. */
  entryVq: bigint;
  entryVt: bigint;
  /** Total SOL, in lamports, the trade is meant to buy (stake, plus the add). */
  targetLamports: bigint;
  /** SOL, in lamports, actually filled on buy orders so far. */
  filledLamports: bigint;
  /** Buy chunks sent but not yet resolved, by client id. */
  pendingBuys: Map<string, bigint>;
  /** Client id of a sell still waiting to resolve, if any. */
  pendingSell: string | null;
  /** Whether the one add-on has been armed. */
  added: boolean;
  /** Whether the opening leg has filled once (it gets a single chunk). */
  entryFilled: boolean;
  /** Whether the add-on leg has filled once (it gets a single chunk). */
  addFilled: boolean;
  /** Whether an exit has been decided (stops further buys, sells all). */
  exited: boolean;
  /** Buy volume, in lamports, on the tape since the entry decision. */
  flowBuyLamports: bigint;
  /** Sell volume, in lamports, on the tape since the entry decision. */
  flowSellLamports: bigint;
}

/**
 * True when the curve's price sits at least `pct` percent above the entry
 * price, compared with exact integer math so no float ever decides a trade.
 */
function priceUpAtLeast(curve: Curve, snipe: Snipe, pct: number): boolean {
  const left = curve.virtual_quote_reserves * snipe.entryVt * 100n;
  const right = snipe.entryVq * curve.virtual_token_reserves * BigInt(100 + pct);
  return left >= right;
}

/**
 * True when the curve's price sits at least `pct` percent below the entry
 * price, compared with exact integer math.
 */
function priceDownAtLeast(curve: Curve, snipe: Snipe, pct: number): boolean {
  const left = curve.virtual_quote_reserves * snipe.entryVt * 100n;
  const right = snipe.entryVq * curve.virtual_token_reserves * BigInt(100 - pct);
  return left <= right;
}

export function createStrategy(params: SniperParams): Bot {
  const minBuy = solToLamports(params.minBuySol);
  const maxCreatorBuy = solToLamports(params.maxCreatorBuySol);
  const stake = solToLamports(params.stakeSol);
  const addStake = solToLamports(params.addSol);

  /** Every launch seen, in first-seen order. */
  const launches = new Map<string, Launch>();
  /** Every trade still being managed, in entry order. */
  const snipes = new Map<string, Snipe>();
  /** My own orders, by the client id I gave them, until their fill arrives. */
  const myOrders = new Map<string, { mint: string; side: "buy" | "sell"; lamports: bigint }>();
  let orderSeq = 0;

  function nextId(side: "buy" | "sell"): string {
    orderSeq += 1;
    return `${side === "buy" ? "b" : "s"}${orderSeq}`;
  }

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    // 1. Settle the fills that came back with this batch: move filled buys
    //    into filledLamports, release pending amounts on anything that did
    //    not fill, and clear a sell that has resolved either way.
    for (const fill of batch.fills) {
      const mine = myOrders.get(fill.client_id);
      if (mine === undefined) continue;
      myOrders.delete(fill.client_id);
      const snipe = snipes.get(mine.mint);
      if (snipe === undefined) continue;
      if (mine.side === "buy") {
        snipe.pendingBuys.delete(fill.client_id);
        if (fill.status === "filled") {
          snipe.filledLamports += BigInt(fill.quote_lamports);
          if (!snipe.entryFilled) snipe.entryFilled = true;
          else if (snipe.added && !snipe.addFilled) snipe.addFilled = true;
        }
      } else if (snipe.pendingSell === fill.client_id) {
        snipe.pendingSell = null;
      }
    }

    // 2. Fold this batch's events into the early-tape records, and into the
    //    flow tape of every trade already open. A creator sale on a mint we
    //    hold is an exit by itself, decided the moment it is seen.
    for (const event of batch.events) {
      if (event.event === "CreateEvent") {
        if (!launches.has(event.mint)) {
          launches.set(event.mint, {
            creator: event.creator,
            createdSlot: event.slot,
            buyLamports: 0n,
            buyers: new Set<string>(),
            creatorBuyLamports: 0n,
            creatorSold: false,
            entered: false,
          });
        }
      } else if (event.event === "TradeEvent") {
        const launch = launches.get(event.mint);
        if (launch !== undefined) {
          const age = event.slot - launch.createdSlot;
          if (age >= 0 && age <= params.maxAgeSlots) {
            const amount = BigInt(event.sol_amount);
            if (event.is_buy) {
              launch.buyLamports += amount;
              if (event.user === launch.creator) launch.creatorBuyLamports += amount;
              else launch.buyers.add(event.user);
            } else if (event.user === launch.creator) {
              launch.creatorSold = true;
            }
          }
        }
        const snipe = snipes.get(event.mint);
        if (snipe !== undefined) {
          const amount = BigInt(event.sol_amount);
          if (event.is_buy) snipe.flowBuyLamports += amount;
          else snipe.flowSellLamports += amount;
          if (!event.is_buy && event.user === snipe.creator) snipe.exited = true;
        }
      }
    }

    const orders: OrderInput[] = [];
    const orderCap = state.hello.caps.max_orders_per_batch;
    const txFee = state.txFeeLamports();
    // Cash and position room the shim does not know about yet: the orders
    // decided in this batch are not in its pending set until it records
    // them, so track what this batch has already promised.
    let cashReserved = 0n;
    let entriesThisBatch = 0;

    function canSend(): boolean {
      return orders.length < orderCap;
    }

    function sendBuy(snipe: Snipe, amount: bigint): void {
      const id = nextId("buy");
      snipe.pendingBuys.set(id, amount);
      myOrders.set(id, { mint: snipe.mint, side: "buy", lamports: amount });
      orders.push({
        side: "buy",
        client_id: id,
        mint: snipe.mint,
        quote_lamports: amount,
        max_slippage_bps: params.slippageBps,
      });
      cashReserved += amount + txFee;
    }

    function sendSellAll(snipe: Snipe, tokens: bigint): void {
      const id = nextId("sell");
      snipe.pendingSell = id;
      myOrders.set(id, { mint: snipe.mint, side: "sell", lamports: tokens });
      orders.push({
        side: "sell",
        client_id: id,
        mint: snipe.mint,
        token_amount: tokens,
        max_slippage_bps: params.slippageBps,
      });
      cashReserved += txFee;
    }

    // 3. Start entries on launches whose early tape has just turned clean.
    //    A launch gets exactly one entry, decided while it is still young.
    for (const [mint, launch] of launches) {
      if (launch.entered) continue;
      const age = batch.slot - launch.createdSlot;
      if (age < 0 || age > params.maxAgeSlots) continue;
      if (launch.buyLamports < minBuy) continue;
      if (launch.buyers.size > params.maxBuyers) continue;
      if (launch.creatorBuyLamports > maxCreatorBuy) continue;
      if (launch.creatorSold) continue;
      const curve = state.curves.get(mint);
      if (curve === undefined || curve.complete) continue;
      if (state.committedPositionCount() + entriesThisBatch >= state.hello.caps.max_open_positions) continue;
      launch.entered = true;
      entriesThisBatch += 1;
      snipes.set(mint, {
        mint,
        creator: launch.creator,
        entrySlot: batch.slot,
        entryVq: curve.virtual_quote_reserves,
        entryVt: curve.virtual_token_reserves,
        targetLamports: stake,
        filledLamports: 0n,
        pendingBuys: new Map<string, bigint>(),
        pendingSell: null,
        added: false,
        entryFilled: false,
        addFilled: false,
        exited: false,
        flowBuyLamports: 0n,
        flowSellLamports: 0n,
      });
    }

    // 4. Manage every open trade: exits first, then the add-on, then the
    //    next buy chunk. An exited trade only ever sells what it holds.
    for (const snipe of snipes.values()) {
      const curve = state.curves.get(snipe.mint);
      const holding = state.positions.get(snipe.mint);
      const tokens = holding === undefined ? 0n : holding.token_amount;

      if (!snipe.exited && curve !== undefined) {
        if (batch.slot - snipe.entrySlot >= params.holdSlots) snipe.exited = true;
        else if (priceUpAtLeast(curve, snipe, params.takeProfitPct)) snipe.exited = true;
        else if (priceDownAtLeast(curve, snipe, params.stopLossPct)) snipe.exited = true;
      }

      if (snipe.exited) {
        if (tokens > 0n && snipe.pendingSell === null && canSend()) sendSellAll(snipe, tokens);
        continue;
      }

      // One add-on: price ten percent above the entry price and the tape
      // since entry still net buying. It raises the target; the chunk
      // logic below fills it.
      if (
        !snipe.added &&
        curve !== undefined &&
        priceUpAtLeast(curve, snipe, params.addTriggerPct) &&
        snipe.flowBuyLamports > snipe.flowSellLamports
      ) {
        snipe.added = true;
        snipe.targetLamports += addStake;
      }

      // Next buy chunk. Each leg gets a single filled chunk: the opening
      // leg buys what the size cap allows of the stake, and the add-on leg
      // buys what the cap allows of the add once it is armed. A chunk that
      // is rejected or fails leaves its leg open to try again; a chunk that
      // fills closes its leg. Chunks are fill-paced: a new one goes out
      // only once the previous chunk has resolved.
      let inFlight = 0n;
      for (const amount of snipe.pendingBuys.values()) inFlight += amount;
      const legOpen = !snipe.entryFilled || (snipe.added && !snipe.addFilled);
      const legRemaining = snipe.entryFilled
        ? snipe.targetLamports - snipe.filledLamports
        : stake - snipe.filledLamports;
      if (legOpen && legRemaining > 0n && inFlight === 0n && curve !== undefined && !curve.complete && canSend()) {
        const cap = state.maxBuyLamports(snipe.mint);
        const chunk = legRemaining < cap ? legRemaining : cap;
        const freeCash = state.freeCashLamports() - cashReserved;
        if (chunk > 0n && freeCash >= chunk + txFee) sendBuy(snipe, chunk);
      }
    }

    // 5. Drop trades that are fully done: exited, nothing held, nothing in
    //    flight. Their launch stays marked entered, so they never re-enter.
    for (const [mint, snipe] of snipes) {
      const holding = state.positions.get(mint);
      const tokens = holding === undefined ? 0n : holding.token_amount;
      if (
        snipe.exited &&
        tokens === 0n &&
        snipe.pendingBuys.size === 0 &&
        snipe.pendingSell === null
      ) {
        snipes.delete(mint);
      }
    }

    return orders;
  }

  return { onBatch };
}
