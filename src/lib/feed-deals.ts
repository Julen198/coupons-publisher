// Chollos found in the stores' own product catalogues (Awin product feeds): the pure part — reading the CSV as it
// streams in, prices, the lowest price of the last 30 days, and when a price is a deal. No database, no network.
// See docs/superpowers/specs/2026-12-05-feed-chollos-design.md

// A product under this isn't worth a deal of its own: the commission on it is cents
export const MIN_PRICE = 50;
// Above this it's a server, a 115" TV or a firewall: not what readers of a deals site buy (PcComponentes lists them)
export const MAX_PRICE = 3000;
// The drop that makes a deal: at least 15 % under the reference price
export const MIN_DROP = 0.15;
// How far back «antes» looks (art. 20 LOCM, the Omnibus rule: the lowest price of the 30 days before the drop)
export const LOOKBACK_DAYS = 30;
// A feed «old price» this many times the price is a typo or an RRP nobody charges, not a deal
const MAX_OLD_RATIO = 3;
// A drop stays a deal this many days while the price holds; after that it is simply the product's price
export const DEAL_DAYS = 14;
// Product names past this are cut at a word (Aosom and Honor write whole spec sheets in them)
const MAX_NAME = 100;

// CSV records as they arrive, chunk by chunk, so a catalogue of hundreds of MB never sits in memory at once.
// RFC 4180: quoted fields may hold commas, newlines and doubled quotes; CRLF or LF; a BOM and blank lines are skipped.
export async function* csvRecords(chunks: AsyncIterable<string>): AsyncGenerator<string[]> {
  let row: string[] = [];
  let field = "";
  let quoted = false; // inside a quoted field
  let afterQuote = false; // a quote inside a quoted field: either the closing one or the first of a doubled pair
  let started = false; // the row has at least one character (blank lines are skipped)
  let first = true;
  for await (const raw of chunks) {
    const chunk = first ? raw.replace(/^﻿/, "") : raw;
    first = false;
    for (const ch of chunk) {
      if (quoted) {
        if (afterQuote) {
          afterQuote = false;
          if (ch === '"') {
            field += '"';
            continue;
          }
          quoted = false; // that quote closed the field: this character is read as outside quotes below
        } else if (ch === '"') {
          afterQuote = true;
          continue;
        } else {
          field += ch;
          continue;
        }
      }
      if (ch === '"' && field === "") {
        quoted = true;
        started = true;
      } else if (ch === ",") {
        row.push(field);
        field = "";
        started = true;
      } else if (ch === "\n") {
        if (started) yield [...row, field];
        row = [];
        field = "";
        started = false;
      } else if (ch !== "\r") {
        field += ch;
        started = true;
      }
    }
  }
  if (started) yield [...row, field];
}

// "393.10", "393,10", "1.129,05", "1,129.05", "869.06 EUR" → the number; "", "0" or text → null
export function parsePrice(raw: string): number | null {
  const s = raw.replace(/[^\d.,]/g, "");
  if (!/\d/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let normal: string;
  if (lastDot >= 0 && lastComma >= 0) {
    // both: the last one is the decimal separator
    const dec = lastDot > lastComma ? "." : ",";
    normal = s.replace(dec === "." ? /,/g : /\./g, "").replace(dec, ".");
  } else {
    const sep = lastDot >= 0 ? "." : lastComma >= 0 ? "," : "";
    const parts = sep ? s.split(sep) : [s];
    // one separator followed by exactly three digits, or several of them: thousands ("1.129", "1,129,000")
    const thousands = parts.length > 2 || (parts.length === 2 && parts[1].length === 3);
    normal = thousands ? parts.join("") : parts.join(".");
  }
  const n = Number(normal);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

const EUR = (decimals: number) =>
  new Intl.NumberFormat("es-ES", { minimumFractionDigits: decimals, maximumFractionDigits: 2, useGrouping: "always" });

// 393.1 → "393,10 €", 1129.05 → "1.129,05 €", 49 → "49 €"
export const euros = (n: number): string => `${EUR(Number.isInteger(n) ? 0 : 2).format(n)} €`;

// "Galaxy Tab S10 FE WiFi 128GB" + 413.1 → "Galaxy Tab S10 FE WiFi 128GB por 413,10 €"; a price the feed already put
// at the end of the name ("Auriculares X - 99,99€") goes, so the title carries only today's
export function dealTitle(name: string, price: number): string {
  const clean = name
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*[-–|:]?\s*(?:€\s?\d[\d.,]*|\d[\d.,]*\s?(?:€|EUR))\s*$/i, "")
    .trim();
  const short = clean.length <= MAX_NAME ? clean : clean.slice(0, MAX_NAME).replace(/\s+\S*$/, "").replace(/[\s,;:–-]+$/, "");
  return `${short} por ${euros(price)}`;
}

const DAY_MS = 86_400_000;
const addDays = (isoDay: string, n: number) => new Date(Date.parse(`${isoDay}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

export interface PriceChange {
  day: string; // YYYY-MM-DD the price started
  price: number;
}

// The lowest price in force on any of the LOOKBACK_DAYS days before today (today itself excluded): the price that was
// running when that window opened, and every change inside it. null when we hadn't seen the product before today.
export function lowestBefore(changes: readonly PriceChange[], today: string): number | null {
  const start = addDays(today, -LOOKBACK_DAYS);
  const sorted = [...changes].filter((c) => c.day < today).sort((a, b) => a.day.localeCompare(b.day));
  if (!sorted.length) return null;
  const opening = sorted.filter((c) => c.day <= start).at(-1);
  const inside = sorted.filter((c) => c.day > start);
  return Math.min(...[...(opening ? [opening] : []), ...inside].map((c) => c.price));
}

export interface PriceHistory {
  changes: readonly PriceChange[]; // every price change we recorded (feed_prices), any order
  firstSeen: string;
  price: number; // today's
  feedOld: number | null;
  today: string;
}

// Today's deal from our own records: the 30 days count back from the day the current price began (so a drop is still
// a deal the next days, against the same «antes»), and it stays one for DEAL_DAYS while the price holds.
export function dealToday(h: PriceHistory): Deal | null {
  const since = [...h.changes].filter((c) => c.day <= h.today).sort((a, b) => a.day.localeCompare(b.day)).at(-1)?.day;
  const held = since ? since >= addDays(h.today, -DEAL_DAYS) : false;
  return dealDecision({
    today: h.today,
    since: since && held ? since : undefined,
    firstSeen: h.firstSeen,
    price: h.price,
    lowest30: since && held ? lowestBefore(h.changes, since) : null,
    feedOld: h.feedOld,
  });
}

export interface DealInput {
  today: string;
  since?: string; // the day today's price began (default today); undefined from dealToday when it's held too long
  firstSeen: string; // the day we first read the product in its feed
  price: number;
  lowest30: number | null; // lowestBefore(changes, since)
  feedOld: number | null; // the «old price» / RRP the store puts in its own feed
}

export interface Deal {
  publish: "auto" | "review"; // auto: backed by our own 30 days; review: only the store's word, an editor checks it
  was: number; // the «antes» shown next to the price
  percent: number; // whole percent off «was»
}

const percentOff = (price: number, was: number) => Math.round((1 - price / was) * 100);

// When a product's price today is a deal. With 30 days of our own history only that history counts (never the feed's
// «old price»); before that, the feed's old price can only send it to review.
export function dealDecision(d: DealInput): Deal | null {
  if (d.price < MIN_PRICE || d.price > MAX_PRICE) return null;
  // we watched the whole 30 days before the price began
  const tracked = d.firstSeen <= addDays(d.since ?? d.today, -LOOKBACK_DAYS);
  if (tracked) {
    if (d.lowest30 === null || d.price > d.lowest30 * (1 - MIN_DROP)) return null;
    return { publish: "auto", was: d.lowest30, percent: percentOff(d.price, d.lowest30) };
  }
  if (d.feedOld === null || d.price > d.feedOld * (1 - MIN_DROP) || d.feedOld > d.price * MAX_OLD_RATIO) return null;
  return { publish: "review", was: d.feedOld, percent: percentOff(d.price, d.feedOld) };
}

const COLOURS = new Set([
  "negro", "negra", "blanco", "blanca", "azul", "rojo", "roja", "verde", "gris", "plata", "plateado", "oro", "dorado",
  "rosa", "morado", "lila", "amarillo", "naranja", "beige", "marron", "titanio", "grafito", "crema", "violeta", "burdeos",
  "black", "white", "blue", "red", "green", "grey", "gray", "silver", "gold", "pink", "purple", "graphite", "titanium",
  "cyan", "sky", "sunrise", "dawn", "midnight", "navy", "mint", "lavender", "ivory", "coral", "cream",
]);

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Colours, sizes and flavours of one product share a key, so a catalogue's 12 variants make one deal: the name up to
// its first " - ", "," or "(", without «talla …» and colour words. (Not the EAN: every size has its own.)
export function variantKey(p: { name: string }): string {
  const words = fold(p.name)
    .split(/\s[-–]\s|,|\(/)[0]
    .replace(/\btalla\s+\S+/g, "")
    .replace(/\bexclusivo online\b/g, "") // Samsung sells the same phone «Exclusivo Online» in its web-only colours
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !COLOURS.has(w));
  return words.join(" ");
}

// ---- reading Awin's catalogues (Create-a-Feed): the feed list, the download address and one row

// Zero-width spaces, word joiners, soft hyphens and the braille blank some feeds pad names with
const INVISIBLE = /[­​-‍⁠⠀﻿]/g;

// "Lavavajillas … Blanco DW80H73YBFZU1 ​ ⠀​​, Blanco" → "Lavavajillas … Blanco DW80H73YBFZU1": invisible padding goes, and
// a ", <colour>" tail the name already says before it
export function cleanProductName(raw: string): string {
  const s = raw.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
  const tail = s.match(/^(.*?)\s*,\s*([^,]{1,30})$/);
  if (tail && fold(` ${tail[1]} `).includes(` ${fold(tail[2])}`)) return tail[1].replace(/[\s,]+$/, "");
  return s;
}

export interface FeedProduct {
  id: string; // Awin's product id (aw_product_id): stable across runs
  name: string;
  url: string; // the product page on the store's site (the tracked link is built from it, like any Awin coupon)
  image: string;
  price: number;
  old: number | null; // the store's recommended or previous price, as it says it
  ean: string;
}

const YES = new Set(["1", "yes", "true", "in stock", "instock", "in_stock"]);
const https = (u: string | undefined) => {
  const s = (u ?? "").trim();
  return s.startsWith("https://") && URL.canParse(s) ? s : "";
};

// One row of the CSV (keys = header names) → a product on sale today in euros with an https link, or null
export function productOfRow(row: Readonly<Record<string, string | undefined>>): FeedProduct | null {
  const id = (row.aw_product_id ?? "").trim();
  const price = parsePrice(row.search_price || row.store_price || row.display_price || "");
  const url = https(row.merchant_deep_link);
  const currency = (row.currency ?? "").trim();
  const inStock = YES.has((row.in_stock ?? "").trim().toLowerCase()) && (row.is_for_sale ?? "").trim() !== "0";
  const name = cleanProductName(row.product_name ?? "");
  if (!id || !price || !url || !name || !inStock || (currency && currency !== "EUR")) return null;
  return {
    id,
    name,
    url,
    image: https(row.merchant_image_url) || https(row.aw_image_url),
    price,
    old: parsePrice(row.rrp_price ?? "") ?? parsePrice(row.product_price_old ?? ""),
    ean: (row.ean || row.product_GTIN || "").replace(/\D/g, ""),
  };
}

export interface FeedToRead {
  advertiserId: string;
  feedId: string;
  products: number;
}

// The feed list (ui.awin.com/productdata-darwin-download/publisher/<id>/<key>/1/feedList, one row per feed) → the feeds
// worth reading: joined, Spanish, for Spain, in Awin's CSV format, of the chosen advertisers, not bigger than maxProducts
export function feedsToRead(rows: readonly Readonly<Record<string, string | undefined>>[], advertisers: ReadonlySet<string>, maxProducts: number): FeedToRead[] {
  return rows.flatMap((r) => {
    const advertiserId = (r["Advertiser ID"] ?? "").trim();
    const feedId = (r["Feed ID"] ?? "").trim();
    const products = Number(r["No of products"] ?? 0);
    const ok = advertisers.has(advertiserId) && /^\d+$/.test(feedId) && r["Membership Status"] === "active" && r.Language === "Spanish"
      && r["Primary Region"] === "ES" && r["Datafeed Format"] === "Awin" && products > 0 && products <= maxProducts;
    return ok ? [{ advertiserId, feedId, products }] : [];
  });
}

// What the reader needs, nothing else (a catalogue is never copied: see feed-sync.ts)
const COLUMNS = ["aw_product_id", "product_name", "merchant_deep_link", "search_price", "store_price", "display_price", "rrp_price",
  "product_price_old", "in_stock", "is_for_sale", "currency", "merchant_image_url", "aw_image_url", "ean", "product_GTIN"];

const SAFE = /^[A-Za-z0-9]+$/;

// Download address of one feed: gzipped CSV, comma-separated, adult products left out
export function feedUrl(key: string, feedId: string): string {
  if (!SAFE.test(key) || !SAFE.test(feedId)) throw new Error("Clave o feed de Awin con caracteres no válidos");
  return `https://productdata.awin.com/datafeed/download/apikey/${key}/language/es/fid/${feedId}/columns/${COLUMNS.join(",")}/format/csv/delimiter/%2C/compression/gzip/adultcontent/0/`;
}

export function feedListUrl(publisherId: string, key: string): string {
  if (!SAFE.test(key) || !/^\d+$/.test(publisherId)) throw new Error("Publisher ID o clave de Awin no válidos");
  return `https://ui.awin.com/productdata-darwin-download/publisher/${publisherId}/${key}/1/feedList`;
}

export interface DealFields {
  title: string;
  discount: string;
  description: string;
  review: "" | "pending";
  review_reason: string;
}

const dmy = (isoDay: string) => isoDay.split("-").reverse().join("/");

// The coupon's text. «Antes» is only ever the lowest price of the previous 30 days we saw ourselves; the store's own
// figure is shown for what it is, its recommended price, and that deal waits for an editor.
export function dealFields(p: FeedProduct, deal: Deal, storeName: string, today: string): DealFields {
  const checked = `Precio comprobado en su catálogo el ${dmy(today)}.`;
  const base = { title: dealTitle(p.name, p.price), discount: `${deal.percent}%` };
  if (deal.publish === "auto") {
    return { ...base, description: `Precio más bajo en ${storeName} en los 30 días anteriores: ${euros(deal.was)}. ${checked}`, review: "", review_reason: "" };
  }
  return {
    ...base,
    description: `PVP recomendado por ${storeName}: ${euros(deal.was)}. ${checked}`,
    review: "pending",
    review_reason: "Chollo del catálogo sin 30 días de historial propio: el «antes» es el PVP recomendado de la tienda. Publícalo solo si el precio es bueno de verdad.",
  };
}
