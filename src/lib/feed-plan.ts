// What one run of a store's catalogue does to its feed deals: which live ones are re-priced or archived, which new ones
// are created. Pure (feed-sync.ts reads the database and applies the plan), so the rules test on their own.
import { variantKey, type Deal, type FeedProduct } from "./feed-deals.ts";

// coupons.external_id of a catalogue deal: "feedawin:<Awin product id>"
export const FEED_DEAL_PREFIX = "feedawin:";
// review_reason of a catalogue deal an editor published from Panel → Chollos: the sync leaves it alone while the price
// holds, and retires it when the price moves or the product leaves the feed
export const MANUAL_PUBLISHED = "feed: publicado a mano";

// New deals backed by our own 30-day history, per store and run: the best drops first, the rest wait for the next run
export const MAX_NEW_AUTO = 10;
// Deals waiting for an editor (only the store's recommended price behind them), per store: a short queue gets read
export const MAX_PENDING = 10;

export interface LiveFeedDeal {
  id: number; // coupons.id
  productId: string; // from external_id "feedawin:<id>"
  review: "" | "pending";
}

export interface DealPlan {
  create: { product: FeedProduct; deal: Deal }[];
  update: { id: number; product: FeedProduct; deal: Deal }[];
  archive: number[];
}

export interface PlanInput {
  live: readonly LiveFeedDeal[]; // this store's live feed deals
  otherLandings: readonly string[]; // landing pages of the store's other live coupons (the network's own promotions…)
  blocked?: ReadonlySet<string>; // product ids whose feed deal an editor archived: never made again
  products: ReadonlyMap<string, FeedProduct>; // every product read in this run (on sale, priced in euros)
  deals: ReadonlyMap<string, Deal>; // product id → deal, for the products whose price is one today
  rank?: (p: FeedProduct) => number; // the review queue's order, lower first (then the most euros saved)
}

const landing = (u: string) => {
  if (!URL.canParse(u)) return "";
  const url = new URL(u);
  return `${url.hostname.toLowerCase()}${url.pathname.replace(/\/+$/, "")}`;
};

// Same product page, whatever tracking query, fragment or trailing slash each link carries
export const sameLanding = (a: string, b: string) => {
  const x = landing(a);
  return x !== "" && x === landing(b);
};

export function planDeals(input: PlanInput): DealPlan {
  const update: DealPlan["update"] = [];
  const archive: number[] = [];
  const liveVariants = new Set<string>();
  for (const l of input.live) {
    const product = input.products.get(l.productId);
    const deal = input.deals.get(l.productId);
    if (!product || !deal) {
      archive.push(l.id);
      continue;
    }
    update.push({ id: l.id, product, deal });
    liveVariants.add(variantKey(product));
  }

  // the best product of each variant group that isn't live yet, nor already on the site as one of the store's promotions
  const liveIds = new Set(input.live.map((l) => l.productId));
  const best = new Map<string, { product: FeedProduct; deal: Deal }>();
  for (const [id, deal] of input.deals) {
    const product = input.products.get(id);
    if (!product || liveIds.has(id) || input.blocked?.has(id)) continue;
    const key = variantKey(product);
    if (liveVariants.has(key) || input.otherLandings.some((u) => sameLanding(u, product.url))) continue;
    const prev = best.get(key);
    if (!prev || deal.percent > prev.deal.percent || (deal.percent === prev.deal.percent && product.price < prev.product.price)) {
      best.set(key, { product, deal });
    }
  }

  // ours: the biggest drop first. The store's recommended price: the most euros saved first, since the biggest % there
  // is mostly the most inflated RRP (and expensive tech is what converts)
  const saved = (c: { product: FeedProduct; deal: Deal }) => c.deal.was - c.product.price;
  const byId = (a: { product: FeedProduct }, b: { product: FeedProduct }) => a.product.id.localeCompare(b.product.id);
  const rank = (c: { product: FeedProduct }) => input.rank?.(c.product) ?? 0;
  const candidates = [...best.values()];
  const pendingNow = input.live.filter((l) => l.review === "pending" && !archive.includes(l.id)).length;
  const create = [
    ...candidates.filter((c) => c.deal.publish === "auto").sort((a, b) => b.deal.percent - a.deal.percent || byId(a, b)).slice(0, MAX_NEW_AUTO),
    ...candidates.filter((c) => c.deal.publish === "review").sort((a, b) => rank(a) - rank(b) || saved(b) - saved(a) || byId(a, b)).slice(0, Math.max(0, MAX_PENDING - pendingNow)),
  ];
  return { create, update, archive };
}
