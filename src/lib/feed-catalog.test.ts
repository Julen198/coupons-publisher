import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogFacts, catalogState, droppedToday, lineRank, manualDeal, passesLineBar, priceSeries, productLine, sparkPath, HONOR, PCCOMPONENTES, SAMSUNG } from "./feed-catalog.ts";

test("productLine picks the followed Samsung lines and leaves accessories out", () => {
  assert.equal(productLine('TV 65" The Frame LS03HA 4K SIN reflejos Samsung Vision AI Smart TV (2026) - Black', SAMSUNG), "TV");
  assert.equal(productLine("Samsung Galaxy S26+ - Negro", SAMSUNG), "Galaxy S26");
  assert.equal(productLine("Samsung Galaxy Watch8 (Bluetooth, 44 mm) - Plateado", SAMSUNG), "Galaxy Watch");
  assert.equal(productLine("Samsung Galaxy A57 5G - Awesome Navy", SAMSUNG), "Galaxy A57");
  assert.equal(productLine("Samsung Galaxy Tab S10 FE 5G - Gris", SAMSUNG), "Galaxy Tab");
  assert.equal(productLine("Samsung Funda magnética de silicona para Galaxy S26 Ultra - Gray", SAMSUNG), null);
  assert.equal(productLine("Samsung Galaxy Watch8 | Watch8 Classic Athleisure Band (S/M) - Azul", SAMSUNG), null);
  assert.equal(productLine("Samsung Galaxy Tab S11 Ultra Pro Keyboard - Silver", SAMSUNG), null);
  assert.equal(productLine('Samsung Marco personalizable 75" The Frame Blanco 2026 VG-SCFF75WTBXC', SAMSUNG), null);
  assert.equal(productLine("Samsung Lavadora 9kg", SAMSUNG), null);
});

test("priceSeries has one point a day, from the first price we saw at most", () => {
  const changes = [{ day: "2026-12-01", price: 100 }, { day: "2026-12-03", price: 80 }];
  assert.deepEqual(priceSeries(changes, "2026-12-04", 90).map((d) => d.price), [100, 100, 80, 80]);
  assert.deepEqual(priceSeries(changes, "2026-12-04", 1).map((d) => d.day), ["2026-12-03", "2026-12-04"]);
  assert.deepEqual(priceSeries([], "2026-12-04", 30), []);
});

test("catalogFacts measures today's price against the 30 days before it started, and against the RRP", () => {
  const changes = [{ day: "2026-10-01", price: 1799 }, { day: "2026-11-29", price: 1399 }];
  const f = catalogFacts(changes, 1399, 2199, "2026-12-05", "2026-10-01");
  assert.equal(f.since, "2026-11-29");
  assert.equal(f.min30, 1799);
  assert.equal(f.tracked, true);
  assert.equal(f.dropPct, 22);
  assert.equal(f.pvpPct, 36);
  assert.deepEqual(catalogFacts([{ day: "2026-12-05", price: 50 }], 50, null, "2026-12-05", "2026-12-05"), { since: "2026-12-05", min30: null, tracked: false, dropPct: 0, pvpPct: 0 });
});

test("manualDeal uses our own history first, then the RRP, and makes nothing at the normal price", () => {
  assert.deepEqual(manualDeal({ since: "x", min30: 1799, tracked: true, dropPct: 22, pvpPct: 36 }, 1399, 2199), { publish: "auto", was: 1799, percent: 22 });
  assert.deepEqual(manualDeal({ since: "x", min30: null, tracked: false, dropPct: 0, pvpPct: 36 }, 1399, 2199), { publish: "review", was: 2199, percent: 36 });
  assert.equal(manualDeal({ since: "x", min30: 1399, tracked: true, dropPct: 0, pvpPct: 0 }, 1399, null), null);
});

test("a drop seen after two days of history is never published as «lowest of the 30 days before»", () => {
  const changes = [{ day: "2026-12-01", price: 1799 }, { day: "2026-12-03", price: 1399 }];
  const f = catalogFacts(changes, 1399, 2199, "2026-12-05", "2026-12-01");
  assert.equal(f.tracked, false);
  assert.deepEqual(manualDeal(f, 1399, 2199), { publish: "review", was: 2199, percent: 36 });
  assert.equal(manualDeal(catalogFacts(changes, 1399, null, "2026-12-05", "2026-12-01"), 1399, null), null);
});

test("droppedToday counts only a price that went down today", () => {
  assert.equal(droppedToday([{ day: "2026-12-01", price: 100 }, { day: "2026-12-05", price: 80 }], "2026-12-05"), true);
  assert.equal(droppedToday([{ day: "2026-12-01", price: 100 }, { day: "2026-12-05", price: 120 }], "2026-12-05"), false);
  assert.equal(droppedToday([{ day: "2026-12-05", price: 80 }], "2026-12-05"), false);
});

test("productLine follows PcComponentes' and Honor's lines, not their accessories or refurbished units", () => {
  assert.equal(productLine("Apple iPhone 17 256GB Blanco", PCCOMPONENTES), "iPhone");
  assert.equal(productLine('Nintendo Switch 2 7.9" FullHD HDR 120Hz 256GB Azul/Rojo + Mario Tennis Fever', PCCOMPONENTES), "Consolas");
  assert.equal(productLine("Nintendo Switch 2 Carrying Case Todo en Uno", PCCOMPONENTES), null);
  assert.equal(productLine("ASUS TUF Gaming GeForce RTX 5080 OC 16GB GDDR7 Reflex 2 RTX AI DLSS4", PCCOMPONENTES), "Tarjetas gráficas");
  assert.equal(productLine("PC Sobremesa PC Racing AMD Ryzen 5 5500 16 GB 1 TB SSD RTX 5060 Windows 11 WiFi", PCCOMPONENTES), null);
  assert.equal(productLine("Portátil MSI Katana 15 HX B14WGK-085XES 15.6\" Intel Core i9-14900HX 32GB 1TB SSD RTX 5070 8GB FreeDOS", PCCOMPONENTES), "Portátiles gaming");
  assert.equal(productLine("Cool Funda Carbón Negro para iPhone 16", PCCOMPONENTES), null);
  assert.equal(productLine("Apple iPhone 17 256GB Blanco", SAMSUNG), null);
  assert.equal(productLine("HONOR Magic8 Pro Black, 12+512GB, Snapdragon 8 Elite Gen 5", HONOR), "HONOR móviles");
  assert.equal(productLine("Venta flash del HONOR Magic V5 16GB+512GB Black", HONOR), "HONOR móviles");
  assert.equal(productLine("HONOR 600 8GB+512GB Black", HONOR), "HONOR móviles");
  assert.equal(productLine("Pack de productividad: HONOR MagicPad4 16GB+512GB Grey", HONOR), "HONOR tablets");
  assert.equal(productLine("Reacondicionado HONOR Magic6 Pro 12GB+512GB Black", HONOR), null);
  assert.equal(passesLineBar("HONOR Magic V5 16GB+512GB Dawn Gold", HONOR, { publish: "review", was: 1999, percent: 39 }), false);
});

test("a TV only reaches the review queue far under its RRP; our own drops always count", () => {
  const tv = 'TV 85" The Frame Pro LS03HW 4K Samsung Vision AI Smart TV (2026) - Black';
  assert.equal(passesLineBar(tv, SAMSUNG, { publish: "review", was: 4799, percent: 46 }), false);
  assert.equal(passesLineBar(tv, SAMSUNG, { publish: "review", was: 4799, percent: 55 }), true);
  assert.equal(passesLineBar(tv, SAMSUNG, { publish: "auto", was: 3000, percent: 16 }), true);
  assert.equal(passesLineBar("Samsung Galaxy S26 Ultra - Negro", SAMSUNG, { publish: "review", was: 1749, percent: 20 }), true);
  assert.equal(passesLineBar("Samsung Funda para Galaxy S26", SAMSUNG, { publish: "auto", was: 60, percent: 30 }), false);
});

test("lineRank puts the Galaxy S26 first and TVs last", () => {
  assert.ok(lineRank("Samsung Galaxy S26 Ultra - Negro", SAMSUNG) < lineRank("Samsung Galaxy A57 5G - Awesome Navy", SAMSUNG));
  assert.ok(lineRank("Samsung Galaxy Tab S11 5G - Gris", SAMSUNG) < lineRank('TV 65" OLED S99H 4K', SAMSUNG));
});

test("catalogState reads the product's deal and whether the feed still sells it", () => {
  assert.equal(catalogState(null, true), "normal");
  assert.equal(catalogState(null, false), "gone");
  assert.equal(catalogState({ archived: 0, review: "" }, true), "published");
  assert.equal(catalogState({ archived: 0, review: "pending" }, true), "pending");
  assert.equal(catalogState({ archived: 1, review: "rejected" }, true), "discarded");
  assert.equal(catalogState({ archived: 1, review: "" }, true), "retired");
});

test("sparkPath draws the lowest price at the bottom and the highest at the top", () => {
  assert.equal(sparkPath([10, 20, 10], 100, 50), "M0 50 L50 0 L100 50");
  assert.equal(sparkPath([], 100, 50), "");
  assert.equal(sparkPath([5, 5], 10, 10), "M0 10 L10 10");
});
