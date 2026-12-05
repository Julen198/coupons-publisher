import { io } from "next/cache";
import { cardCls, PageHeader } from "@/app/ui";
import { requireEditor } from "@/lib/auth";
import { madridToday } from "@/lib/site-text";
import { euros } from "@/lib/feed-deals";
import { CATALOG, droppedToday, priceSeries, sparkPath, type CatalogState } from "@/lib/feed-catalog";
import { loadCatalog, type CatalogProduct } from "@/lib/feed-catalog-db";
import { CatalogTable, type CatalogRow } from "./catalog-table";

const dmy = (iso: string) => iso.split("-").reverse().join("/");

function rowOf(p: CatalogProduct, today: string): CatalogRow {
  const series = priceSeries(p.changes, today, 90).map((d) => d.price);
  return {
    id: p.productId, name: p.name, image: p.image, store: p.storeName, line: p.line,
    since: !p.facts.since || p.facts.since === today ? "precio de hoy" : `desde el ${dmy(p.facts.since)}`,
    pvp: p.old, price: p.price, pvpPct: p.facts.pvpPct, saved: Math.round((p.old ?? p.price) - p.price),
    min30: p.facts.min30, tracked: p.facts.tracked, dropPct: p.facts.dropPct,
    spark: series.length > 1 ? sparkPath(series, 140, 32) : "",
    sparkLabel: series.length > 1 ? `De ${euros(series[0])} a ${euros(p.price)} en ${series.length} días` : "",
    state: p.state,
  };
}

export default async function ChollosPage() {
  await requireEditor();
  await io();
  const today = madridToday().iso;
  const all = await loadCatalog(today);
  const count = (s: CatalogState) => all.filter((p) => p.state === s).length;
  // each store's lines in the order of feed-catalog.ts, for the «Línea» filter
  const lines = Object.fromEntries(
    [...new Map(all.map((p) => [p.storeName, p.merchantId])).entries()].map(([name, id]) => [name, (CATALOG[id] ?? []).map((r) => r.line)]),
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Chollos" eyebrow="Catálogos de Awin · precios comprobados cada día a las 05:20" />

      {all.length === 0 && (
        <p className={`${cardCls} text-sm text-neutral-600 dark:text-neutral-400`}>
          Aún no hay productos: aparecen después de la primera lectura del catálogo (cada noche, o al lanzar /api/feeds/cron).
        </p>
      )}

      <section aria-label="Resumen" className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        {[
          ["Productos seguidos", all.filter((p) => p.state !== "gone").length],
          ["Chollos publicados", count("published")],
          ["Pendientes de revisar", count("pending")],
          ["Bajadas de precio hoy", all.filter((p) => droppedToday(p.changes, today)).length],
        ].map(([label, n]) => (
          <div key={label} className="rounded-lg border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900">
            <p className="text-sm text-neutral-600 dark:text-neutral-400">{label}</p>
            <p className="text-2xl font-bold">{n}</p>
          </div>
        ))}
      </section>

      {all.length > 0 && <CatalogTable rows={all.map((p) => rowOf(p, today))} lines={lines} />}

      <p className="text-xs text-neutral-600 dark:text-neutral-400">
        Solo se siguen las líneas más buscadas de cada tienda. «Mín. 30 días antes» es el precio más bajo de los 30 días
        anteriores a la bajada: el único «antes» que puede mostrar la web.
      </p>
    </div>
  );
}
