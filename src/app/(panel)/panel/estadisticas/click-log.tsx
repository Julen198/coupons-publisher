import Link from "next/link";
import { siteUrl } from "@/lib/site-text";
import { SOURCE_LABEL } from "@/lib/click-signals";
import { CHANNEL_LABEL, channelOrSource } from "@/lib/channel";
import { CLICK_LOG_LIMIT, type ClickLogRow } from "@/lib/clicks";

// From this many clicks out in one day, one browser is more likely a robot or a test than a reader
export const MANY_FROM_ONE_BROWSER = 5;

const KIND_LABEL: Record<string, string> = { go: "Con tracking", untracked: "Sin tracking" };

// "2026-12-01 18:04:12" → "1 dic 18:04:12"
function clickTime(at: string) {
  const [d, t] = at.split(" ");
  const [, m, day] = d.split("-").map(Number);
  const months = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
  return `${day} ${months[m - 1] ?? ""} ${t}`;
}

// The page the button was on: a CuponLab path opens on the site; another site shows its host; none = the browser sent no page
function PageCell({ page }: { page: string }) {
  if (!page) return <span className="text-neutral-500">Sin página</span>;
  if (page.startsWith("ext:")) return <>Otra web: {page.slice(4)}</>;
  return <a href={`${siteUrl()}${page}`} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline dark:text-blue-400">{page}</a>;
}

// Every click out to a store of the period (or of one day), newest first: when, which medio, store and coupon, the page
// it was made on, its origin and channel, and how many clicks the same browser made that day
export function ClickLog({ rows, total, scope }: { rows: ClickLogRow[]; total: number; scope: string }) {
  const th = "px-3 py-2 font-medium";
  const td = "px-3 py-2.5 align-top";
  const suspicious = rows.filter((r) => r.sameBrowser >= MANY_FROM_ONE_BROWSER).length;
  return (
    <section aria-labelledby="click-log" className="overflow-hidden rounded-lg border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-5 py-3 dark:border-neutral-800">
        <h2 id="click-log" className="font-semibold">Clics uno a uno</h2>
        <p className="text-xs text-neutral-500">
          {total.toLocaleString("es-ES")} clics a tiendas {scope}. «Mismo navegador» cuenta los clics a tiendas de ese navegador ese día
          (sin guardar IP ni nada que identifique a nadie): un número alto suele ser un robot o alguien probando, no lectores distintos.
          {suspicious > 0 && ` ${suspicious.toLocaleString("es-ES")} de los de abajo vienen de un navegador con ${MANY_FROM_ONE_BROWSER} clics o más.`}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-sm text-neutral-500">Sin clics a tiendas.</p>
      ) : (
        <>
          <table className="w-full table-fixed text-sm">
            <colgroup>
              <col className="w-[16%]" /><col className="w-[28%]" /><col className="w-[26%]" /><col className="w-[18%]" /><col className="w-[12%]" />
            </colgroup>
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500 dark:bg-neutral-900">
              <tr>
                <th className={`${th} pl-5`}>Hora</th><th className={th}>Tienda y cupón</th><th className={th}>Página del clic</th>
                <th className={th}>Origen y canal</th><th className={`${th} pr-5 text-right`}>Mismo navegador</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {rows.map((r) => {
                const many = r.sameBrowser >= MANY_FROM_ONE_BROWSER;
                const channel = channelOrSource(r.channel, r.source);
                return (
                  <tr key={r.id} className={many ? "bg-amber-50 dark:bg-amber-950/40" : undefined}>
                    <td className={`${td} pl-5 tabular-nums`}>{clickTime(r.at)}<span className="block text-xs text-neutral-500">{KIND_LABEL[r.kind] ?? r.kind}</span></td>
                    <td className={`${td} break-words`}>
                      <span className="font-medium"><Link href={`/panel/stores/${r.storeSlug}`} className="hover:underline">{r.store}</Link></span>
                      <span className="text-xs text-neutral-500"> · {r.client}</span>
                      <span className="block">{r.coupon ? <Link href={`/panel/coupons?edit=${r.couponId}`} className="hover:underline">{r.coupon}</Link> : `Cupón ${r.couponId}`}</span>
                    </td>
                    <td className={`${td} break-all`}><PageCell page={r.ref} /></td>
                    <td className={`${td} break-words`}>
                      {SOURCE_LABEL[r.source] ?? r.source}
                      <span className="block text-xs text-neutral-500">{CHANNEL_LABEL[channel] ?? (channel || "Canal desconocido")}</span>
                    </td>
                    <td className={`${td} pr-5 text-right tabular-nums ${many ? "font-semibold text-amber-800 dark:text-amber-300" : ""}`}>{r.sameBrowser}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {total > rows.length && <p className="px-5 py-3 text-xs text-neutral-500">Se muestran los {CLICK_LOG_LIMIT} más recientes. Elige un día o una tienda para ver el resto.</p>}
        </>
      )}
    </section>
  );
}
