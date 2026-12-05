"use client";

import Link from "next/link";
import { useState } from "react";
import { euros } from "@/lib/feed-deals";
import { STATE_LABEL, type CatalogState } from "@/lib/feed-catalog";
import { StateChip } from "./state-chip";

// Panel → Chollos: every followed product, filtered and sorted in the browser (a few hundred rows). Click a header to
// sort by it (a second click flips the order); PAGE rows a page.
export interface CatalogRow {
  id: string;
  name: string;
  image: string;
  store: string;
  line: string;
  since: string; // «precio de hoy» / «desde el 01/12/2026»
  pvp: number | null;
  price: number;
  pvpPct: number;
  saved: number;
  min30: number | null;
  tracked: boolean;
  dropPct: number;
  spark: string; // SVG path, 140×32; "" without history
  sparkLabel: string;
  state: CatalogState;
}

type Key = "name" | "pvp" | "price" | "pvpPct" | "min30" | "state";
type Dir = "asc" | "desc";
const PAGE = 25;
const STATES = Object.keys(STATE_LABEL) as CatalogState[];
const MIN_PCTS = [15, 30, 40, 50];
const COLS: { key: Key; label: string; cls: string; first: Dir }[] = [
  { key: "name", label: "Producto", cls: "pl-4 text-left", first: "asc" },
  { key: "pvp", label: "PVP", cls: "text-right", first: "desc" },
  { key: "price", label: "Precio actual", cls: "text-right", first: "asc" },
  { key: "pvpPct", label: "Dto. vs. PVP", cls: "text-right", first: "desc" },
  { key: "min30", label: "Mín. 30 días antes", cls: "text-right", first: "asc" },
  { key: "state", label: "Estado", cls: "text-left", first: "asc" },
];
const th = "px-3 py-2.5 font-semibold whitespace-nowrap";
const field = "min-h-10 rounded-md border border-neutral-300 bg-white px-3 text-sm dark:border-neutral-700 dark:bg-neutral-900";
const label = "flex flex-col gap-1 text-xs font-medium text-neutral-600 dark:text-neutral-400";

// A missing value (no PVP, no history) always goes last, whichever way
function sortRows(rows: CatalogRow[], key: Key, dir: Dir): CatalogRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return rows.toSorted((a, b) => {
    if (key === "name") return sign * a.name.localeCompare(b.name, "es");
    if (key === "state") return sign * STATES.indexOf(a.state) - sign * STATES.indexOf(b.state) || b.pvpPct - a.pvpPct;
    const x = a[key], y = b[key];
    if (x === null || y === null) return x === null && y === null ? 0 : x === null ? 1 : -1;
    return sign * (x - y) || b.saved - a.saved;
  });
}

const pctTone = (p: number) =>
  p >= 40 ? "bg-green-700 text-white dark:bg-green-600" : p >= 15 ? "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200" : "text-neutral-700 dark:text-neutral-300";

export function CatalogTable({ rows, lines }: { rows: CatalogRow[]; lines: Record<string, string[]> }) {
  const [q, setQ] = useState("");
  const [store, setStore] = useState("");
  const [line, setLine] = useState("");
  const [state, setState] = useState<CatalogState | "">("");
  const [minPct, setMinPct] = useState(0);
  const [maxPrice, setMaxPrice] = useState("");
  const [sort, setSort] = useState<{ key: Key; dir: Dir }>({ key: "pvpPct", dir: "desc" });
  const [page, setPage] = useState(1);

  const stores = Object.keys(lines).toSorted((a, b) => a.localeCompare(b, "es"));
  const lineOptions = store ? lines[store] ?? [] : stores.flatMap((s) => lines[s]);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cap = Number(maxPrice.replace(",", "."));
  const filtered = rows.filter((r) =>
    (!store || r.store === store) && (!line || r.line === line) && (!state || r.state === state) && r.pvpPct >= minPct &&
    (!cap || r.price <= cap) && words.every((w) => r.name.toLowerCase().includes(w)));
  const sorted = sortRows(filtered, sort.key, sort.dir);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  const current = Math.min(page, pages);
  const from = (current - 1) * PAGE;
  const visible = sorted.slice(from, from + PAGE);
  const active = Boolean(q || store || line || state || minPct || maxPrice);
  // any filter change starts again from the first page
  const set = <T,>(fn: (v: T) => void) => (v: T) => { fn(v); setPage(1); };
  const clear = () => { setQ(""); setStore(""); setLine(""); setState(""); setMinPct(0); setMaxPrice(""); setPage(1); };
  const by = (c: (typeof COLS)[number]) => {
    setSort((s) => (s.key === c.key ? { key: c.key, dir: s.dir === "asc" ? "desc" : "asc" } : { key: c.key, dir: c.first }));
    setPage(1);
  };

  return (
    <section aria-label="Productos" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div role="search" className="flex flex-wrap items-end gap-3 border-b border-neutral-200 bg-neutral-50 px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900">
        <label className={`${label} min-w-48 flex-1`}>Buscar
          <input type="search" value={q} onChange={(e) => set(setQ)(e.target.value)} placeholder="Nombre del producto" className={field} />
        </label>
        <label className={label}>Tienda
          <select value={store} onChange={(e) => { set(setStore)(e.target.value); setLine(""); }} className={field}>
            <option value="">Todas</option>
            {stores.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className={label}>Línea
          <select value={line} onChange={(e) => set(setLine)(e.target.value)} className={field}>
            <option value="">Todas</option>
            {lineOptions.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className={label}>Estado
          <select value={state} onChange={(e) => set(setState)(e.target.value as CatalogState | "")} className={field}>
            <option value="">Todos</option>
            {STATES.map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
          </select>
        </label>
        <label className={label}>Dto. vs. PVP
          <select value={minPct} onChange={(e) => set(setMinPct)(Number(e.target.value))} className={field}>
            <option value={0}>Cualquiera</option>
            {MIN_PCTS.map((p) => <option key={p} value={p}>−{p}% o más</option>)}
          </select>
        </label>
        <label className={label}>Precio máx. (€)
          <input type="number" inputMode="decimal" min={0} step={1} value={maxPrice} onChange={(e) => set(setMaxPrice)(e.target.value)} placeholder="Sin límite" className={`${field} w-32`} />
        </label>
        {active && <button type="button" onClick={clear} className="min-h-10 cursor-pointer px-2 text-sm font-medium text-blue-700 hover:underline dark:text-blue-400">Limpiar filtros</button>}
      </div>

      <p className="border-b border-neutral-200 px-4 py-2 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-400" aria-live="polite">
        {filtered.length === rows.length ? `${rows.length} productos` : `${filtered.length} de ${rows.length} productos`}
      </p>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[1040px] text-sm">
          <thead className="bg-neutral-50 text-left text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">
            <tr>
              {COLS.slice(0, 5).map((c) => <SortHeader key={c.key} c={c} sort={sort} onSort={by} />)}
              <th scope="col" className={th}>Últimos 90 días</th>
              <SortHeader c={COLS[5]} sort={sort} onSort={by} />
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id} className="border-t border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900/50">
                <td className="py-2.5 pr-3 pl-4">
                  <div className="flex items-center gap-3">
                    {r.image
                      // eslint-disable-next-line @next/next/no-img-element -- the store's own product picture, any host
                      ? <img src={r.image} alt="" width={44} height={44} loading="lazy" className="size-11 shrink-0 rounded-md border border-neutral-200 bg-white object-contain dark:border-neutral-800" />
                      : <span aria-hidden="true" className="size-11 shrink-0 rounded-md bg-neutral-100 dark:bg-neutral-800" />}
                    <div className="min-w-0">
                      <Link href={`/panel/chollos/${r.id}`} className="line-clamp-2 font-semibold text-blue-700 hover:underline dark:text-blue-400">{r.name}</Link>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400">{r.store} · {r.line} · {r.since}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-right text-neutral-500 tabular-nums">{r.pvp ? <s>{euros(r.pvp)}</s> : "—"}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  <span className="font-bold">{euros(r.price)}</span>
                  {r.dropPct > 0 && <span className="block text-xs text-neutral-600 dark:text-neutral-400">−{r.dropPct}% vs. mín. 30 días</span>}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {r.pvpPct ? (
                    <>
                      <span className={`inline-flex min-h-7 items-center rounded-md px-2 text-base font-bold ${pctTone(r.pvpPct)}`}>−{r.pvpPct}%</span>
                      <span className="block text-xs text-neutral-600 dark:text-neutral-400">ahorras {euros(r.saved)}</span>
                    </>
                  ) : <span className="text-xs text-neutral-500">{r.pvp ? "al PVP" : "sin PVP"}</span>}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">
                  {r.min30 ? euros(r.min30) : "—"}
                  {r.min30 !== null && !r.tracked && <span className="block text-xs text-neutral-500">aún sin 30 días</span>}
                </td>
                <td className="px-3 py-2.5">
                  {r.spark
                    ? <svg width="140" height="36" viewBox="-2 -2 144 40" role="img" aria-label={r.sparkLabel}>
                        <path d={r.spark} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="text-blue-700 dark:text-blue-400" />
                      </svg>
                    : <span className="text-xs text-neutral-500">aún sin historial</span>}
                </td>
                <td className="px-3 py-2.5"><StateChip state={r.state} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length > 0 && filtered.length === 0 && (
          <p className="p-6 text-center text-sm text-neutral-500">
            Ningún producto con estos filtros. <button type="button" onClick={clear} className="cursor-pointer font-medium text-blue-700 hover:underline dark:text-blue-400">Limpiar filtros</button>
          </p>
        )}
      </div>

      {pages > 1 && (
        <nav aria-label="Paginación" className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3 text-sm dark:border-neutral-800">
          <span className="text-neutral-600 dark:text-neutral-400">{from + 1}–{from + visible.length} de {sorted.length}</span>
          <div className="flex flex-wrap items-center gap-1">
            <PageButton label="← Anterior" disabled={current === 1} onClick={() => setPage(current - 1)} />
            {pageList(current, pages).map((n, i) => n === null
              ? <span key={`gap${i}`} aria-hidden="true" className="px-1 text-neutral-500">…</span>
              : <PageButton key={n} label={String(n)} active={n === current} onClick={() => setPage(n)} aria={`Página ${n}`} />)}
            <PageButton label="Siguiente →" disabled={current === pages} onClick={() => setPage(current + 1)} />
          </div>
        </nav>
      )}
    </section>
  );
}

function SortHeader({ c, sort, onSort }: { c: (typeof COLS)[number]; sort: { key: Key; dir: Dir }; onSort: (c: (typeof COLS)[number]) => void }) {
  const active = sort.key === c.key;
  return (
    <th scope="col" className={`${th} ${c.cls}`} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
      <button type="button" onClick={() => onSort(c)}
        className={`inline-flex min-h-8 cursor-pointer items-center gap-1 hover:text-neutral-900 dark:hover:text-neutral-100 ${active ? "text-neutral-900 dark:text-neutral-100" : ""}`}>
        {c.label}
        <span aria-hidden="true" className={active ? "" : "opacity-30"}>{active ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</span>
      </button>
    </th>
  );
}

// 1 … 4 5 6 … 12: the first, the last, and the pages around the current one
function pageList(current: number, pages: number): (number | null)[] {
  const keep = [...new Set([1, current - 1, current, current + 1, pages])].filter((n) => n >= 1 && n <= pages).toSorted((a, b) => a - b);
  return keep.flatMap((n, i) => (i && n - keep[i - 1] > 1 ? [null, n] : [n]));
}

function PageButton({ label, onClick, disabled = false, active = false, aria }: { label: string; onClick: () => void; disabled?: boolean; active?: boolean; aria?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={aria} aria-current={active ? "page" : undefined}
      className={`min-h-10 min-w-10 cursor-pointer rounded-md px-3 tabular-nums disabled:cursor-default disabled:opacity-40 ${active
        ? "bg-blue-700 font-semibold text-white dark:bg-blue-600"
        : "text-neutral-700 hover:bg-neutral-100 disabled:hover:bg-transparent dark:text-neutral-300 dark:hover:bg-neutral-800"}`}>
      {label}
    </button>
  );
}
