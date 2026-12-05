// Chollos found in the stores' own product catalogues (Awin product feeds): the pure part — reading the CSV as it
// streams in, prices, the lowest price of the last 30 days, and when a price is a deal. No database, no network.
// See docs/superpowers/specs/2026-12-05-feed-chollos-design.md

// A product under this isn't worth a deal of its own: the commission on it is cents
export const MIN_PRICE = 50;
// The drop that makes a deal: at least 15 % under the reference price
export const MIN_DROP = 0.15;
// How far back «antes» looks (art. 20 LOCM, the Omnibus rule: the lowest price of the 30 days before the drop)
export const LOOKBACK_DAYS = 30;
// A feed «old price» this many times the price is a typo or an RRP nobody charges, not a deal
const MAX_OLD_RATIO = 3;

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
  return `${clean} por ${euros(price)}`;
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

export interface DealInput {
  today: string;
  firstSeen: string; // the day we first read the product in its feed
  price: number;
  lowest30: number | null; // lowestBefore(...)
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
  if (d.price < MIN_PRICE) return null;
  const tracked = d.firstSeen <= addDays(d.today, -LOOKBACK_DAYS);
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
]);

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Colours and sizes of one product share a key, so a catalogue's 12 variants make one deal: the EAN when there is one,
// else the name up to its first " - ", "," or "(", without «talla …» and colour words
export function variantKey(p: { ean: string; name: string }): string {
  const ean = p.ean.replace(/\D/g, "");
  if (ean.length >= 8) return `ean:${ean}`;
  const words = fold(p.name)
    .split(/\s[-–]\s|,|\(/)[0]
    .replace(/\btalla\s+\S+/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !COLOURS.has(w));
  return `name:${words.join(" ")}`;
}
