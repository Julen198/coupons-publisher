import Link from "next/link";
import { madridToday, siteUrl } from "@/lib/site-text";
import { io } from "next/cache";
import { cardCls, PageHeader } from "@/app/ui";
import { canEdit, requireUser } from "@/lib/auth";
import { SOURCE_LABEL } from "@/lib/click-signals";
import { CHANNEL_LABEL } from "@/lib/channel";
import type { SaleRow } from "@/lib/commissions";
import { SITE_CLIENT_SLUG } from "@/lib/link-accounts";
import { loadStats, rangeLabel, rangeOf, STATS_RANGES, type OriginRow, type SourceState, type Stats, type Totals } from "@/lib/stats";
import { ClicksTab } from "./clicks-tab";
import { QueriesTable } from "./queries-table";
import { Assistants, Bots, CopilotLink, Engines, Mcp } from "./ai-sections";

const n = (v: number) => Math.round(v).toLocaleString("es-ES");
const eur = (v: number) => v.toLocaleString("es-ES", { style: "currency", currency: "EUR" });
// Queries in position 8–30: close to Google's first page (the table itself lives in queries-table.tsx)
const NEAR_LABEL = "Cerca de 1.ª página";
const NEAR_CLS = "rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-200 whitespace-nowrap";
const pct = (v: number) => `${(v * 100).toLocaleString("es-ES", { maximumFractionDigits: 1 })} %`;
const pos = (v: number | null) => (v == null ? "—" : v.toLocaleString("es-ES", { maximumFractionDigits: 1 }));
const fmtDay = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
const weekday = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("es-ES", { weekday: "long", timeZone: "UTC" });

// ▲/▼ against the previous period; for position, lower is better
function Delta({ cur, prev, lowerIsBetter = false }: { cur: number | null; prev: number | null; lowerIsBetter?: boolean }) {
  if (cur == null || prev == null || prev === 0) return <span className="text-neutral-500">sin periodo anterior</span>;
  const better = lowerIsBetter ? cur < prev : cur > prev;
  const txt = lowerIsBetter ? `${(prev - cur).toLocaleString("es-ES", { maximumFractionDigits: 1 })} puestos` : `${Math.abs(Math.round(((cur - prev) / prev) * 100))} %`;
  return <span className={`font-semibold ${better ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}>{better ? "▲" : "▼"} {txt}</span>;
}

function Kpi({ label, value, cur, prev, src, href, lowerIsBetter }: { label: string; value: string; cur: number | null; prev: number | null; src: string; href?: string; lowerIsBetter?: boolean }) {
  return (
    <div className={`${cardCls} flex flex-col gap-1.5 !p-4`}>
      <span className="text-sm text-neutral-500">{label}</span>
      <span className="text-2xl font-bold tabular-nums">{value}</span>
      <span className="flex flex-wrap gap-x-1 text-xs"><Delta cur={cur} prev={prev} lowerIsBetter={lowerIsBetter} />{href ? <Link href={href} className="text-blue-700 hover:underline dark:text-blue-400">{src}</Link> : <span className="text-neutral-500">{src}</span>}</span>
    </div>
  );
}

function SourcePill({ label, s }: { label: string; s: SourceState }) {
  return (
    <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium ${s.ok ? "border-neutral-200 dark:border-neutral-800" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"}`}>
      <span aria-hidden="true" className={`size-2 rounded-full ${s.ok ? "bg-green-600" : "bg-amber-500"}`} />
      {label}<span className="font-normal text-neutral-500">· {s.note}</span>
    </span>
  );
}

function Funnel({ cur, awin }: { cur: Totals; awin: boolean }) {
  const share = (v: number | null, what: string) => (v != null && cur.visits ? `${pct(v / cur.visits)} de las visitas viene de ${what}` : "");
  const steps: { label: string; value: number | null; note: string; orange?: boolean }[] = [
    { label: "Te ven en Google", value: cur.impressions || null, note: cur.impressions ? `${pct(cur.gClicks / cur.impressions)} entra (CTR)` : "Sin datos de Search Console" },
    { label: "Entran desde Google", value: cur.impressions ? cur.gClicks : null, note: share(cur.impressions ? cur.gClicks : null, "Google") },
    { label: "Entran desde Bing", value: cur.bClicks, note: cur.bClicks == null ? "Sin datos de Bing Webmaster" : share(cur.bClicks, "Bing") },
    { label: "Llegan desde un asistente", value: cur.aiVisits, note: cur.aiVisits == null ? "Sin datos de GA4" : share(cur.aiVisits, "ChatGPT, Perplexity…") },
    { label: "Visitas totales", value: cur.visits, note: "Google, Bing, IA, Telegram, directo…" },
    { label: "Van a la tienda", value: cur.clicks, note: cur.visits ? `${pct(cur.clicks / cur.visits)} de las visitas` : "", orange: true },
    { label: "Compran (Awin)", value: awin ? cur.sales : null, note: awin ? `${eur(cur.earned)} de comisión${cur.clicks ? ` · ${pct(cur.sales / cur.clicks)} de los clics` : ""}` : "Sin cuenta de Awin conectada" },
  ];
  return (
    <ol className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
      {steps.map((s, i) => (
        <li key={s.label} className={`flex flex-col gap-1 rounded-lg border p-4 ${s.value == null ? "border-dashed border-neutral-300 dark:border-neutral-700" : "border-neutral-200 bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900"}`}>
          <span className="text-xs font-medium text-neutral-500">{i >= 1 && i <= 3 ? "Entrada" : `Paso ${i < 1 ? 1 : i - 1}`}</span>
          <span className="text-sm">{s.label}</span>
          <span className="text-2xl font-bold tabular-nums">{s.value == null ? "—" : n(s.value)}</span>
          <span className={`h-1.5 rounded-full ${s.value == null ? "bg-transparent" : s.orange ? "bg-orange-700 dark:bg-orange-400" : "bg-blue-700 dark:bg-blue-400"}`} />
          <span className="text-xs text-neutral-500">{s.note}</span>
        </li>
      ))}
    </ol>
  );
}

type Series = { key: "visits" | "clicks" | "aiVisits" | "liveReads"; label: string; bar: string };
const VISITS: Series = { key: "visits", label: "Visitas", bar: "bg-blue-300 dark:bg-blue-800" };
const CLICKS: Series = { key: "clicks", label: "Clics a tiendas", bar: "bg-orange-700 dark:bg-orange-400" };
const AI_VISITS: Series = { key: "aiVisits", label: "Visitas desde IA", bar: "bg-blue-300 dark:bg-blue-800" };
const LIVE: Series = { key: "liveReads", label: "Lecturas en directo", bar: "bg-orange-700 dark:bg-orange-400" };

function Legend({ a, b, aNote = "" }: { a: Series; b: Series; aNote?: string }) {
  return (
    <>
      <span className="flex items-center gap-1.5 text-sm"><span aria-hidden="true" className={`size-2.5 rounded-sm ${a.bar}`} />{a.label}{aNote}</span>
      <span className="flex items-center gap-1.5 text-sm"><span aria-hidden="true" className={`size-2.5 rounded-sm ${b.bar}`} />{b.label}</span>
    </>
  );
}

// Two series per day side by side (the second as a share of the first in the tooltip)
function DailyChart({ daily, a = VISITS, b = CLICKS }: { daily: Stats["daily"]; a?: Series; b?: Series }) {
  const top = Math.max(10, ...daily.flatMap((d) => [d[a.key], d[b.key]]));
  const step = Math.max(1, Math.ceil(daily.length / 6));
  return (
    <div>
      <div className="flex h-56 items-end gap-0.5 border-b border-neutral-300 dark:border-neutral-700" role="img" aria-label="Visitas y clics a tiendas por día">
        {daily.map((d, i) => (
          // hover/focus tooltip with the day's numbers; it opens towards the middle so the edge days stay on screen
          <div key={d.day} tabIndex={0} aria-label={`${fmtDay(d.day)}: ${n(d[a.key])} ${a.label.toLowerCase()}, ${n(d[b.key])} ${b.label.toLowerCase()}`} className="group relative flex h-full flex-1 items-end gap-px outline-none">
            <span className={`block flex-1 rounded-t-sm transition-opacity group-hover:opacity-80 group-focus:opacity-80 ${a.bar}`} style={{ height: `${(d[a.key] / top) * 100}%` }} />
            <span className={`block flex-1 rounded-t-sm transition-opacity group-hover:opacity-80 group-focus:opacity-80 ${b.bar}`} style={{ height: `${(d[b.key] / top) * 100}%` }} />
            <div className={`pointer-events-none absolute top-0 z-10 hidden w-48 flex-col gap-1 rounded-md border border-neutral-200 bg-white px-3 py-2 text-xs shadow-md group-hover:flex group-focus:flex dark:border-neutral-700 dark:bg-neutral-900 ${i < daily.length / 2 ? "left-full ml-2" : "right-full mr-2"}`}>
              <span className="font-semibold">{weekday(d.day)}, {fmtDay(d.day)}</span>
              <span className="flex items-center gap-2"><span aria-hidden="true" className={`size-2.5 rounded-sm ${a.bar}`} /><span className="flex-1">{a.label}</span><span className="tabular-nums">{n(d[a.key])}</span></span>
              <span className="flex items-center gap-2"><span aria-hidden="true" className={`size-2.5 rounded-sm ${b.bar}`} /><span className="flex-1">{b.label}</span><span className="tabular-nums">{n(d[b.key])}</span></span>
              {a.key === "visits" && d.visits > 0 && <span className="text-neutral-500">{pct(d.clicks / d.visits)} de las visitas va a la tienda</span>}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-xs text-neutral-500">
        {daily.filter((_, i) => i % step === 0).map((d) => <span key={d.day}>{fmtDay(d.day)}</span>)}
      </div>
    </div>
  );
}

const GUIDE: Record<string, [string, string]> = {
  published: ["Publicada", "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200"],
  scheduled: ["Programada", "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200"],
  rejected: ["Cancelada", "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"],
  none: ["Sin guía", "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300"],
};

const th = "px-3 py-2 font-semibold";
const td = "px-3 py-2 text-right tabular-nums";

// Two tabs: General (Google + our clicks + guides + AI cost, the team's view) and Clics por medio (scoped to the clients
// the user can see). A viewer only gets the second.
function Tabs({ tab, general }: { tab: "general" | "clics"; general: boolean }) {
  const tabs = [{ id: "general", label: "General", href: "/panel/estadisticas", show: general }, { id: "clics", label: "Clics por medio", href: "/panel/estadisticas?tab=clics", show: true }];
  return (
    <nav aria-label="Secciones de estadísticas" className="flex gap-1 border-b border-neutral-200 dark:border-neutral-800">
      {tabs.filter((t) => t.show).map((t) => (
        <Link key={t.id} href={t.href} aria-current={tab === t.id ? "page" : undefined}
          className={`-mb-px flex min-h-11 items-center border-b-2 px-4 text-sm font-medium ${tab === t.id ? "border-blue-700 text-blue-800 dark:border-blue-400 dark:text-blue-300" : "border-transparent text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"}`}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

// Clicks to stores, Awin sales and commission per origin or arrival channel; the bar is the clicks, relative to the top row
function OriginTable({ id, title, note, rows, labels, awin }: { id: string; title: string; note: string; rows: OriginRow[]; labels: Record<string, string>; awin: boolean }) {
  const top = Math.max(1, ...rows.map((r) => r.clicks));
  const th = "px-3 py-2 font-medium";
  return (
    <section aria-labelledby={id} className="min-w-0 flex-[1_1_420px] overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <h2 id={id} className="font-semibold">{title}</h2>
        <p className="text-xs text-neutral-500">{note}</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-neutral-500">Sin clics ni ventas en este periodo.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500 dark:bg-neutral-900">
              <tr><th className={`${th} pl-5`}>{title.startsWith("Por canal") ? "Canal" : "Origen"}</th><th className={th}>Clics</th><th className={`${th} text-right`}>Ventas</th><th className={`${th} pr-5 text-right`}>Comisión</th></tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {rows.map((r) => (
                <tr key={r.key}>
                  <th scope="row" className="px-3 py-2.5 pl-5 text-left font-medium whitespace-nowrap">{labels[r.key] ?? r.key}</th>
                  <td className="w-full px-3 py-2.5">
                    <span className="flex items-center gap-3">
                      <span className="h-2 min-w-12 flex-1 rounded-full bg-neutral-100 dark:bg-neutral-800"><span className="block h-2 rounded-full bg-orange-700 dark:bg-orange-400" style={{ width: `${(r.clicks / top) * 100}%` }} /></span>
                      <span className="w-12 text-right tabular-nums">{n(r.clicks)}</span>
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{awin ? n(r.sales) : "—"}</td>
                  <td className="px-3 py-2.5 pr-5 text-right font-semibold tabular-nums whitespace-nowrap">{awin && r.earned ? eur(r.earned) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

// The «Clics a tiendas» card opens the clicks one by one for the same period (Ayer: that day only)
function clicksHref(days: number): string {
  if (days !== 1) return `/panel/estadisticas?tab=clics&days=${days === 7 ? 7 : 30}#click-log`;
  const yesterday = new Date(Date.parse(`${madridToday().iso}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return `/panel/estadisticas?tab=clics&days=7&dia=${yesterday}#click-log`;
}

const STATUS_LABEL: Record<string, string> = { pending: "Pendiente", approved: "Aprobada", declined: "Rechazada", deleted: "Borrada", bonus: "Bonus" };
const money = (v: number, currency: string) => v.toLocaleString("es-ES", { style: "currency", currency: /^[A-Z]{3}$/.test(currency) ? currency : "EUR" });
const saleTime = (d: Date) => new Date(d).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

// The click's page as a link: a CuponLab path opens on the site; another site's host is shown as it is
function PageCell({ page }: { page: string }) {
  if (!page) return <>—</>;
  if (page.startsWith("ext:")) return <>{page.slice(4)}</>;
  return <a href={`${siteUrl()}${page}`} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline dark:text-blue-400">{page}</a>;
}

// "https://www.mediamarkt.es/es/product/_tv-samsung-123.html" → "mediamarkt.es/es/product/_tv-samsung-123.html", linked
function DestinationCell({ url }: { url: string }) {
  if (!URL.canParse(url)) return <>—</>;
  const u = new URL(url);
  const label = `${u.hostname.replace(/^www\./, "")}${u.pathname === "/" ? "" : u.pathname}`;
  return <a href={u.href} target="_blank" rel="noopener noreferrer" title={u.href} className="text-blue-700 hover:underline dark:text-blue-400">{label}</a>;
}

// Every sale of the period, newest first: what was clicked, on which page and to which store page, how the reader
// arrived, and what it earned
function SalesTable({ sales, awin }: { sales: SaleRow[]; awin: boolean }) {
  const th = "px-3 py-2 font-medium";
  const td = "px-3 py-2.5 align-top";
  return (
    <section aria-labelledby="sales" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <h2 id="sales" className="font-semibold">Ventas una a una</h2>
        <p className="text-xs text-neutral-500">
          Cada venta de Awin del periodo: el cupón en el que se hizo clic (Awin no dice qué producto se compró), la página de CuponLab donde se pulsó,
          la página de la tienda a la que llevó, dónde se pulsó y cómo llegó el lector. La página es la del último clic en ese cupón antes de la venta.
          Las rechazadas salen tachadas y no cuentan en la comisión.
        </p>
      </div>
      {!awin ? (
        <p className="px-5 py-6 text-sm text-neutral-500">Sin cuenta de Awin conectada.</p>
      ) : sales.length === 0 ? (
        <p className="px-5 py-6 text-sm text-neutral-500">Sin ventas en este periodo.</p>
      ) : (
        <>
          <table className="w-full table-fixed text-sm">
            <colgroup>
              <col className="w-[14%]" /><col className="w-[26%]" /><col className="w-[32%]" /><col className="w-[14%]" /><col className="w-[14%]" />
            </colgroup>
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500 dark:bg-neutral-900">
              <tr>
                <th className={`${th} pl-5`}>Fecha</th><th className={th}>Tienda y cupón</th><th className={th}>Página del clic → tienda</th>
                <th className={th}>Origen y canal</th><th className={`${th} pr-5 text-right`}>Comisión</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {sales.map((r) => {
                const out = r.status === "declined" || r.status === "deleted";
                return (
                  <tr key={r.id} className={out ? "text-neutral-400 line-through" : undefined}>
                    <td className={`${td} pl-5 tabular-nums`}>{saleTime(r.at)}<span className="block text-xs text-neutral-500">{STATUS_LABEL[r.status] ?? r.status}</span></td>
                    <td className={`${td} break-words`}>
                      <span className="font-medium">{r.storeSlug ? <Link href={`/panel/stores/${r.storeSlug}`} className="hover:underline">{r.store}</Link> : "—"}</span>
                      {r.client && r.client !== SITE_CLIENT_SLUG ? <span className="text-xs text-neutral-500"> · {r.client}</span> : null}
                      <span className="block">{r.coupon || (r.couponId ? `Cupón ${r.couponId}` : "—")}</span>
                      {r.code ? <span className="block text-xs text-neutral-500">Código {r.code}</span> : null}
                    </td>
                    <td className={`${td} break-all`}>
                      <PageCell page={r.page} />
                      <span className="block text-xs text-neutral-500">→ <DestinationCell url={r.destination} /></span>
                    </td>
                    <td className={`${td} break-words`}>{SOURCE_LABEL[r.source] ?? r.source}<span className="block text-xs text-neutral-500">{CHANNEL_LABEL[r.channel] ?? r.channel}</span></td>
                    <td className={`${td} pr-5 text-right tabular-nums`}>
                      <span className="font-semibold">{money(r.amount, r.currency)}</span>
                      <span className="block text-xs text-neutral-500">{r.saleAmount ? `de ${money(r.saleAmount, r.currency)}` : ""}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {sales.length >= 200 && <p className="px-5 py-3 text-xs text-neutral-500">Se muestran las 200 más recientes.</p>}
        </>
      )}
    </section>
  );
}

export default async function StatsPage({ searchParams }: PageProps<"/panel/estadisticas">) {
  const user = await requireUser();
  await io();
  const sp = await searchParams;
  const general = canEdit(user);
  if (!general || sp.tab === "clics") {
    return (
      <div className="space-y-6">
        <PageHeader title="Estadísticas" eyebrow="Clics en los botones de cupón, por medio" />
        <Tabs tab="clics" general={general} />
        <ClicksTab user={user} sp={sp} />
      </div>
    );
  }
  const days = rangeOf(sp.dias);
  const s = await loadStats(days);

  return (
    <div className="space-y-6">
      <PageHeader title="Estadísticas" eyebrow="Google, Bing, los asistentes de IA y los clics a tiendas en un solo sitio">
        <nav aria-label="Periodo" className="flex gap-1 rounded-lg bg-neutral-100 p-1 dark:bg-neutral-900">
          {STATS_RANGES.map((d) => (
            <Link key={d} href={`/panel/estadisticas?dias=${d}`} aria-current={d === days ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${d === days ? "bg-white shadow-sm dark:bg-neutral-800" : "text-neutral-500"}`}>{rangeLabel(d)}</Link>
          ))}
        </nav>
      </PageHeader>
      <Tabs tab="general" general />
      <p className="text-sm text-neutral-500">
        {days === 1 ? <>Ayer, {fmtDay(s.range.end)}, comparado con el día anterior.</> : <>Del {fmtDay(s.range.start)} al {fmtDay(s.range.end)}, comparado con los {days} días anteriores.</>}
        {days === 1 && " Search Console tarda 2–3 días en tener completo un día: lo de Google de ayer saldrá bajo o vacío hasta entonces."}
      </p>

      <div className="flex flex-wrap gap-2">
        <SourcePill label="Search Console" s={s.sources.search} />
        <SourcePill label="Google Analytics 4" s={s.sources.ga4} />
        <SourcePill label="Bing Webmaster" s={s.sources.bing} />
        <SourcePill label="Bots de IA" s={s.sources.bots} />
        <SourcePill label="Servidor MCP" s={s.sources.mcp} />
        <SourcePill label="Clics propios" s={{ ok: true, note: "en directo" }} />
        <SourcePill label="Comisiones de Awin" s={s.sources.awin} />
      </div>

      <section aria-label="Indicadores" className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        <Kpi label="Impresiones en Google" value={s.sources.search.ok ? n(s.cur.impressions) : "—"} cur={s.cur.impressions} prev={s.prev.impressions} src="Search Console" />
        <Kpi label="Clics desde Google" value={s.sources.search.ok ? n(s.cur.gClicks) : "—"} cur={s.cur.gClicks} prev={s.prev.gClicks} src="Search Console" />
        <Kpi label="Posición media" value={pos(s.cur.position)} cur={s.cur.position} prev={s.prev.position} src="Search Console" lowerIsBetter />
        <Kpi label="Impresiones en Bing" value={s.cur.bImpressions == null ? "—" : n(s.cur.bImpressions)} cur={s.cur.bImpressions} prev={s.prev.bImpressions} src="Bing Webmaster" />
        <Kpi label="Visitas a la web" value={s.cur.visits == null ? "—" : n(s.cur.visits)} cur={s.cur.visits} prev={s.prev.visits} src="GA4" />
        <Kpi label="Visitas desde IA" value={s.cur.aiVisits == null ? "—" : n(s.cur.aiVisits)} cur={s.cur.aiVisits} prev={s.prev.aiVisits} src="GA4" />
        <Kpi label="Lecturas en directo" value={s.cur.liveReads == null ? "—" : n(s.cur.liveReads)} cur={s.cur.liveReads} prev={s.prev.liveReads} src="ChatGPT-User y otros" />
        <Kpi label="Consultas al MCP" value={s.cur.mcpCalls == null ? "—" : n(s.cur.mcpCalls)} cur={s.cur.mcpCalls} prev={s.prev.mcpCalls} src="/mcp" />
        <Kpi label="Clics a tiendas" value={n(s.cur.clicks)} cur={s.cur.clicks} prev={s.prev.clicks} src="Ver uno a uno" href={clicksHref(days)} />
        <Kpi label="Códigos copiados" value={n(s.cur.copies)} cur={s.cur.copies} prev={s.prev.copies} src="Copiar código" />
        <Kpi label="Comisiones" value={eur(s.cur.earned)} cur={s.cur.earned} prev={s.prev.earned} src="Awin" />
      </section>

      <section className={`${cardCls} space-y-4`} aria-labelledby="funnel">
        <h2 id="funnel" className="font-semibold">Del buscador o el asistente a la tienda</h2>
        <Funnel cur={s.cur} awin={s.sources.awin.ok} />
      </section>

      <section className={`${cardCls} space-y-4`} aria-labelledby="daily">
        <div className="flex flex-wrap items-center gap-4">
          <h2 id="daily" className="font-semibold">Visitas y clics a tiendas por día</h2>
          <Legend a={VISITS} b={CLICKS} aNote=" (GA4)" />
        </div>
        <DailyChart daily={s.daily} />
      </section>

      <section aria-labelledby="sales-origin" className="space-y-3">
        <div>
          <h2 id="sales-origin" className="text-lg font-bold">De dónde vienen los clics y las ventas</h2>
          <p className="text-sm text-neutral-500">
            El canal es cómo llegó el lector a CuponLab (Google, Bing, ChatGPT…); el origen, dónde hizo clic dentro de CuponLab o desde qué asistente vía MCP.
            Los dos van al final del clickref en todas las redes. Las ventas y la comisión son solo las de Awin por ahora.
            «Sin canal» son los clics y ventas de antes de medir el canal, recargas de página y las páginas de los medios.
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-6">
          <OriginTable id="by-channel" title="Por canal de llegada" note="Clics a tiendas y ventas según por dónde entró el lector" rows={s.channels} labels={CHANNEL_LABEL} awin={s.sources.awin.ok} />
          <OriginTable id="by-origin" title="Por origen del clic" note="Clics a tiendas y ventas según dónde se pulsó el botón" rows={s.origins} labels={SOURCE_LABEL} awin={s.sources.awin.ok} />
        </div>
        <SalesTable sales={s.sales} awin={s.sources.awin.ok} />
      </section>

      <section aria-labelledby="engines" className="space-y-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 id="engines" className="text-lg font-bold">Google y Bing</h2>
          <span className="text-sm text-neutral-500">ChatGPT y Copilot buscan en Bing: subir en Bing es subir en ChatGPT</span>
        </div>
        <Engines s={s} />
        <section aria-labelledby="queries" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
            <h3 id="queries" className="font-semibold">Búsquedas en Google y Bing</h3>
            <span className="text-xs text-neutral-500">La misma búsqueda en los dos buscadores; Bing, por semanas</span>
          </div>
          {s.queries.length === 0 ? (
            <>
              <p className="flex flex-wrap items-center gap-2 border-b border-neutral-200 px-5 py-2 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400">
                <span className={NEAR_CLS}>{NEAR_LABEL}</span>
                Las filas en amarillo salen entre la posición 8 y la 30 (final de la 1.ª página a la 3.ª): con una guía de tienda pueden subir a la primera página.
              </p>
              <p className="px-5 py-6 text-sm text-neutral-500">{s.sources.search.ok || s.sources.bing.ok ? "Ni Google ni Bing muestran todavía la web en búsquedas de este periodo." : "Sin datos de Search Console ni de Bing."}</p>
            </>
          ) : (
            <QueriesTable queries={s.queries} />
          )}
        </section>
      </section>

      <section aria-labelledby="ai" className="space-y-4">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 id="ai" className="text-lg font-bold">Asistentes de IA</h2>
          <span className="text-sm text-neutral-500">Quién nos manda visitas, quién lee la web y qué piden al MCP</span>
        </div>
        <div className="flex flex-wrap items-stretch gap-4">
          <Assistants s={s} />
          <div className={`${cardCls} min-w-0 flex-[2_1_460px] space-y-4`}>
            <div className="flex flex-wrap items-center gap-4">
              <h3 className="font-semibold">Por día</h3>
              <Legend a={AI_VISITS} b={LIVE} />
            </div>
            <DailyChart daily={s.daily} a={AI_VISITS} b={LIVE} />
          </div>
        </div>
        <Bots s={s} />
        <div className="flex flex-wrap items-start gap-4">
          <Mcp s={s} />
          <div className="min-w-0 flex-[1_1_380px]"><CopilotLink /></div>
        </div>
      </section>

      <section aria-labelledby="stores" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
          <h2 id="stores" className="font-semibold">Páginas de tienda</h2>
          <span className="text-xs text-neutral-500">Google, visitas y clics de cada /tiendas/…, con el estado de su guía</span>
        </div>
        {s.stores.length === 0 ? <p className="px-5 py-6 text-sm text-neutral-500">Sin actividad en las páginas de tienda en este periodo.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="bg-neutral-50 text-left text-xs text-neutral-500 dark:bg-neutral-900">
                <tr><th className={`${th} pl-5`}>Tienda</th><th className={th}>Guía SEO</th><th className={`${th} text-right`}>Impresiones</th><th className={`${th} text-right`}>Posición</th><th className={`${th} text-right`}>Visitas</th><th className={`${th} text-right`}>Clics a tienda</th><th className={`${th} text-right`}>% de visitas</th><th className={`${th} pr-5 text-right`}>Comisión</th></tr>
              </thead>
              <tbody>
                {s.stores.map((r) => (
                  <tr key={r.slug} className="border-t border-neutral-100 dark:border-neutral-800">
                    <td className="px-3 py-2 pl-5 font-medium"><a href={`${siteUrl()}/tiendas/${r.slug}`} className="hover:underline">{r.name}</a></td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${GUIDE[r.guide][1]}`}>{GUIDE[r.guide][0]}</span></td>
                    <td className={td}>{n(r.impressions)}</td><td className={td}>{pos(r.position)}</td><td className={td}>{n(r.visits)}</td><td className={td}>{n(r.clicks)}</td>
                    <td className={`${td} text-neutral-500`}>{r.visits ? pct(r.clicks / r.visits) : "—"}</td>
                    <td className={`${td} pr-5 font-semibold`}>{r.earned ? eur(r.earned) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-6">
        <section className={`${cardCls} space-y-3`} aria-labelledby="guides">
          <div className="flex items-baseline justify-between"><h2 id="guides" className="font-semibold">Guías SEO automáticas</h2><Link href="/panel/guias" className="text-sm text-blue-700 hover:underline dark:text-blue-400">Ver guías</Link></div>
          <div className="grid grid-cols-2 gap-3">
            <div><p className="text-2xl font-bold">{s.guides.published}</p><p className="text-sm text-neutral-500">Publicadas</p></div>
            <div><p className="text-2xl font-bold">{s.guides.scheduled}</p><p className="text-sm text-neutral-500">Programadas</p></div>
          </div>
          {s.guides.next && <p className="text-sm">Próxima: {s.guides.next.name}, el {s.guides.next.at.toLocaleString("es-ES", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" })}.</p>}
        </section>
        <section className={`${cardCls} space-y-3`} aria-labelledby="money">
          <h2 id="money" className="font-semibold">Ingresos y costes</h2>
          <div className="grid grid-cols-2 gap-3">
            <div><p className="text-2xl font-bold tabular-nums">{eur(s.cur.earned)}</p><p className="text-sm text-neutral-500">Comisiones (Awin) · {eur(s.approved)} aprobadas</p></div>
            <div><p className="text-2xl font-bold tabular-nums">{s.aiCost.toLocaleString("es-ES", { style: "currency", currency: "USD" })}</p><p className="text-sm text-neutral-500">Coste de IA en el periodo</p></div>
          </div>
          <p className="text-sm text-neutral-500">Solo cuentan las ventas cuyo clickref es nuestro (<code>cuponlab-…</code> o el de un cliente): las de Runnea en la misma cuenta no se suman. Incluye las pendientes; las rechazadas no. Se actualiza cada 6 horas.</p>
        </section>
      </div>

      <p className="text-xs text-neutral-500">Search Console y Bing llegan con 2–3 días de retraso, y Bing da las búsquedas por semanas. GA4 solo cuenta a quien acepta las cookies de analítica, y algunas apps de IA no dicen de dónde viene la visita. Los clics a tiendas son los de /go/…, sin bots. Los bots se cuentan sin guardar IP.</p>
    </div>
  );
}
