"use server";

import { revalidatePath, updateTag } from "next/cache";
import { sql } from "@/lib/db";
import { logActivity } from "@/lib/activity";
import { requireEditor } from "@/lib/auth";
import { str } from "@/lib/form";
import { madridToday } from "@/lib/site-text";
import { dealFields } from "@/lib/feed-deals";
import { manualDeal } from "@/lib/feed-catalog";
import { FEED_CATALOG_TAG, readCatalogProduct } from "@/lib/feed-catalog-db";
import { FEED_DEAL_PREFIX, MANUAL_PUBLISHED } from "@/lib/feed-plan";

// Panel → Chollos: an editor publishes a followed product as a deal, or takes its deal off the site for good.

function refresh(productId: string) {
  updateTag(FEED_CATALOG_TAG);
  revalidatePath("/panel/chollos");
  revalidatePath(`/panel/chollos/${productId}`);
  revalidatePath("/panel/moderacion");
  revalidatePath("/", "layout");
}

// Only under the lowest of the 30 days before, or under the store's recommended price: at the normal price there is no
// «antes» to show. A deal the sync made, or one archived before, is brought back published.
export async function publishCatalogProduct(f: FormData) {
  await requireEditor();
  const today = madridToday().iso;
  const p = await readCatalogProduct(str(f, "product"), today);
  if (!p || p.state === "gone") throw new Error("Ese producto ya no está en el catálogo de la tienda");
  if (p.state === "published" || p.state === "pending") throw new Error("Ese chollo ya está publicado o pendiente de revisar");
  // the tracked link needs the Awin account the feed is read with
  const publisherId = process.env.AWIN_FEED_PUBLISHER_ID?.trim();
  if (!publisherId) throw new Error("Falta AWIN_FEED_PUBLISHER_ID: sin ella el enlace no lleva seguimiento");
  const deal = manualDeal(p.facts, p.price, p.old);
  if (!deal) throw new Error("A su precio normal no hay chollo que publicar");
  const [store] = await sql()<{ id: number; name: string }[]>`
    SELECT id, name FROM stores WHERE network = 'awin' AND merchant_id = ${p.merchantId} LIMIT 1`;
  if (!store) throw new Error("La tienda de este producto no está dada de alta");
  const fields = dealFields({ id: p.productId, name: p.name, url: p.url, image: p.image, price: p.price, old: p.old, ean: "" }, deal, store.name, today);
  const row = {
    store_id: store.id, kind: "deal", title: fields.title, code: "", discount: fields.discount, description: fields.description,
    target_url: p.url, expires_at: "", verified: 1, source: "awin", external_id: `${FEED_DEAL_PREFIX}${p.productId}`,
    publisher_id: publisherId, image_url: p.image, review: "",
    review_reason: MANUAL_PUBLISHED, checked_at: new Date(),
  };
  await sql()`
    INSERT INTO coupons ${sql()(row)}
    ON CONFLICT (external_id) DO UPDATE SET archived = 0, review = '', review_reason = excluded.review_reason,
      title = excluded.title, discount = excluded.discount, description = excluded.description,
      target_url = excluded.target_url, image_url = excluded.image_url, checked_at = excluded.checked_at`;
  await logActivity(`Publicado a mano chollo de catálogo: ${fields.title}`);
  refresh(p.productId);
}

// Off the site, and the sync never makes it again (an archived feed deal without the sync's mark stays archived)
export async function retireCatalogDeal(f: FormData) {
  await requireEditor();
  const productId = str(f, "product");
  if (!/^\d{1,20}$/.test(productId)) throw new Error("Producto no válido");
  const rows = await sql()<{ title: string }[]>`
    UPDATE coupons SET archived = 1, review = 'rejected', review_reason = ''
    WHERE external_id = ${`${FEED_DEAL_PREFIX}${productId}`} AND NOT (archived = 1 AND review = 'rejected')
    RETURNING title`;
  if (rows[0]) await logActivity(`Retirado chollo de catálogo: ${rows[0].title}`);
  refresh(productId);
}
