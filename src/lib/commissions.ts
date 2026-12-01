// Network commissions from Awin's transactions API, stored per transaction so the stats can say how much each store,
// client and origin earned. Only transactions whose clickref is ours are kept (see commissions-parse.ts): the Awin
// accounts are shared with Runnea and its sales are never stored.
import { sql } from "./db";
import { decryptJson } from "./secrets.ts";
import { awinPublisherOf } from "./link-accounts";
import { bearer } from "./networks/awin.ts";
import { getJson, type Credentials } from "./networks/types.ts";
import { awinWindows, parseAwinTransactions, type CommissionRow } from "./commissions-parse.ts";
import { channelColumns } from "./tracking-columns.ts";
import { channelOrSource } from "./channel.ts";

const API = "https://api.awin.com";
// Commissions move from pending to approved or declined for weeks after the sale: re-read this far back each run
const LOOKBACK_DAYS = 90;

export interface CommissionSync { accounts: number; ours: number; errors: string[] }

// Until commissions.channel exists (sql/canal-de-llegada.sql), rows go in without their channel
async function upsert(rows: CommissionRow[]) {
  for (const r of rows) {
    await channelColumns.run(async (withChannel) => {
      const s = sql();
      await s`
        INSERT INTO commissions (id, network, publisher_id, merchant_id, store_id, client_slug, coupon_id, source, ${withChannel ? s`channel,` : s``} clickref, amount, currency, sale_amount, status, at)
        VALUES (${r.id}, ${r.network}, ${r.publisherId}, ${r.merchantId},
          (SELECT id FROM stores WHERE network = 'awin' AND merchant_id = ${r.merchantId} LIMIT 1),
          ${r.client}, ${r.couponId}, ${r.source}, ${withChannel ? s`${r.channel},` : s``} ${r.clickref}, ${r.amount}, ${r.currency}, ${r.saleAmount}, ${r.status}, ${r.at}::timestamp AT TIME ZONE 'Europe/Madrid')
        ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, amount = EXCLUDED.amount, sale_amount = EXCLUDED.sale_amount,
          store_id = coalesce(commissions.store_id, EXCLUDED.store_id), ${withChannel ? s`channel = EXCLUDED.channel,` : s``} synced_at = now()`;
    });
  }
}

// Every Awin account connected in Redes de afiliación, last LOOKBACK_DAYS days. One failing account doesn't stop the rest.
export async function syncCommissions(): Promise<CommissionSync> {
  const [accounts, clients] = await Promise.all([
    sql()<{ id: number; account_ref: string; credentials: string }[]>`SELECT id, account_ref, credentials FROM network_accounts WHERE network = 'awin'`,
    sql()<{ slug: string }[]>`SELECT slug FROM clients`,
  ]);
  const slugs = clients.map((c) => c.slug);
  const out: CommissionSync = { accounts: 0, ours: 0, errors: [] };
  for (const a of accounts) {
    try {
      const creds = decryptJson<Credentials>(a.credentials);
      const publisherId = (creds.publisherId || awinPublisherOf(a.account_ref)).trim();
      if (!/^\d+$/.test(publisherId) || !creds.token) throw new Error("faltan el token o el Publisher ID");
      for (const w of awinWindows(LOOKBACK_DAYS)) {
        const q = new URLSearchParams({ startDate: w.start, endDate: w.end, timezone: "Europe/Madrid", dateType: "transaction" });
        const body = await getJson<unknown>(`${API}/publishers/${publisherId}/transactions/?${q}`, { headers: { Authorization: bearer(creds.token) } });
        const rows = parseAwinTransactions(body, publisherId, slugs);
        await upsert(rows);
        out.ours += rows.length;
      }
      out.accounts++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("awin commissions sync failed", a.account_ref, msg);
      out.errors.push(`${a.account_ref}: ${msg}`.slice(0, 200));
    }
  }
  return out;
}

export interface Money { earned: number; sales: number }
export interface CommissionTotals {
  earned: number; approved: number; sales: number; byStore: Map<number, number>;
  bySource: Map<string, Money>; // where on CuponLab the sale's click was made (clickref's source; "" = unknown)
  byChannel: Map<string, Money>; // how that reader reached CuponLab (clickref's channel; "" = unknown, older sales)
}

const add = (m: Map<string, Money>, key: string, amount: number) => {
  const cur = m.get(key) ?? { earned: 0, sales: 0 };
  m.set(key, { earned: cur.earned + amount, sales: cur.sales + 1 });
};

// Commissions of sales made between two Madrid days: pending + approved count as earned (declined and deleted don't)
export async function commissionsBetween(start: string, end: string): Promise<CommissionTotals> {
  const empty = (): CommissionTotals => ({ earned: 0, approved: 0, sales: 0, byStore: new Map(), bySource: new Map(), byChannel: new Map() });
  try {
    const rows = await channelColumns.run((withChannel) => {
      const s = sql();
      return s<{ store_id: number | null; source: string; channel: string; status: string; amount: number }[]>`
        SELECT store_id, source, ${withChannel ? s`channel` : s`''::text AS channel`}, status, amount::float AS amount FROM commissions
        WHERE status IN ('pending', 'approved') AND (at AT TIME ZONE 'Europe/Madrid')::date BETWEEN ${start}::date AND ${end}::date`;
    });
    return rows.reduce((t, r) => {
      t.earned += r.amount;
      if (r.status === "approved") t.approved += r.amount;
      t.sales++;
      if (r.store_id) t.byStore.set(r.store_id, (t.byStore.get(r.store_id) ?? 0) + r.amount);
      add(t.bySource, r.source, r.amount);
      add(t.byChannel, channelOrSource(r.channel, r.source), r.amount);
      return t;
    }, empty());
  } catch (e) {
    console.error("commissions read failed", e); // before db:setup: stats show no commissions instead of failing
    return empty();
  }
}

// One sale for the stats' sales list: when, which store and coupon (what the reader clicked: Awin's transactions don't
// say which product was bought), the page the click was made on and where it sent the reader, where the click was made,
// how the reader reached CuponLab, and the money
export interface SaleRow {
  id: string; at: Date; client: string; store: string; storeSlug: string; couponId: number | null; coupon: string; code: string;
  page: string; // clicks.ref of the click behind the sale: a path on CuponLab ("/chollos/…"), "ext:<host>" or "" (unknown)
  destination: string; // the coupon's page in the store (coupons.target_url)
  source: string; channel: string; saleAmount: number; amount: number; currency: string; status: string;
}

// The period's sales, newest first (at most `limit`), declined ones included so the list matches the network's.
// The click behind a sale is the last click to a store on that coupon, by that client and from the same origin, in the
// 30 days before it (the clickref names the coupon and origin, not the click itself); its page is where the sale started.
export async function salesBetween(start: string, end: string, limit = 200): Promise<SaleRow[]> {
  try {
    const rows = await channelColumns.run((withChannel) => {
      const s = sql();
      return s<SaleRow[]>`
        SELECT m.id, m.at, m.client_slug AS client, coalesce(st.name, '') AS store, coalesce(st.slug, '') AS "storeSlug",
          m.coupon_id AS "couponId", coalesce(c.title, '') AS coupon, coalesce(c.code, '') AS code, m.source,
          ${withChannel ? s`m.channel` : s`''::text`} AS channel, m.sale_amount::float AS "saleAmount", m.amount::float AS amount,
          m.currency, m.status, coalesce(k.ref, '') AS page, coalesce(c.target_url, '') AS destination
        FROM commissions m LEFT JOIN stores st ON st.id = m.store_id LEFT JOIN coupons c ON c.id = m.coupon_id
        LEFT JOIN clients cl ON cl.slug = m.client_slug
        LEFT JOIN LATERAL (
          SELECT k.ref FROM clicks k
          WHERE k.coupon_id = m.coupon_id AND k.client_id = cl.id AND k.kind <> 'copy' AND (m.source = '' OR k.source = m.source)
            AND k.at <= m.at AND k.at > m.at - interval '30 days'
          ORDER BY k.at DESC LIMIT 1) k ON true
        WHERE (m.at AT TIME ZONE 'Europe/Madrid')::date BETWEEN ${start}::date AND ${end}::date
        ORDER BY m.at DESC LIMIT ${limit}`;
    });
    return rows.map((r) => ({ ...r, channel: channelOrSource(r.channel, r.source) }));
  } catch (e) {
    console.error("sales read failed", e);
    return [];
  }
}
