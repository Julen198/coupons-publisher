import { test } from "node:test";
import assert from "node:assert/strict";
import { csvRecords, dealDecision, dealTitle, euros, lowestBefore, parsePrice, variantKey, MIN_PRICE } from "./feed-deals.ts";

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

test("variantKey groups colours and sizes of the same product, or the same EAN", () => {
  assert.equal(variantKey({ ean: "8806095123456", name: "Galaxy S26 Ultra 256GB Negro" }), "ean:8806095123456");
  const black = variantKey({ ean: "", name: "Galaxy S26 Ultra 256GB - Negro" });
  assert.equal(variantKey({ ean: "", name: "Galaxy S26 Ultra 256GB, Azul titanio" }), black);
  assert.equal(variantKey({ ean: "", name: "Galaxy S26 Ultra 256GB (Plata)" }), black);
  assert.equal(variantKey({ ean: "", name: "Zapatillas Air Max 90 Blanco Talla 42" }), variantKey({ ean: "", name: "Zapatillas Air Max 90 Negro Talla 44" }));
  assert.notEqual(variantKey({ ean: "", name: "Galaxy S26 Ultra 256GB" }), variantKey({ ean: "", name: "Galaxy S26 Ultra 512GB" }));
});
