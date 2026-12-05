import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanProductName, csvRecords, dealDecision, dealToday, DEAL_DAYS, dealFields, dealTitle, euros, feedUrl, feedsToRead, lowestBefore, parsePrice, productOfRow, variantKey, MIN_PRICE,
} from "./feed-deals.ts";

async function* chunks(...parts: string[]) {
  for (const p of parts) yield p;
}

const all = async (it: AsyncIterable<string[]>) => {
  const out: string[][] = [];
  for await (const r of it) out.push(r);
  return out;
};

test("csvRecords reads quoted fields, doubled quotes, commas and newlines inside quotes, CRLF", async () => {
  const rows = await all(csvRecords(chunks('id,name,price\r\n1,"Tele 55"", 4K",399.00\r\n2,"línea\nnueva",', '10.5\n')));
  assert.deepEqual(rows, [["id", "name", "price"], ["1", 'Tele 55", 4K', "399.00"], ["2", "línea\nnueva", "10.5"]]);
});

test("csvRecords keeps a record cut between chunks, even inside quotes, and a last line without newline", async () => {
  const rows = await all(csvRecords(chunks('a,"b', 'c",d\n1,2', ",3")));
  assert.deepEqual(rows, [["a", "bc", "d"], ["1", "2", "3"]]);
});

test("csvRecords skips blank lines and a BOM", async () => {
  const rows = await all(csvRecords(chunks("﻿a,b\n\n1,2\n")));
  assert.deepEqual(rows, [["a", "b"], ["1", "2"]]);
});

test("parsePrice reads feed prices in either notation, and nothing else", () => {
  assert.equal(parsePrice("393.10"), 393.1);
  assert.equal(parsePrice("393,10"), 393.1);
  assert.equal(parsePrice("1.129,05"), 1129.05);
  assert.equal(parsePrice("1,129.05"), 1129.05);
  assert.equal(parsePrice("869.06 EUR"), 869.06);
  assert.equal(parsePrice("1129"), 1129);
  assert.equal(parsePrice(""), null);
  assert.equal(parsePrice("0"), null);
  assert.equal(parsePrice("gratis"), null);
});

test("euros writes Spanish prices with a thousands point and the sign after", () => {
  assert.equal(euros(393.1), "393,10 €");
  assert.equal(euros(1129.05), "1.129,05 €");
  assert.equal(euros(49), "49 €");
});

test("dealTitle names the product and its price, without repeating a price the name already has", () => {
  assert.equal(dealTitle("Galaxy Tab S10 FE WiFi 128GB", 413.1), "Galaxy Tab S10 FE WiFi 128GB por 413,10 €");
  assert.equal(dealTitle("  Barra de sonido   Q990H ", 393.1), "Barra de sonido Q990H por 393,10 €");
  assert.equal(dealTitle("Auriculares X - 99,99€", 79.99), "Auriculares X por 79,99 €");
});

const day = (d: string) => d;

test("lowestBefore is the lowest price in force on any of the 30 days before today", () => {
  // price changes: 500 since 2026-10-01, 450 on 11-20, 520 on 12-01, today 12-05 → window 11-05..12-04
  const changes = [
    { day: day("2026-10-01"), price: 500 },
    { day: day("2026-11-20"), price: 450 },
    { day: day("2026-12-01"), price: 520 },
  ];
  assert.equal(lowestBefore(changes, "2026-12-05"), 450);
  // the price in force when the window opens counts even though it changed before it
  assert.equal(lowestBefore([{ day: "2026-10-01", price: 300 }, { day: "2026-11-20", price: 450 }], "2026-12-05"), 300);
  // a change today is not «before»
  assert.equal(lowestBefore([{ day: "2026-10-01", price: 500 }, { day: "2026-12-05", price: 100 }], "2026-12-05"), 500);
  assert.equal(lowestBefore([], "2026-12-05"), null);
  assert.equal(lowestBefore([{ day: "2026-12-05", price: 100 }], "2026-12-05"), null);
});

test("dealDecision: with 30 days of our own history, a drop of 15 % or more publishes on its own", () => {
  const base = { today: "2026-12-05", firstSeen: "2026-11-01", feedOld: null };
  assert.deepEqual(dealDecision({ ...base, price: 400, lowest30: 500 }), { publish: "auto", was: 500, percent: 20 });
  assert.equal(dealDecision({ ...base, price: 430, lowest30: 500 }), null); // 14 %
  assert.equal(dealDecision({ ...base, price: 40, lowest30: 60 }), null); // under MIN_PRICE
  assert.equal(dealDecision({ ...base, price: 19_332, lowest30: 46_000 }), null); // over MAX_PRICE: not a consumer deal
  assert.ok(MIN_PRICE >= 40);
});

test("dealDecision: without 30 days of history only the feed's own old price can suggest one, and it goes to review", () => {
  const base = { today: "2026-12-05", firstSeen: "2026-11-20", lowest30: 500 };
  assert.deepEqual(dealDecision({ ...base, price: 400, feedOld: 520 }), { publish: "review", was: 520, percent: 23 });
  assert.equal(dealDecision({ ...base, price: 400, feedOld: 450 }), null); // 11 %
  assert.equal(dealDecision({ ...base, price: 400, feedOld: null }), null);
  // a feed «old price» ten times the price is a typo, not a deal
  assert.equal(dealDecision({ ...base, price: 100, feedOld: 1500 }), null);
});

test("variantKey groups colours, sizes and flavours of the same product, whatever their EAN", () => {
  const black = variantKey({ name: "Galaxy S26 Ultra 256GB - Negro" });
  assert.equal(variantKey({ name: "Galaxy S26 Ultra 256GB, Azul titanio" }), black);
  assert.equal(variantKey({ name: "Galaxy S26 Ultra 256GB (Plata)" }), black);
  assert.equal(variantKey({ name: "Zapatillas Air Max 90 Blanco Talla 42" }), variantKey({ name: "Zapatillas Air Max 90 Negro Talla 44" }));
  assert.equal(variantKey({ name: "HONOR Magic8 Pro Sky Cyan" }), variantKey({ name: "HONOR Magic8 Pro Black" }));
  assert.notEqual(variantKey({ name: "Galaxy S26 Ultra 256GB" }), variantKey({ name: "Galaxy S26 Ultra 512GB" }));
  assert.equal(variantKey({ name: "Samsung Galaxy S26 Ultra Exclusivo Online - Oro Rosa" }), variantKey({ name: "Samsung Galaxy S26 Ultra - Negro" }));
});


test("cleanProductName drops invisible characters and a colour the name already says", () => {
  assert.equal(
    cleanProductName("Samsung Lavavajillas Bespoke AI 60cm Blanco DW80H73YBFZU1 ​ ⠀​​, Blanco"),
    "Samsung Lavavajillas Bespoke AI 60cm Blanco DW80H73YBFZU1",
  );
  assert.equal(cleanProductName("Galaxy A17 5G Card Slot Case - Black, Black"), "Galaxy A17 5G Card Slot Case - Black");
  assert.equal(cleanProductName("Galaxy Buds4, Blanco"), "Galaxy Buds4, Blanco");
});

const row = (over: Record<string, string> = {}) => ({
  aw_product_id: "44804498097", product_name: "Galaxy Tab S10 FE, Gris", merchant_deep_link: "https://www.samsung.com/es/tablets/x/",
  search_price: "413.10", rrp_price: "609.00", product_price_old: "", in_stock: "1", is_for_sale: "1", currency: "EUR",
  merchant_image_url: "https://images.samsung.com/x.png", aw_image_url: "https://images2.productserve.com/?url=x", ean: "", product_GTIN: "", ...over,
});

test("productOfRow reads a product that can be sold today, in euros, with a link on https", () => {
  assert.deepEqual(productOfRow(row()), {
    id: "44804498097", name: "Galaxy Tab S10 FE, Gris", url: "https://www.samsung.com/es/tablets/x/", image: "https://images.samsung.com/x.png",
    price: 413.1, old: 609, ean: "",
  });
  assert.equal(productOfRow(row({ in_stock: "0" })), null);
  assert.equal(productOfRow(row({ is_for_sale: "0" })), null);
  assert.equal(productOfRow(row({ currency: "GBP" })), null);
  assert.equal(productOfRow(row({ merchant_deep_link: "http://www.samsung.com/x" })), null);
  assert.equal(productOfRow(row({ search_price: "" })), null);
  assert.equal(productOfRow(row({ aw_product_id: "" })), null);
  assert.equal(productOfRow(row({ rrp_price: "", product_price_old: "650" }))?.old, 650);
  assert.equal(productOfRow(row({ merchant_image_url: "" }))?.image, "https://images2.productserve.com/?url=x");
  assert.equal(productOfRow(row({ ean: "", product_GTIN: "8806095123456" }))?.ean, "8806095123456");
});

test("feedsToRead keeps the active Spanish feeds in Awin format of the chosen advertisers, under the size cap", () => {
  const f = (o: Record<string, string>) => ({ "Advertiser ID": "21707", "Feed ID": "53975", "Membership Status": "active", Language: "Spanish", "Primary Region": "ES", "Datafeed Format": "Awin", "No of products": "803", ...o });
  const rows = [f({}), f({ "Advertiser ID": "1" }), f({ "Feed ID": "2", Language: "Portuguese" }), f({ "Feed ID": "3", "Membership Status": "notjoined" }),
    f({ "Feed ID": "4", "Datafeed Format": "Google" }), f({ "Feed ID": "5", "No of products": "900000" }), f({ "Feed ID": "6", "Primary Region": "DE" })];
  assert.deepEqual(feedsToRead(rows, new Set(["21707"]), 250_000), [{ advertiserId: "21707", feedId: "53975", products: 803 }]);
});

test("feedUrl asks for the columns the reader uses, gzipped CSV, and never carries an unsafe key", () => {
  const u = feedUrl("abc123", "53975");
  assert.ok(u.startsWith("https://productdata.awin.com/datafeed/download/apikey/abc123/language/es/fid/53975/columns/"));
  for (const c of ["aw_product_id", "product_name", "merchant_deep_link", "search_price", "rrp_price", "in_stock", "merchant_image_url", "ean"]) assert.ok(u.includes(c), c);
  assert.ok(u.endsWith("/format/csv/delimiter/%2C/compression/gzip/adultcontent/0/"));
  assert.throws(() => feedUrl("abc/../x", "1"));
  assert.throws(() => feedUrl("abc", "1/2"));
});

test("dealFields: the price in the title, the drop in the badge, and «antes» said the way the law asks", () => {
  const p = { id: "1", name: "Galaxy Tab S10 FE, Gris", url: "", image: "", price: 413.1, old: 609, ean: "" };
  const auto = dealFields(p, { publish: "auto", was: 499, percent: 17 }, "Samsung", "2026-12-05");
  assert.deepEqual(auto, {
    title: "Galaxy Tab S10 FE, Gris por 413,10 €",
    discount: "17%",
    description: "Precio más bajo en Samsung en los 30 días anteriores: 499 €. Precio comprobado en su catálogo el 05/12/2026.",
    review: "",
    review_reason: "",
  });
  const review = dealFields(p, { publish: "review", was: 609, percent: 32 }, "Samsung", "2026-12-05");
  assert.equal(review.description, "PVP recomendado por Samsung: 609 €. Precio comprobado en su catálogo el 05/12/2026.");
  assert.equal(review.review, "pending");
  assert.match(review.review_reason, /PVP recomendado/);
});

test("dealToday: a drop stays a deal the days after (the 30 days count back from the day it dropped), for DEAL_DAYS", () => {
  const changes = [{ day: "2026-10-01", price: 500 }, { day: "2026-12-04", price: 400 }];
  const at = (today: string) => dealToday({ changes, firstSeen: "2026-10-01", price: 400, feedOld: null, today });
  assert.deepEqual(at("2026-12-04"), { publish: "auto", was: 500, percent: 20 });
  assert.deepEqual(at("2026-12-05"), { publish: "auto", was: 500, percent: 20 });
  assert.deepEqual(at("2026-12-18"), { publish: "auto", was: 500, percent: 20 });
  assert.equal(at("2026-12-19"), null); // held 15 days: that's its price now, not a deal
  assert.equal(DEAL_DAYS, 14);
});

test("dealToday: a dip under the floor still counts as the lowest, so 80 → 45 → 60 is no deal", () => {
  const changes = [{ day: "2026-10-01", price: 80 }, { day: "2026-11-20", price: 45 }, { day: "2026-12-05", price: 60 }];
  assert.equal(dealToday({ changes, firstSeen: "2026-10-01", price: 60, feedOld: null, today: "2026-12-05" }), null);
});

test("dealToday: we must have watched the whole 30 days before the drop", () => {
  const changes = [{ day: "2026-11-20", price: 500 }, { day: "2026-12-04", price: 400 }];
  assert.equal(dealToday({ changes, firstSeen: "2026-11-20", price: 400, feedOld: null, today: "2026-12-05" }), null);
  assert.equal(dealToday({ changes, firstSeen: "2026-11-20", price: 400, feedOld: 520, today: "2026-12-05" })?.publish, "review");
});

test("dealToday: a price that hasn't moved in a month is never a deal of ours", () => {
  assert.equal(dealToday({ changes: [], firstSeen: "2026-09-01", price: 400, feedOld: null, today: "2026-12-05" }), null);
});

test("dealTitle cuts a very long name at a word, keeping the price", () => {
  const long = "HONOR MagicBook 16 2026, Pantalla 16 con certificación SGS, Intel Core Ultra 5 325, 47 TOPS AI, 512GB SSD, Windows 11, 1,64Kg, Batería de 80 Wh";
  const t = dealTitle(long, 849);
  assert.ok(t.endsWith(" por 849 €"));
  assert.ok(t.length <= 120, String(t.length));
  assert.ok(t.startsWith("HONOR MagicBook 16 2026, Pantalla 16"));
  assert.ok(!/[\s,]$/.test(t.replace(/ por 849 €$/, "")), "no comma or space left before «por»");
});
