import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { btnCls, btnSecondaryCls, cardCls, PageHeader } from "@/app/ui";
import { requireEditor } from "@/lib/auth";
import { dealPath, madridToday, siteUrl } from "@/lib/site-text";
import { euros, dealFields } from "@/lib/feed-deals";
import { manualDeal, priceSeries, sparkPath } from "@/lib/feed-catalog";
import { loadCatalogProduct } from "@/lib/feed-catalog-db";
import { publishCatalogProduct, retireCatalogDeal } from "@/app/actions-catalog";
import { publishFeedDeal } from "@/app/actions-community";
import { StateChip } from "../state-chip";

const RANGES = [30, 90, 365] as const;
const W = 900;
const H = 240;
const dmy = (iso: string) => iso.split("-").reverse().join("/");

export default async function CholloPage({ params, searchParams }: PageProps<"/panel/chollos/[id]">) {
  await requireEditor();
  await io();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const today = madridToday().iso;
  const p = await loadCatalogProduct(id, today);
  if (!p) notFound();

  const days = RANGES.find((r) => String(r) === sp.dias) ?? 90;
  const series = priceSeries(p.changes, today, days);
  const prices = series.map((d) => d.price);
  const refs = [p.old, p.facts.min30].filter((n): n is number => n !== null);
  const lo = Math.min(...prices, ...refs) * 0.95;
  const hi = Math.max(...prices, ...refs) * 1.02;
  const y = (v: number) => Math.round(H - ((v - lo) / (hi - lo || 1)) * H);
  const line = sparkPath(prices, W, H, lo, hi);
  const all = priceSeries(p.changes, today, 100_000).map((d) => d.price);
  const deal = manualDeal(p.facts, p.price, p.old);
  const preview = deal ? dealFields({ id: p.productId, name: p.name, url: p.url, image: p.image, price: p.price, old: p.old, ean: "" }, deal, p.storeName, today) : null;
  const changes = [...p.changes].sort((a, b) => b.day.localeCompare(a.day));

  return (
    <div className="space-y-6">
      <Link href="/panel/chollos" className="inline-flex min-h-11 items-center gap-1 text-sm text-blue-700 hover:underline dark:text-blue-400">← Chollos</Link>

      <div className="flex flex-wrap items-start gap-6">
        {p.image
          ? <img src={p.image} alt="" width={160} height={160} className="size-40 shrink-0 rounded-xl border border-neutral-200 bg-white object-contain dark:border-neutral-800" />
          : <span aria-hidden="true" className="size-40 shrink-0 rounded-xl bg-neutral-100 dark:bg-neutral-800" />}
        <div className="min-w-0 flex-1 basis-96 space-y-3">
          <PageHeader title={p.name} eyebrow={`${p.storeName} · ${p.line} · id de Awin ${p.productId}`} />
          <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
            <StateChip state={p.state} />
            <span>
              {p.seen ? `Precio comprobado el ${dmy(p.seen)}` : ""}
              {p.facts.since ? ` · este precio desde el ${dmy(p.facts.since)}` : ""}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {p.state === "pending" && p.dealId !== null && (
              <form action={publishFeedDeal}><input type="hidden" name="id" value={p.dealId} /><button className={btnCls}>Publicar chollo</button></form>
            )}
            {p.state !== "pending" && p.state !== "published" && p.state !== "gone" && deal && (
              <form action={publishCatalogProduct}><input type="hidden" name="product" value={p.productId} /><button className={btnCls}>Publicar chollo</button></form>
            )}
            {(p.state === "published" || p.state === "pending") && (
              <form action={retireCatalogDeal}>
                <input type="hidden" name="product" value={p.productId} />
                <button className={btnSecondaryCls}>{p.state === "published" ? "Retirar de la web" : "Descartar"}</button>
              </form>
            )}
            <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className={btnSecondaryCls}>Ver en la tienda</a>
            {p.state === "published" && p.dealId !== null && (
              <a href={`${siteUrl()}${dealPath({ id: p.dealId, title: p.dealTitle, store_name: p.storeName })}`} target="_blank" rel="noopener noreferrer" className={btnSecondaryCls}>Ver en CuponLab</a>
            )}
          </div>
          {!deal && p.state !== "published" && p.state !== "pending" && (
            <p className="text-sm text-neutral-600 dark:text-neutral-400">Está a su precio normal: no hay «antes» que mostrar, así que no se puede publicar como chollo.</p>
          )}
        </div>
      </div>

      <section aria-label="Precios" className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-3">
        <Figure label="PVP recomendado" value={p.old ? <s>{euros(p.old)}</s> : "—"} note="Lo dice la tienda en su catálogo" />
        <Figure label="Precio actual" value={euros(p.price)} strong
          note={[p.facts.dropPct ? `−${p.facts.dropPct}% vs. mín. 30 días` : "sin bajada", p.facts.pvpPct ? `−${p.facts.pvpPct}% vs. PVP` : ""].filter(Boolean).join(" · ")} />
        <Figure label="Mín. 30 días antes de este precio" value={p.facts.min30 ? euros(p.facts.min30) : "—"}
          note={!p.facts.min30 ? "Aún sin historial anterior" : p.facts.tracked ? "Es el «antes» que se muestra en la web" : "Aún sin 30 días de historial: la web usa el PVP"} />
        <Figure label="Mínimo / máximo visto" value={`${euros(Math.min(...all))} / ${euros(Math.max(...all))}`} note={`Desde el ${dmy(p.firstSeen)}`} />
      </section>

      <section aria-labelledby="h-hist" className={`${cardCls} space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="h-hist" className="text-lg font-semibold">Histórico de precio</h2>
          <nav aria-label="Periodo" className="flex gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-neutral-800">
            {RANGES.map((r) => (
              <Link key={r} href={`/panel/chollos/${p.productId}?dias=${r}`} aria-current={r === days ? "page" : undefined}
                className={`inline-flex min-h-9 items-center rounded-md px-3 text-sm ${r === days ? "bg-white font-semibold shadow-sm dark:bg-neutral-950" : "text-neutral-600 dark:text-neutral-400"}`}>
                {r === 365 ? "1 año" : `${r} días`}
              </Link>
            ))}
          </nav>
        </div>
        <div className="flex flex-wrap gap-4 text-xs text-neutral-600 dark:text-neutral-400">
          <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-blue-700 dark:bg-blue-400" />Precio en el catálogo</span>
          {p.old && <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-neutral-500" />PVP recomendado</span>}
          {p.facts.min30 && <span className="inline-flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed border-green-700" />Mín. 30 días</span>}
        </div>
        {prices.length > 1 ? (
          <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} className="h-60 w-full" preserveAspectRatio="none" role="img"
            aria-label={`Precio de ${euros(prices[0])} a ${euros(p.price)} en ${prices.length} días`}>
            {p.old && <line x1="0" x2={W} y1={y(p.old)} y2={y(p.old)} className="stroke-neutral-500" strokeWidth="1.5" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
            {p.facts.min30 && <line x1="0" x2={W} y1={y(p.facts.min30)} y2={y(p.facts.min30)} className="stroke-green-700" strokeWidth="1.5" strokeDasharray="6 5" vectorEffect="non-scaling-stroke" />}
            <path d={line} fill="none" className="stroke-blue-700 dark:stroke-blue-400" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
        ) : (
          <p className="text-sm text-neutral-600 dark:text-neutral-400">Lo seguimos desde hoy: la gráfica aparece a partir de mañana.</p>
        )}
        {series.length > 0 && (
          <div className="flex justify-between text-xs text-neutral-500"><span>{dmy(series[0].day)}</span><span>Hoy</span></div>
        )}
      </section>

      <section aria-labelledby="h-changes" className="space-y-2">
        <h2 id="h-changes" className="text-lg font-semibold">Cambios de precio</h2>
        <div className="overflow-x-auto rounded-lg border border-neutral-200 dark:border-neutral-800">
          <table className="w-full min-w-[420px] text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">Desde el</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Precio</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Cambio</th>
              </tr>
            </thead>
            <tbody>
              {changes.map((c, i) => {
                const prev = changes[i + 1]?.price;
                const delta = prev === undefined ? null : c.price - prev;
                return (
                  <tr key={c.day} className="border-t border-neutral-200 dark:border-neutral-800">
                    <td className="px-4 py-2">{dmy(c.day)}{prev === undefined && <span className="text-neutral-500"> · empezamos a seguirlo</span>}</td>
                    <td className="px-4 py-2 text-right font-semibold">{euros(c.price)}</td>
                    <td className={`px-4 py-2 text-right ${delta !== null && delta < 0 ? "text-green-700 dark:text-green-400" : "text-neutral-500"}`}>
                      {delta === null ? "—" : `${delta < 0 ? "−" : "+"}${euros(Math.abs(delta))}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {preview && (
        <section aria-labelledby="h-web" className="space-y-1 rounded-lg border border-neutral-200 bg-neutral-50 p-4 dark:border-neutral-800 dark:bg-neutral-900">
          <h2 id="h-web" className="text-sm font-semibold">Así saldría en la web</h2>
          <p className="font-semibold">{preview.title} <span className="text-green-700 dark:text-green-400">−{preview.discount}</span></p>
          <p className="text-sm text-neutral-700 dark:text-neutral-300">{preview.description}</p>
        </section>
      )}
    </div>
  );
}

function Figure({ label, value, note, strong = false }: { label: string; value: ReactNode; note: string; strong?: boolean }) {
  return (
    <div className={`flex flex-col gap-1 rounded-lg p-4 ${strong ? "border-2 border-blue-700 bg-blue-50 dark:border-blue-400 dark:bg-blue-950" : "border border-neutral-200 dark:border-neutral-800"}`}>
      <span className="text-sm text-neutral-600 dark:text-neutral-400">{label}</span>
      <span className="text-2xl font-bold">{value}</span>
      <span className="text-xs text-neutral-600 dark:text-neutral-400">{note}</span>
    </div>
  );
}
