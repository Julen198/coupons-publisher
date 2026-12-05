// Chollos from the stores' own catalogues (Awin product feeds), once a day (/api/feeds/cron). Each chosen store's feed
// is streamed (never held whole); only price state is kept: the current price and the day we first saw each product
// (feed_products), and one row per price change (feed_prices). A product's price today against the lowest of the 30
// days before (or, without 30 days of history, the store's recommended price, for an editor to check) makes a deal:
// a coupon of the store's Awin network like any other (source 'awin'), external_id "feedawin:<product id>", so its link
// is tracked the same way, and the promotions sync never archives it (that only looks at "awin:…").
// See docs/superpowers/specs/2026-12-05-feed-chollos-design.md
import { sql } from "./db";
import { logActivity } from "./activity";
import { madridToday } from "./site-text.ts";
import {
  csvRecords, dealFields, dealToday, feedListUrl, feedsToRead, feedUrl, productOfRow,
  type Deal, type FeedProduct, type FeedToRead, type PriceChange,
} from "./feed-deals.ts";
import { planDeals, FEED_DEAL_PREFIX, MANUAL_PUBLISHED, type LiveFeedDeal } from "./feed-plan.ts";
import { FEED_SQL } from "./feed-schema.ts";
import { CATALOG, lineRank, passesLineBar, productLine } from "./feed-catalog.ts";


// The stores whose catalogues are read, by Awin advertiser id: those with followed lines in feed-catalog.ts (Samsung,
// PcComponentes, Honor). Next in line: JD Sports 10121 and Atmosfera Sport 26255 (sneakers); Myprotein and Aosom no.
export const FEED_ADVERTISERS = new Set(Object.keys(CATALOG));
// Fnac and El Corte Inglés have feeds of 300k-500k products: left out until there's a reason to read them
const MAX_PRODUCTS = 250_000;
// The cron's function has 800 s: no new feed starts after this
const BUDGET_MS = 700_000;
const CHUNK = 1000;
const PREFIX = FEED_DEAL_PREFIX;
// ponytail: review_reason of a deal this sync archived (price back up, sold out, gone): one an editor archived lacks it,
// and only ours come back when the product is a deal again. A column of its own if anything else needs to tell them apart.
export const SYNC_ARCHIVED = "feed: retirado por la sincronización";

export interface FeedRun {
  store: string;
  feedId: string;
  read: number; // products on sale today, priced in euros
  added: number; // products seen for the first time
  repriced: number;
  created: number;
  updated: number;
  archived: number;
  error?: string;
}

interface StoreRow { id: number; name: string; merchant_id: string }

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

// Every chosen store's feed, one after the other; a failing feed is reported and the rest go on.
// Needs AWIN_FEED_KEY (Awin → Toolbox → Create-a-Feed: not the API token) and AWIN_FEED_PUBLISHER_ID (the account it is for).
export async function runFeedSync(now = new Date()): Promise<{ runs: FeedRun[]; skipped?: string }> {
  const key = process.env.AWIN_FEED_KEY?.trim() ?? "";
  const publisherId = process.env.AWIN_FEED_PUBLISHER_ID?.trim() ?? "";
  if (!key || !publisherId) return { runs: [], skipped: "faltan AWIN_FEED_KEY o AWIN_FEED_PUBLISHER_ID" };
  await sql().unsafe(FEED_SQL);
  const started = Date.now();
  const today = madridToday(now).iso;
  const feeds = feedsToRead(await feedList(publisherId, key), FEED_ADVERTISERS, MAX_PRODUCTS);
  const stores = await sql()<StoreRow[]>`
    SELECT id, name, merchant_id FROM stores WHERE network = 'awin' AND merchant_id = ANY(${[...FEED_ADVERTISERS]}::text[])`;
  const storeOf = new Map(stores.map((s) => [s.merchant_id, s]));
  // a store with several feeds (Honor has two) is read whole before its deals are planned: planning one feed at a time
  // would archive the other feed's deals as «gone»
  const feedsOf = Map.groupBy(feeds, (f) => f.advertiserId);
  const runs: FeedRun[] = [];
  for (const [advertiserId, storeFeeds] of feedsOf) {
    const store = storeOf.get(advertiserId);
    if (!store) continue;
    const ids = storeFeeds.map((f) => f.feedId).join("+");
    const failed = (error: string): FeedRun => ({ store: store.name, feedId: ids, read: 0, added: 0, repriced: 0, created: 0, updated: 0, archived: 0, error });
    if (Date.now() - started > BUDGET_MS) {
      runs.push(failed("sin tiempo, va mañana"));
      continue;
    }
    try {
      runs.push(await syncStore(store, storeFeeds, key, publisherId, today));
    } catch (e) {
      console.error("feed sync failed", store.name, ids, e);
      runs.push(failed(text(e)));
    }
  }
  const made = runs.reduce((n, r) => n + r.created, 0);
  const gone = runs.reduce((n, r) => n + r.archived, 0);
  const failed = runs.filter((r) => r.error).map((r) => `${r.store}: ${r.error}`);
  await logActivity(`Chollos de catálogos: ${made} nuevos, ${gone} retirados${failed.length ? ` · fallos: ${failed.join("; ")}` : ""}`);
  return { runs };
}

async function feedList(publisherId: string, key: string): Promise<Record<string, string>[]> {
  const r = await fetch(feedListUrl(publisherId, key), { signal: AbortSignal.timeout(60_000) });
  if (!r.ok) throw new Error(`Awin no da la lista de feeds (${r.status}): revisa AWIN_FEED_KEY y AWIN_FEED_PUBLISHER_ID`);
  const body = await r.text();
  const rows: Record<string, string>[] = [];
  let header: string[] | undefined;
  for await (const rec of csvRecords(oneChunk(body))) {
    if (!header) header = rec;
    else rows.push(Object.fromEntries(header.map((h, i) => [h, rec[i] ?? ""])));
  }
  return rows;
}

async function* oneChunk(s: string) {
  yield s;
}

// A web stream as async chunks (the DOM types don't declare ReadableStream iterable)
async function* chunksOf(stream: ReadableStream<string>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

// The feed's products, streamed: gzip → text → CSV records → every product on sale. Cheap ones too: a dip under
// MIN_PRICE must still count as the lowest price, or 80 → 45 → 60 would read as a drop from 80.
async function readProducts(url: string): Promise<Map<string, FeedProduct>> {
  const r = await fetch(url, { signal: AbortSignal.timeout(BUDGET_MS) });
  if (!r.ok || !r.body) throw new Error(`Awin respondió ${r.status} al descargar el feed`);
  const lines = r.body.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream());
  const products = new Map<string, FeedProduct>();
  let header: string[] | undefined;
  for await (const rec of csvRecords(chunksOf(lines))) {
    if (!header) {
      header = rec;
      continue;
    }
    const p = productOfRow(Object.fromEntries(header.map((h, i) => [h, rec[i]])));
    if (p) products.set(p.id, p);
  }
  if (!header) throw new Error("el feed llegó vacío");
  return products;
}

async function syncStore(store: StoreRow, feeds: readonly FeedToRead[], key: string, publisherId: string, today: string): Promise<FeedRun> {
  const products = new Map<string, FeedProduct>();
  for (const feed of feeds) for (const [id, p] of await readProducts(feedUrl(key, feed.feedId))) products.set(id, p);
  const { added, repriced, firstSeen } = await savePrices(store.merchant_id, products, today);
  // every price is kept (a cheap dip still counts as the lowest), but deals and the panel only cover the followed lines
  const followed = new Map([...products].filter(([, p]) => productLine(p.name, store.merchant_id)));
  await saveCatalog(store.merchant_id, followed, today);
  const deals = await decide(store.merchant_id, followed, firstSeen, today);
  // no followed product read is a broken feed (or renamed products), not every deal gone: nothing is retired on it
  const retiredManual = followed.size ? await retireManual(store, followed, today) : 0;
  const live = await sql()<{ id: number; external_id: string; review: string }[]>`
    SELECT id, external_id, review FROM coupons WHERE store_id = ${store.id} AND archived = 0 AND external_id LIKE ${`${PREFIX}%`}
      AND review_reason <> ${MANUAL_PUBLISHED}`;
  const others = await sql()<{ target_url: string }[]>`
    SELECT target_url FROM coupons WHERE store_id = ${store.id} AND archived = 0 AND (external_id IS NULL OR external_id NOT LIKE ${`${PREFIX}%`})`;
  const blocked = await sql()<{ external_id: string }[]>`
    SELECT external_id FROM coupons WHERE store_id = ${store.id} AND archived = 1 AND external_id LIKE ${`${PREFIX}%`}
      AND review_reason <> ${SYNC_ARCHIVED}`;
  const plan = planDeals({
    blocked: new Set(blocked.map((b) => b.external_id.slice(PREFIX.length))),
    live: live.map((l): LiveFeedDeal => ({ id: l.id, productId: l.external_id.slice(PREFIX.length), review: l.review === "pending" ? "pending" : "" })),
    otherLandings: others.map((o) => o.target_url),
    products: followed,
    deals,
    rank: (p) => lineRank(p.name, store.merchant_id),
  });
  // a run that read nothing is a broken feed, not every product gone: nothing is archived on it
  const archive = followed.size ? plan.archive : [];
  if (archive.length) await sql()`UPDATE coupons SET archived = 1, review_reason = ${SYNC_ARCHIVED} WHERE id = ANY(${archive}::int[])`;
  for (const u of plan.update) await updateDeal(u.id, u.product, u.deal, store.name, today);
  const created = await createDeals(store, plan.create, publisherId, today);
  return { store: store.name, feedId: feeds.map((f) => f.feedId).join("+"), read: products.size, added, repriced, created, updated: plan.update.length, archived: archive.length + retiredManual };
}

// Name, link, picture and recommended price of the followed products, and the last day the feed sold them
async function saveCatalog(merchantId: string, followed: ReadonlyMap<string, FeedProduct>, today: string) {
  const rows = [...followed.values()].map((p) => ({
    merchant_id: merchantId, product_id: p.id, price: p.price, first_seen: today,
    line: productLine(p.name, merchantId) ?? "", name: p.name, url: p.url, image: p.image, old: p.old, seen: today,
  }));
  for (let i = 0; i < rows.length; i += CHUNK) {
    await sql()`
      INSERT INTO feed_products ${sql()(rows.slice(i, i + CHUNK))}
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET line = excluded.line, name = excluded.name, url = excluded.url,
        image = excluded.image, old = excluded.old, seen = excluded.seen`;
  }
}

// A deal an editor published by hand stands while its price does: gone from the feed, or a new price since → retired
// (marked as ours, so it comes back by itself if it turns into a real drop)
async function retireManual(store: StoreRow, followed: ReadonlyMap<string, FeedProduct>, today: string): Promise<number> {
  const done = await sql()`
    UPDATE coupons c SET archived = 1, review_reason = ${SYNC_ARCHIVED}
    WHERE c.store_id = ${store.id} AND c.archived = 0 AND c.review_reason = ${MANUAL_PUBLISHED}
      AND c.external_id LIKE ${`${PREFIX}%`}
      AND (NOT (substr(c.external_id, ${PREFIX.length + 1}) = ANY(${[...followed.keys()]}::text[]))
        OR EXISTS (SELECT 1 FROM feed_prices f WHERE f.merchant_id = ${store.merchant_id}
          AND f.product_id = substr(c.external_id, ${PREFIX.length + 1}) AND f.day > c.checked_at::date AND f.day <= ${today}::date))
    RETURNING c.id`;
  return done.length;
}

// New products and price changes only: a product whose price didn't move costs no write
async function savePrices(merchantId: string, products: ReadonlyMap<string, FeedProduct>, today: string) {
  const known = await sql()<{ product_id: string; price: string; first_seen: string }[]>`
    SELECT product_id, price::text AS price, first_seen::text AS first_seen FROM feed_products WHERE merchant_id = ${merchantId}`;
  const firstSeen = new Map(known.map((k) => [k.product_id, k.first_seen]));
  const priceOf = new Map(known.map((k) => [k.product_id, Number(k.price)]));
  const fresh = [...products.values()].filter((p) => !priceOf.has(p.id));
  const moved = [...products.values()].filter((p) => priceOf.has(p.id) && priceOf.get(p.id) !== p.price);
  const changed = [...fresh, ...moved];
  for (let i = 0; i < changed.length; i += CHUNK) {
    const part = changed.slice(i, i + CHUNK);
    await sql()`
      INSERT INTO feed_products ${sql()(part.map((p) => ({ merchant_id: merchantId, product_id: p.id, price: p.price, first_seen: today })))}
      ON CONFLICT (merchant_id, product_id) DO UPDATE SET price = excluded.price`;
    await sql()`
      INSERT INTO feed_prices ${sql()(part.map((p) => ({ merchant_id: merchantId, product_id: p.id, day: today, price: p.price })))}
      ON CONFLICT (merchant_id, product_id, day) DO UPDATE SET price = excluded.price`;
  }
  for (const p of fresh) firstSeen.set(p.id, today);
  return { added: fresh.length, repriced: moved.length, firstSeen };
}

// Today's deals. A product whose price didn't move in the last 31 days has no deal of ours (DEAL_DAYS is shorter), so
// only the history of products that moved is read back; the rest are judged on the feed's own old price alone.
async function decide(merchantId: string, products: ReadonlyMap<string, FeedProduct>, firstSeen: ReadonlyMap<string, string>, today: string) {
  const rows = await sql()<{ product_id: string; day: string; price: string }[]>`
    SELECT product_id, day::text AS day, price::text AS price FROM feed_prices
    WHERE merchant_id = ${merchantId} AND product_id IN (
      SELECT product_id FROM feed_prices WHERE merchant_id = ${merchantId} AND day > ${today}::date - 31)`;
  const history = new Map<string, PriceChange[]>();
  for (const r of rows) history.set(r.product_id, [...(history.get(r.product_id) ?? []), { day: r.day, price: Number(r.price) }]);
  const deals = new Map<string, Deal>();
  for (const p of products.values()) {
    const deal = dealToday({ changes: history.get(p.id) ?? [], firstSeen: firstSeen.get(p.id) ?? today, price: p.price, feedOld: p.old, today });
    if (deal && passesLineBar(p.name, merchantId, deal)) deals.set(p.id, deal);
  }
  return deals;
}

async function updateDeal(id: number, p: FeedProduct, deal: Deal, storeName: string, today: string) {
  const f = dealFields(p, deal, storeName, today);
  // an editor's «Publicar» stands; a pending one whose drop is now backed by our own history publishes itself
  await sql()`
    UPDATE coupons SET title = ${f.title}, discount = ${f.discount}, description = ${f.description}, target_url = ${p.url},
      image_url = CASE WHEN ${p.image} <> '' THEN ${p.image} ELSE image_url END, checked_at = now(),
      review = CASE WHEN review = 'pending' AND ${f.review} = '' THEN '' ELSE review END,
      review_reason = CASE WHEN review = 'pending' AND ${f.review} = '' THEN '' ELSE review_reason END
    WHERE id = ${id} AND NOT text_locked`;
}

// How many it made (or brought back): a deal archived by an editor is never touched (see SYNC_ARCHIVED)
async function createDeals(store: StoreRow, create: readonly { product: FeedProduct; deal: Deal }[], publisherId: string, today: string): Promise<number> {
  if (!create.length) return 0;
  const rows = create.map(({ product: p, deal }) => {
    const f = dealFields(p, deal, store.name, today);
    return {
      store_id: store.id, kind: "deal", title: f.title, code: "", discount: f.discount, description: f.description,
      target_url: p.url, expires_at: "", verified: 1, source: "awin", external_id: `${PREFIX}${p.id}`, publisher_id: publisherId,
      image_url: p.image, review: f.review, review_reason: f.review_reason, checked_at: new Date(),
    };
  });
  // a deal archived earlier comes back to life when its product is a deal again
  const done = await sql()`
    INSERT INTO coupons ${sql()(rows)}
    ON CONFLICT (external_id) DO UPDATE SET archived = 0, title = excluded.title, discount = excluded.discount,
      description = excluded.description, target_url = excluded.target_url, image_url = excluded.image_url,
      review = excluded.review, review_reason = excluded.review_reason, checked_at = excluded.checked_at
    WHERE coupons.archived = 1 AND coupons.review_reason = ${SYNC_ARCHIVED}
    RETURNING id`;
  return done.length;
}
