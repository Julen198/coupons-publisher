// The followed catalogue products as the panel's «Chollos» pages show them: the product, its price changes and its deal.
// Cached (Next's 'use cache', tag FEED_CATALOG_TAG): the feeds cron revalidates it after each run, and the panel's
// publish/retire/discard actions expire it at once; an edit made elsewhere (Panel → Cupones) shows within the hour.
import { cacheLife, cacheTag } from "next/cache";
import { sql } from "./db";
import { FEED_DEAL_PREFIX } from "./feed-plan.ts";
import { catalogFacts, catalogState, type CatalogFacts, type CatalogState } from "./feed-catalog.ts";
import type { PriceChange } from "./feed-deals.ts";

export interface CatalogProduct {
  merchantId: string;
  productId: string;
  storeName: string;
  line: string;
  name: string;
  url: string;
  image: string;
  price: number;
  old: number | null;
  firstSeen: string;
  seen: string | null;
  dealId: number | null; // coupons.id of its deal, live or not
  dealTitle: string;
  changes: PriceChange[];
  facts: CatalogFacts;
  state: CatalogState;
}

interface Row {
  merchant_id: string; product_id: string; store_name: string | null; line: string; name: string; url: string; image: string;
  price: string; old: string | null; first_seen: string; seen: string | null;
  latest_seen: string | null; deal_id: number | null; deal_title: string | null; deal_archived: number | null; deal_review: string | null;
}

async function load(productId: string | null, today: string): Promise<CatalogProduct[]> {
  // the store's last read once per store (a subquery per row read the whole catalogue 900 times: >20 s)
  const rows = await sql()<Row[]>`
    WITH latest AS (SELECT merchant_id, max(seen)::text AS seen FROM feed_products WHERE line <> '' GROUP BY merchant_id)
    SELECT p.merchant_id, p.product_id, s.name AS store_name, p.line, p.name, p.url, p.image, p.price::text AS price,
      p.old::text AS old, p.first_seen::text AS first_seen, p.seen::text AS seen,
      latest.seen AS latest_seen,
      c.id AS deal_id, c.title AS deal_title, c.archived AS deal_archived, c.review AS deal_review
    FROM feed_products p
    JOIN latest USING (merchant_id)
    LEFT JOIN stores s ON s.network = 'awin' AND s.merchant_id = p.merchant_id
    LEFT JOIN coupons c ON c.external_id = ${FEED_DEAL_PREFIX} || p.product_id
    WHERE p.line <> '' ${productId ? sql()`AND p.product_id = ${productId}` : sql()``}
    ORDER BY p.line, p.name`;
  if (!rows.length) return [];
  const prices = await sql()<{ product_id: string; day: string; price: string }[]>`
    SELECT product_id, day::text AS day, price::text AS price FROM feed_prices
    WHERE merchant_id = ANY(${[...new Set(rows.map((r) => r.merchant_id))]}::text[])
      AND product_id = ANY(${rows.map((r) => r.product_id)}::text[]) ORDER BY day`;
  const changesOf = Map.groupBy(prices.map((p) => ({ id: p.product_id, day: p.day, price: Number(p.price) })), (p) => p.id);
  return rows.map((r) => {
    const changes = (changesOf.get(r.product_id) ?? []).map(({ day, price }) => ({ day, price }));
    const price = Number(r.price);
    const old = r.old === null ? null : Number(r.old);
    const deal = r.deal_id === null ? null : { archived: r.deal_archived ?? 0, review: r.deal_review ?? "" };
    return {
      merchantId: r.merchant_id, productId: r.product_id, storeName: r.store_name ?? "", line: r.line, name: r.name, url: r.url,
      image: r.image, price, old, firstSeen: r.first_seen, seen: r.seen, dealId: r.deal_id, dealTitle: r.deal_title ?? "", changes,
      facts: catalogFacts(changes, price, old, today, r.first_seen),
      // «gone» against the store's last read, not the calendar: before tonight's run, or after a failed one, all stay
      state: catalogState(deal, r.seen !== null && r.seen === r.latest_seen),
    };
  });
}

export const FEED_CATALOG_TAG = "feed-catalog";

// Every followed product; an empty list before the first sync (the tables don't exist yet then)
export async function loadCatalog(today: string): Promise<CatalogProduct[]> {
  "use cache";
  cacheTag(FEED_CATALOG_TAG);
  cacheLife("hours");
  if (!(await tablesExist())) return [];
  return load(null, today);
}

export async function loadCatalogProduct(productId: string, today: string): Promise<CatalogProduct | null> {
  "use cache";
  cacheTag(FEED_CATALOG_TAG);
  cacheLife("hours");
  return readCatalogProduct(productId, today);
}

// Straight from the database: what an action decides on
export async function readCatalogProduct(productId: string, today: string): Promise<CatalogProduct | null> {
  if (!/^\d{1,20}$/.test(productId) || !(await tablesExist())) return null;
  return (await load(productId, today))[0] ?? null;
}

async function tablesExist(): Promise<boolean> {
  const [r] = await sql()<{ ok: boolean }[]>`SELECT to_regclass('public.feed_products') IS NOT NULL AS ok`;
  if (!r?.ok) return false;
  const [c] = await sql()<{ ok: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'feed_products' AND column_name = 'line') AS ok`;
  return Boolean(c?.ok);
}
