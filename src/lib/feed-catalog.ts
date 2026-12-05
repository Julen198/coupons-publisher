// The panel's «Chollos» pages: which catalogue products we follow (a short list of each store's lines people search for),
// and the figures shown for each (recommended price, today's, the lowest of the 30 days before, the price history).
// Pure: the pages and feed-sync.ts read the database.
import { lowestBefore, LOOKBACK_DAYS, type Deal, type PriceChange } from "./feed-deals.ts";

export const SAMSUNG = "21707";
export const PCCOMPONENTES = "20982";
export const HONOR = "28527";

interface LineRule {
  line: string;
  re: RegExp; // on the product name
  // least % under the store's recommended price for a deal without our own 30-day history to reach the review queue
  minRrpPct: number;
}

// ponytail: the followed lines of each store, by name, in the review queue's order (the most searched first: Google
// Trends ES, Sept–Dec 2026). A table in the panel when someone needs to change them without a deploy.
// A Samsung TV's RRP is its launch price, and in Dec 2026 every one sat 30-50% under it; Honor's flagships too (Magic V5
// at «−50%»): there only an exceptional gap counts until our own history judges them.
export const CATALOG: Readonly<Record<string, readonly LineRule[]>> = {
  [SAMSUNG]: [
    { line: "Galaxy S26", re: /^Samsung Galaxy S26\b/i, minRrpPct: 15 },
    { line: "Galaxy A57", re: /^Samsung Galaxy A57\b/i, minRrpPct: 15 },
    { line: "Galaxy Watch", re: /^Samsung Galaxy Watch/i, minRrpPct: 15 },
    { line: "Galaxy Tab", re: /^Samsung Galaxy Tab\b/i, minRrpPct: 15 },
    { line: "TV", re: /^TV \d/i, minRrpPct: 55 },
  ],
  [PCCOMPONENTES]: [
    { line: "iPhone", re: /^Apple iPhone 1[67]\b/i, minRrpPct: 15 },
    { line: "Consolas", re: /^(Nintendo Switch 2 7[.,]9|Xbox Series [XS] \d)/i, minRrpPct: 15 },
    { line: "AirPods", re: /^Apple AirPods\b/i, minRrpPct: 15 },
    { line: "MacBook", re: /^Apple MacBook (Air|Pro)\b/i, minRrpPct: 15 },
    { line: "Tarjetas gráficas", re: /GeForce RTX 50[6-9]0\b.*GDDR7/i, minRrpPct: 15 },
    { line: "Portátiles gaming", re: /^Portátil .*RTX 50[6-9]0\b/i, minRrpPct: 15 },
    { line: "Robots aspiradores", re: /Robot Aspirador/i, minRrpPct: 15 },
  ],
  [HONOR]: [
    { line: "HONOR móviles", re: /^(Venta flash del |Pack de )?HONOR (Magic ?V?\d|\d{3})\b/i, minRrpPct: 40 },
    { line: "HONOR tablets", re: /^(Pack de productividad: )?HONOR (Magic)?Pad/i, minRrpPct: 15 },
    { line: "HONOR Watch", re: /^HONOR Watch\b/i, minRrpPct: 15 },
  ],
};

// cases, straps, keyboards, frames: «Funda … para Galaxy S26», «Galaxy Watch8 … Band», «Galaxy Tab S11 … Keyboard»
const ACCESSORY = /\b(band|correa|funda|carcasa|cover|case|protector|keyboard|teclado|cargador|charger|cable|adaptador|pen|marco|soporte|para|for|compatible|reacondicionado)\b/i;

function ruleOf(name: string, merchantId: string): LineRule | null {
  if (ACCESSORY.test(name)) return null;
  return CATALOG[merchantId]?.find((r) => r.re.test(name.trim())) ?? null;
}

export const productLine = (name: string, merchantId: string): string | null => ruleOf(name, merchantId)?.line ?? null;

// Whether a deal of this product may be made: ours (30 days of history) always; one on the RRP only past its line's bar
export function passesLineBar(name: string, merchantId: string, deal: Deal): boolean {
  const rule = ruleOf(name, merchantId);
  if (!rule) return false;
  return deal.publish === "auto" || deal.percent >= rule.minRrpPct;
}

// The review queue's order, lower first; products outside the followed lines last
export function lineRank(name: string, merchantId: string): number {
  const rules = CATALOG[merchantId] ?? [];
  const rule = ruleOf(name, merchantId);
  return rule ? rules.indexOf(rule) : rules.length;
}

const DAY_MS = 86_400_000;
const addDays = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export interface DayPrice { day: string; price: number }

// One point per day from `days` ago (or the first price we saw, if later) to today
export function priceSeries(changes: readonly PriceChange[], today: string, days: number): DayPrice[] {
  const sorted = [...changes].filter((c) => c.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  if (!sorted.length) return [];
  const from = [addDays(today, -days), sorted[0].day].sort().at(-1)!;
  const out: DayPrice[] = [];
  for (let day = from; day <= today; day = addDays(day, 1)) {
    out.push({ day, price: sorted.filter((c) => c.day <= day).at(-1)!.price });
  }
  return out;
}

export interface CatalogFacts {
  since: string | null; // the day today's price started
  min30: number | null; // the lowest of the 30 days before `since` that we saw
  tracked: boolean; // we watched those 30 days whole: only then is min30 an «antes» the site may show
  dropPct: number; // today's price under min30, in % (0 when not under)
  pvpPct: number; // today's price under the store's recommended price, in %
}

const pctUnder = (price: number, ref: number | null) => (ref && ref > price ? Math.round((1 - price / ref) * 100) : 0);

export function catalogFacts(changes: readonly PriceChange[], price: number, old: number | null, today: string, firstSeen: string): CatalogFacts {
  const since = [...changes].filter((c) => c.day <= today).map((c) => c.day).sort().at(-1) ?? null;
  const min30 = since ? lowestBefore(changes, since) : null;
  const tracked = since !== null && firstSeen <= addDays(since, -LOOKBACK_DAYS);
  return { since, min30, tracked, dropPct: pctUnder(price, min30), pvpPct: pctUnder(price, old) };
}

// Today's price started today and is lower than the one before
export const droppedToday = (changes: readonly PriceChange[], today: string): boolean => {
  const sorted = [...changes].filter((c) => c.day <= today).sort((a, b) => a.day.localeCompare(b.day));
  const [prev, last] = sorted.slice(-2);
  return Boolean(prev && last?.day === today && last.price < prev.price);
};

// What an editor's «Publicar» makes: a drop on our own history first, else under the store's recommended price; at the
// normal price there's no deal to publish (saying «antes» there would be false).
export function manualDeal(facts: CatalogFacts, price: number, old: number | null): Deal | null {
  if (facts.tracked && facts.min30 && facts.dropPct > 0) return { publish: "auto", was: facts.min30, percent: facts.dropPct };
  if (old && facts.pvpPct > 0) return { publish: "review", was: old, percent: facts.pvpPct };
  return null;
}

export type CatalogState = "published" | "pending" | "discarded" | "retired" | "normal" | "gone";

export const STATE_LABEL: Record<CatalogState, string> = {
  published: "Chollo publicado",
  pending: "Pendiente de revisar",
  discarded: "Descartado",
  retired: "Retirado",
  normal: "Precio normal",
  gone: "Fuera del catálogo",
};

// The product's deal (coupons row "feedawin:<id>", if any) and whether today's feed still sells it
export function catalogState(deal: { archived: number; review: string } | null, inFeedToday: boolean): CatalogState {
  if (deal && !deal.archived) return deal.review === "pending" ? "pending" : "published";
  if (!inFeedToday) return "gone";
  if (deal?.review === "rejected") return "discarded";
  return deal ? "retired" : "normal";
}

// An SVG path through the prices, `w`×`h`, lowest at the bottom
export function sparkPath(prices: readonly number[], w: number, h: number, lo = Math.min(...prices), hi = Math.max(...prices)): string {
  if (!prices.length) return "";
  const span = hi - lo || 1;
  const x = (i: number) => (prices.length === 1 ? w : Math.round((i * w) / (prices.length - 1)));
  return prices.map((p, i) => `${i ? "L" : "M"}${x(i)} ${Math.round(h - ((p - lo) / span) * h)}`).join(" ");
}
