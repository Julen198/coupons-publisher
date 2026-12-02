import { io } from "next/cache";
import { sql } from "./db";
import { channelColumns, clickColumns, clickSourceColumn } from "./tracking-columns.ts";
import { anonReportsTable, anonVotesTable } from "./anon-votes.ts";
import { CLICK_RETENTION_DAYS, DEDUPE_SECONDS, retentionDays, type ClickKind } from "./click-signals.ts";

export interface ClickRow { id: number; name: string; slug: string; clicks: number }
export interface SourceClickRow { source: string; clicks: number }
export interface ChannelClickRow { channel: string; clicks: number }
export interface CouponClickRow { id: number; title: string; code: string; store_name: string; clicks: number }

export interface ClickStats {
  total: number; // clicks out to a store (go + untracked); copies are counted apart
  previous: number; // same-length period right before, for the trend
  byKind: Record<ClickKind, number>; // in the period: through a tracked link, "Copiar código", straight to the store untracked
  byDay: { day: string; clicks: number }[]; // every day in range, zero-filled
  byClient: ClickRow[];
  byStore: ClickRow[];
  bySource: SourceClickRow[]; // where the clicks were made (clicks.source; "" = unknown); empty until the column exists
  byChannel: ChannelClickRow[]; // how the readers reached CuponLab (clicks.channel; "" = unknown); empty until the column exists
  topCoupons: CouponClickRow[];
}

export const DEFAULT_RETENTION = String(CLICK_RETENTION_DAYS);

export async function clickRetention(): Promise<string> {
  await io();
  const [row] = await sql()<{ value: string }[]>`SELECT value FROM settings WHERE key = 'click_retention_days'`;
  return row?.value ?? DEFAULT_RETENTION;
}

// The retention cron (/api/clicks/cron): deletes clicks older than the window (never under 400 days, see retentionDays).
// Reading stats never deletes. Returns how many went.
export async function purgeOldClicks(): Promise<number> {
  const [row] = await sql()<{ value: string }[]>`SELECT value FROM settings WHERE key = 'click_retention_days'`;
  const keep = retentionDays(row?.value);
  if (keep === null) return 0;
  const res = await sql()`DELETE FROM clicks WHERE at < now() - ${keep} * interval '1 day'`;
  return res.count;
}

// Same daily cron: anonymous votes and expiry reports keep their per-day IP hash two days (the abuse limits look back
// 24 hours), then lose it
export async function forgetAnonVoteIps(): Promise<number> {
  const votes = await anonVotesTable.run(async (present) => {
    if (!present) return 0;
    const res = await sql()`UPDATE anon_votes SET ip_hash = '' WHERE ip_hash <> '' AND at < now() - interval '2 days'`;
    return res.count;
  });
  const reports = await anonReportsTable.run(async (present) => {
    if (!present) return 0;
    const res = await sql()`UPDATE anon_expiry_reports SET ip_hash = '' WHERE ip_hash <> '' AND at < now() - interval '2 days'`;
    return res.count;
  });
  return votes + reports;
}

export interface ClickEvent { clientId: number; storeId: number; couponId: number; kind: ClickKind; ref: string; source: string; channel: string; uaHash: string }

// One click row, unless the same browser (ua hash) already counted this coupon and kind in the last DEDUPE_SECONDS.
// Until the migration adds kind/ref/ua_hash, the old row (who, which store and coupon) without dedupe; copies and
// untracked clicks are not recorded then (they would read as tracked clicks).
// Until clicks.source exists, the row goes in without its origin; until clicks.channel exists, without its channel.
export async function recordClick(e: ClickEvent): Promise<"recorded" | "duplicate" | "skipped"> {
  return channelColumns.run((withChannel) => clickSourceColumn.run((withSource) => clickColumns.run(async (present) => {
    if (!present) {
      if (e.kind !== "go") return "skipped";
      await sql()`INSERT INTO clicks (client_id, store_id, coupon_id) VALUES (${e.clientId}, ${e.storeId}, ${e.couponId})`;
      return "recorded";
    }
    const s = sql();
    const rows = await s`
      INSERT INTO clicks (client_id, store_id, coupon_id, kind, ref, ua_hash ${withSource ? s`, source` : s``} ${withSource && withChannel ? s`, channel` : s``})
      SELECT ${e.clientId}::int, ${e.storeId}::int, ${e.couponId}::int, ${e.kind}::text, ${e.ref}::text, ${e.uaHash}::text
        ${withSource ? s`, ${e.source}::text` : s``} ${withSource && withChannel ? s`, ${e.channel}::text` : s``}
      WHERE NOT EXISTS (
        SELECT 1 FROM clicks WHERE coupon_id = ${e.couponId}::int AND ua_hash = ${e.uaHash}::text AND kind = ${e.kind}::text
          AND at > now() - ${DEDUPE_SECONDS} * interval '1 second')
      RETURNING id`;
    return rows.length ? "recorded" : "duplicate";
  })));
}

// Click stats for the last `days` full days + today, optionally for one client.
// `allowed` = client ids the viewer may see (null = all). Days are Madrid calendar days.
// `back` moves the whole period that many days into the past: days 1 + back 1 = yesterday only.
export async function clickStats(days: number, clientId?: number, allowed: number[] | null = null, storeId?: number, back = 0): Promise<ClickStats> {
  await io();
  const [stats, bySource, byChannel] = await Promise.all([
    clickColumns.run((present) => statsQuery(present, days, clientId, allowed, storeId, back)),
    clickSourceColumn.run((present) => (present ? sourceQuery(days, clientId, allowed, storeId, back) : Promise.resolve([]))),
    channelColumns.run((present) => (present ? channelQuery(days, clientId, allowed, storeId, back) : Promise.resolve([]))),
  ]);
  return { ...stats, bySource, byChannel };
}

// The period's start and last day (Madrid days) and the client (and store) filter, shared by the stats queries. A
// period moved `back` days ends that many days before today: the filter then also stops at its last day.
function rangeOf(days: number, clientId: number | undefined, allowed: number[] | null, storeId?: number, back = 0) {
  const s = sql();
  const lastDay = s`date_trunc('day', now() AT TIME ZONE 'Europe/Madrid') - ${back} * interval '1 day'`;
  const since = s`${lastDay} - ${days - 1} * interval '1 day'`;
  const upTo = back > 0 ? s`AND (k.at AT TIME ZONE 'Europe/Madrid') < ${lastDay} + interval '1 day'` : s``;
  const byClient = clientId
    ? s`AND k.client_id = ${clientId}`
    : allowed
      ? s`AND k.client_id = ANY(${allowed.length ? allowed : [0]}::int[])`
      : s``;
  const forClient = s`${storeId ? s`${byClient} AND k.store_id = ${storeId}` : byClient} ${upTo}`;
  return { s, since, lastDay, forClient };
}

// Clicks out to a store in the period by origin, most first (copies apart, as in the total)
async function sourceQuery(days: number, clientId: number | undefined, allowed: number[] | null, storeId?: number, back = 0): Promise<SourceClickRow[]> {
  const { s, since, forClient } = rangeOf(days, clientId, allowed, storeId, back);
  const rows = await s<SourceClickRow[]>`
    SELECT k.source, count(*)::int AS clicks FROM clicks k
    WHERE (k.at AT TIME ZONE 'Europe/Madrid') >= ${since} ${forClient} AND k.kind <> 'copy'
    GROUP BY k.source ORDER BY clicks DESC`;
  return rows.map((r) => ({ source: r.source, clicks: r.clicks }));
}

// Clicks out to a store in the period by the reader's arrival channel, most first
async function channelQuery(days: number, clientId: number | undefined, allowed: number[] | null, storeId?: number, back = 0): Promise<ChannelClickRow[]> {
  const { s, since, forClient } = rangeOf(days, clientId, allowed, storeId, back);
  const rows = await s<ChannelClickRow[]>`
    SELECT k.channel, count(*)::int AS clicks FROM clicks k
    WHERE (k.at AT TIME ZONE 'Europe/Madrid') >= ${since} ${forClient} AND k.kind <> 'copy'
    GROUP BY k.channel ORDER BY clicks DESC`;
  return rows.map((r) => ({ channel: r.channel, clicks: r.clicks }));
}

async function statsQuery(present: boolean, days: number, clientId: number | undefined, allowed: number[] | null, storeId?: number, back = 0): Promise<Omit<ClickStats, "bySource" | "byChannel">> {
  const { s, since, lastDay, forClient } = rangeOf(days, clientId, allowed, storeId, back);
  // clicks out to a store: copies are their own count
  const out = present ? s`AND k.kind <> 'copy'` : s``;
  const inRange = s`(k.at AT TIME ZONE 'Europe/Madrid') >= ${since} ${forClient} ${out}`;

  const [totals, kinds, byDay, byClient, byStore, topCoupons] = await Promise.all([
    s<{ total: string; previous: string }[]>`
      SELECT count(*) FILTER (WHERE (k.at AT TIME ZONE 'Europe/Madrid') >= ${since}) AS total,
             count(*) FILTER (WHERE (k.at AT TIME ZONE 'Europe/Madrid') < ${since}
                              AND (k.at AT TIME ZONE 'Europe/Madrid') >= ${since} - ${days} * interval '1 day') AS previous
      FROM clicks k WHERE true ${forClient} ${out}`,
    present
      ? s<{ kind: ClickKind; n: string }[]>`
          SELECT k.kind, count(*) AS n FROM clicks k WHERE (k.at AT TIME ZONE 'Europe/Madrid') >= ${since} ${forClient} GROUP BY k.kind`
      : Promise.resolve([]),
    s<{ day: string; clicks: string }[]>`
      SELECT to_char(d, 'YYYY-MM-DD') AS day, count(k.id) AS clicks
      FROM generate_series(${since}, ${lastDay}, interval '1 day') AS d
      LEFT JOIN clicks k ON date_trunc('day', k.at AT TIME ZONE 'Europe/Madrid') = d ${forClient} ${out}
      GROUP BY d ORDER BY d`,
    s<ClickRow[]>`
      SELECT c.id, c.name, c.slug, count(*)::int AS clicks FROM clicks k JOIN clients c ON c.id = k.client_id
      WHERE ${inRange} GROUP BY c.id ORDER BY clicks DESC`,
    s<ClickRow[]>`
      SELECT st.id, st.name, st.slug, count(*)::int AS clicks FROM clicks k JOIN stores st ON st.id = k.store_id
      WHERE ${inRange} GROUP BY st.id ORDER BY clicks DESC`,
    s<CouponClickRow[]>`
      SELECT cp.id, cp.title, cp.code, st.name AS store_name, count(*)::int AS clicks
      FROM clicks k JOIN coupons cp ON cp.id = k.coupon_id JOIN stores st ON st.id = k.store_id
      WHERE ${inRange} GROUP BY cp.id, st.name ORDER BY clicks DESC LIMIT 8`,
  ]);

  const plain = <T,>(rows: readonly T[]) => rows.map((r) => ({ ...r }));
  const total = Number(totals[0]?.total ?? 0);
  const kind = (k: ClickKind) => Number(kinds.find((r) => r.kind === k)?.n ?? 0);
  return {
    total,
    previous: Number(totals[0]?.previous ?? 0),
    byKind: present ? { go: kind("go"), copy: kind("copy"), untracked: kind("untracked") } : { go: total, copy: 0, untracked: 0 },
    byDay: byDay.map((r) => ({ day: r.day, clicks: Number(r.clicks) })),
    byClient: plain(byClient),
    byStore: plain(byStore),
    topCoupons: plain(topCoupons),
  };
}

// ---- Clicks one by one (Estadísticas › Clics por medio): the latest clicks out to a store, to tell readers from robots

export interface ClickLogRow {
  id: number;
  at: string; // Madrid time, "YYYY-MM-DD HH:MI:SS"
  client: string;
  store: string;
  storeSlug: string;
  couponId: number;
  coupon: string;
  kind: ClickKind;
  ref: string; // the page it was clicked on ("ext:host" = another site, "" = unknown)
  source: string;
  channel: string;
  sameBrowser: number; // clicks out from the same browser (ua hash, which changes every day) that Madrid day, this one included
}

export const CLICK_LOG_LIMIT = 300;

export interface ClickLogFilter {
  days: number;
  back?: number; // the period moved this many days into the past (see clickStats)
  clientId?: number;
  allowed: number[] | null;
  storeId?: number;
  day?: string; // one Madrid day, "YYYY-MM-DD", instead of the whole period
  source?: string; // clicks.source as stored ("" is no filter; "-" = clicks without one)
  channel?: string; // clicks.channel as stored (same)
  kind?: "go" | "untracked";
  minSameBrowser?: number; // only browsers with at least this many clicks out that day
  page?: string; // text the click's page (ref) contains
  couponId?: number;
}

// The period's clicks out to a store, newest first (at most CLICK_LOG_LIMIT), with every filter of the list applied
// before the cut. `total` = how many match. Empty until the migration adds kind/ref/ua_hash (an old row has no page nor
// browser to show).
export async function clickLog(o: ClickLogFilter): Promise<{ rows: ClickLogRow[]; total: number }> {
  await io();
  return channelColumns.run((withChannel) => clickSourceColumn.run((withSource) => clickColumns.run(async (present) => {
    if (!present) return { rows: [], total: 0 };
    const { s, since, forClient } = rangeOf(o.days, o.clientId, o.allowed, o.storeId, o.back ?? 0);
    const local = s`(k.at AT TIME ZONE 'Europe/Madrid')`;
    const when = o.day ? s`${local}::date = ${o.day}::date` : s`${local} >= ${since}`;
    const stored = (v: string | undefined) => (v === "-" ? "" : v);
    const bySource = withSource && o.source ? s`AND k.source = ${stored(o.source)!}` : s``;
    const byChannel = withSource && withChannel && o.channel ? s`AND k.channel = ${stored(o.channel)!}` : s``;
    const byKind = o.kind ? s`AND k.kind = ${o.kind}` : s``;
    const byPage = o.page ? s`AND k.ref ILIKE ${`%${o.page.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}` : s``;
    const byCoupon = o.couponId ? s`AND k.coupon_id = ${o.couponId}` : s``;
    const minSame = Math.max(1, Math.trunc(o.minSameBrowser ?? 1));
    const rows = await s<(Omit<ClickLogRow, "sameBrowser"> & { same_browser: number; store_slug: string; coupon_id: number; total: number })[]>`
      WITH picked AS (
        SELECT k.id, k.at, ${local}::date AS day, k.client_id, k.store_id, k.coupon_id, k.kind, k.ref, k.ua_hash,
          ${withSource ? s`k.source` : s`''::text`} AS source, ${withSource && withChannel ? s`k.channel` : s`''::text`} AS channel
        FROM clicks k
        WHERE ${when} ${forClient} AND k.kind <> 'copy' ${bySource} ${byChannel} ${byKind} ${byPage} ${byCoupon}
      ),
      -- clicks out per browser and Madrid day over all of CuponLab (whatever the filters), only for the days listed
      per_browser AS (
        SELECT b.ua_hash, (b.at AT TIME ZONE 'Europe/Madrid')::date AS day, count(*)::int AS n FROM clicks b
        WHERE b.at >= (SELECT min(day) FROM picked)::timestamp AT TIME ZONE 'Europe/Madrid'
          AND b.at < ((SELECT max(day) FROM picked) + 1)::timestamp AT TIME ZONE 'Europe/Madrid'
          AND b.kind <> 'copy' AND b.ua_hash <> '' AND b.ua_hash IN (SELECT ua_hash FROM picked)
        GROUP BY 1, 2
      ),
      counted AS (
        SELECT p.*, coalesce(pb.n, 1) AS same_browser FROM picked p LEFT JOIN per_browser pb ON pb.ua_hash = p.ua_hash AND pb.day = p.day
        WHERE coalesce(pb.n, 1) >= ${minSame}
      )
      SELECT p.id, to_char(p.at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI:SS') AS at, c.name AS client,
        st.name AS store, st.slug AS store_slug, p.coupon_id, coalesce(cp.title, '') AS coupon, p.kind, p.ref, p.source, p.channel,
        p.same_browser, count(*) OVER ()::int AS total
      FROM counted p JOIN clients c ON c.id = p.client_id JOIN stores st ON st.id = p.store_id LEFT JOIN coupons cp ON cp.id = p.coupon_id
      ORDER BY p.at DESC LIMIT ${CLICK_LOG_LIMIT}`;
    return {
      rows: rows.map((r) => ({
        id: r.id, at: r.at, client: r.client, store: r.store, storeSlug: r.store_slug, couponId: r.coupon_id, coupon: r.coupon,
        kind: r.kind, ref: r.ref ?? "", source: r.source ?? "", channel: r.channel ?? "", sameBrowser: Math.max(1, r.same_browser),
      })),
      total: rows[0]?.total ?? 0,
    };
  })));
}

// The stores with clicks out in the period (for the store filter), most clicked first, whatever store is picked
export async function clickedStores(days: number, clientId: number | undefined, allowed: number[] | null, back = 0): Promise<ClickRow[]> {
  await io();
  const { s, since, forClient } = rangeOf(days, clientId, allowed, undefined, back);
  const rows = await s<ClickRow[]>`
    SELECT st.id, st.name, st.slug, count(*)::int AS clicks FROM clicks k JOIN stores st ON st.id = k.store_id
    WHERE (k.at AT TIME ZONE 'Europe/Madrid') >= ${since} ${forClient} GROUP BY st.id ORDER BY clicks DESC`;
  return rows.map((r) => ({ ...r }));
}
