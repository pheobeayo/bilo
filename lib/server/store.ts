import "server-only";
import type { Order, Schedule } from "../types";

// Order storage. Uses Upstash Redis (REST) when configured, otherwise an in-process map.
// The in-memory store is fine for `next dev` and a single-instance demo; use Upstash on Vercel.

const ORDER_TTL_SECONDS = 60 * 60 * 24 * 30;

interface Store {
  getOrder(id: string): Promise<Order | null>;
  putOrder(order: Order): Promise<void>;
  /** Atomically bind a transaction signature to an order. Returns false if the signature was already used. */
  claimSignature(sig: string, orderId: string): Promise<boolean>;
  /** Short-lived lock so two verify requests can't deliver the same order twice. */
  lock(key: string, seconds: number): Promise<boolean>;
  unlock(key: string): Promise<void>;
  getSchedule(id: string): Promise<Schedule | null>;
  putSchedule(s: Schedule): Promise<void>;
  /** Schedule ids for one wallet, or all schedules when wallet is omitted. */
  scheduleIds(wallet?: string): Promise<string[]>;
}

type Mem = {
  orders: Map<string, Order>;
  sigs: Map<string, string>;
  locks: Map<string, number>;
  schedules: Map<string, Schedule>;
};
const g = globalThis as unknown as { __biloMem?: Mem };
const mem: Mem = (g.__biloMem ??= { orders: new Map(), sigs: new Map(), locks: new Map(), schedules: new Map() });

const memoryStore: Store = {
  async getOrder(id) {
    return mem.orders.get(id) ?? null;
  },
  async putOrder(o) {
    mem.orders.set(o.id, o);
  },
  async claimSignature(sig, orderId) {
    const owner = mem.sigs.get(sig);
    if (owner && owner !== orderId) return false;
    mem.sigs.set(sig, orderId);
    return true;
  },
  async lock(key, seconds) {
    const now = Date.now();
    const until = mem.locks.get(key);
    if (until && until > now) return false;
    mem.locks.set(key, now + seconds * 1000);
    return true;
  },
  async unlock(key) {
    mem.locks.delete(key);
  },
  async getSchedule(id) {
    return mem.schedules.get(id) ?? null;
  },
  async putSchedule(sc) {
    mem.schedules.set(sc.id, sc);
  },
  async scheduleIds(wallet) {
    const all = [...mem.schedules.values()];
    return (wallet ? all.filter((x) => x.wallet.toLowerCase() === wallet.toLowerCase()) : all).map((x) => x.id);
  },
};

function upstashStore(url: string, token: string): Store {
  async function cmd<T = unknown>(...args: (string | number)[]): Promise<T> {
    const res = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Upstash ${res.status}`);
    const body = (await res.json()) as { result: T; error?: string };
    if (body.error) throw new Error(body.error);
    return body.result;
  }
  return {
    async getOrder(id) {
      const v = await cmd<string | null>("GET", `bilo:order:${id}`);
      return v ? (JSON.parse(v) as Order) : null;
    },
    async putOrder(o) {
      await cmd("SET", `bilo:order:${o.id}`, JSON.stringify(o), "EX", ORDER_TTL_SECONDS);
    },
    async claimSignature(sig, orderId) {
      const set = await cmd<string | null>("SET", `bilo:sig:${sig}`, orderId, "NX", "EX", ORDER_TTL_SECONDS);
      if (set === "OK") return true;
      const owner = await cmd<string | null>("GET", `bilo:sig:${sig}`);
      return owner === orderId;
    },
    async lock(key, seconds) {
      return (await cmd<string | null>("SET", `bilo:lock:${key}`, "1", "NX", "EX", seconds)) === "OK";
    },
    async unlock(key) {
      await cmd("DEL", `bilo:lock:${key}`);
    },
    async getSchedule(id) {
      const v = await cmd<string | null>("GET", `bilo:schedule:${id}`);
      return v ? (JSON.parse(v) as Schedule) : null;
    },
    async putSchedule(sc) {
      await cmd("SET", `bilo:schedule:${sc.id}`, JSON.stringify(sc));
      await cmd("SADD", "bilo:schedules", sc.id);
      await cmd("SADD", `bilo:wallet:${sc.wallet.toLowerCase()}:schedules`, sc.id);
    },
    async scheduleIds(wallet) {
      return cmd<string[]>("SMEMBERS", wallet ? `bilo:wallet:${wallet.toLowerCase()}:schedules` : "bilo:schedules");
    },
  };
}

// Upstash's own names, or the names Vercel's Upstash/KV integration adds.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

export const persistentStore = Boolean(REDIS_URL && REDIS_TOKEN);
export const store: Store = REDIS_URL && REDIS_TOKEN ? upstashStore(REDIS_URL, REDIS_TOKEN) : memoryStore;
