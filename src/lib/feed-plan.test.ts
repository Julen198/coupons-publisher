import { test } from "node:test";
import assert from "node:assert/strict";
import { planDeals, sameLanding, MAX_NEW_AUTO, MAX_PENDING } from "./feed-plan.ts";
import type { Deal, FeedProduct } from "./feed-deals.ts";

const product = (id: string, over: Partial<FeedProduct> = {}): FeedProduct => ({
  id, name: `Producto ${id}`, url: `https://www.samsung.com/es/p/${id}/`, image: "", price: 400, old: null, ean: "", ...over,
});
const auto = (percent: number): Deal => ({ publish: "auto", was: 500, percent });
const review = (percent: number): Deal => ({ publish: "review", was: 600, percent });

const empty = { live: [], otherLandings: [] };

test("planDeals creates the deals it finds, best drop first", () => {
  const products = new Map([["1", product("1")], ["2", product("2")]]);
  const deals = new Map([["1", auto(16)], ["2", auto(30)]]);
  const plan = planDeals({ ...empty, products, deals });
  assert.deepEqual(plan.create.map((c) => c.product.id), ["2", "1"]);
  assert.deepEqual(plan.update, []);
  assert.deepEqual(plan.archive, []);
});

test("planDeals re-prices a live deal that still holds, and archives one whose product is gone or no longer a deal", () => {
  const products = new Map([["1", product("1", { price: 390 })], ["2", product("2")]]);
  const deals = new Map([["1", auto(22)]]);
  const live = [
    { id: 10, productId: "1", review: "" as const },
    { id: 11, productId: "2", review: "" as const }, // still sold, but not a deal any more
    { id: 12, productId: "3", review: "pending" as const }, // gone from the feed (or out of stock)
  ];
  const plan = planDeals({ ...empty, live, products, deals });
  assert.deepEqual(plan.update.map((u) => [u.id, u.product.id, u.deal.percent]), [[10, "1", 22]]);
  assert.deepEqual(plan.archive.sort(), [11, 12]);
  assert.deepEqual(plan.create, []);
});

test("planDeals makes one deal per product, not one per colour or size, and none for a product already live in another colour", () => {
  const products = new Map([
    ["1", product("1", { name: "Galaxy S26 Ultra 256GB - Negro" })],
    ["2", product("2", { name: "Galaxy S26 Ultra 256GB - Plata", price: 390 })],
    ["3", product("3", { name: "Galaxy Buds4 - Negro" })],
    ["4", product("4", { name: "Galaxy Buds4 - Blanco" })],
  ]);
  const deals = new Map([["1", auto(20)], ["2", auto(22)], ["3", auto(20)], ["4", auto(20)]]);
  const plan = planDeals({ ...empty, live: [{ id: 9, productId: "3", review: "" }], products, deals });
  assert.deepEqual(plan.create.map((c) => c.product.id), ["2"]);
  assert.deepEqual(plan.update.map((u) => u.product.id), ["3"]);
});

test("planDeals skips a product whose page already has a live coupon from the network's own promotions", () => {
  const products = new Map([["1", product("1", { url: "https://www.samsung.com/es/p/1/?cid=feed" })]]);
  const plan = planDeals({ live: [], otherLandings: ["https://www.samsung.com/es/p/1"], products, deals: new Map([["1", auto(20)]]) });
  assert.deepEqual(plan.create, []);
});

test("planDeals caps new deals per run, and keeps the review queue short", () => {
  const ids = Array.from({ length: 30 }, (_, i) => String(i + 1));
  const products = new Map(ids.map((id) => [id, product(id, { name: `Modelo ${id}` })]));
  const autos = planDeals({ ...empty, products, deals: new Map(ids.map((id) => [id, auto(16 + Number(id))])) });
  assert.equal(autos.create.length, MAX_NEW_AUTO);
  assert.equal(autos.create[0].product.id, "30");

  const pendingLive = [{ id: 1, productId: "1", review: "pending" as const }, { id: 2, productId: "2", review: "pending" as const }];
  const reviews = planDeals({ ...empty, live: pendingLive, products, deals: new Map(ids.map((id) => [id, review(20)])) });
  assert.equal(reviews.create.length, MAX_PENDING - 2);
});

test("sameLanding ignores the query, the fragment, a trailing slash and the case of the host", () => {
  assert.ok(sameLanding("https://WWW.samsung.com/es/p/1/?cid=x#top", "https://www.samsung.com/es/p/1"));
  assert.ok(!sameLanding("https://www.samsung.com/es/p/1", "https://www.samsung.com/es/p/2"));
  assert.ok(!sameLanding("not a url", "https://www.samsung.com/es/p/2"));
});

test("planDeals never brings back a deal an editor archived", () => {
  const products = new Map([["1", product("1")], ["2", product("2")]]);
  const plan = planDeals({ ...empty, blocked: new Set(["1"]), products, deals: new Map([["1", auto(30)], ["2", auto(20)]]) });
  assert.deepEqual(plan.create.map((c) => c.product.id), ["2"]);
});

test("planDeals orders the review queue by the given rank before euros saved", () => {
  const products = new Map([["1", product("1", { name: "Tele", price: 900 })], ["2", product("2", { name: "Movil", price: 500 })]]);
  const deals = new Map<string, Deal>([["1", { publish: "review", was: 1800, percent: 50 }], ["2", { publish: "review", was: 600, percent: 17 }]]);
  const rank = (p: FeedProduct) => (p.name === "Movil" ? 0 : 1);
  assert.deepEqual(planDeals({ ...empty, products, deals, rank }).create.map((c) => c.product.id), ["2", "1"]);
});

test("planDeals puts the most euros saved first among the deals that only have the store's recommended price", () => {
  const products = new Map([["1", product("1", { price: 80 })], ["2", product("2", { price: 900 })]]);
  const deals = new Map<string, Deal>([["1", { publish: "review", was: 240, percent: 67 }], ["2", { publish: "review", was: 1300, percent: 31 }]]);
  assert.deepEqual(planDeals({ ...empty, products, deals }).create.map((c) => c.product.id), ["2", "1"]);
});
