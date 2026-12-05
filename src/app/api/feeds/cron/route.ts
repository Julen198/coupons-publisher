import { revalidatePath, revalidateTag } from "next/cache";
import { cronAuthorized } from "@/lib/telegram";
import { runFeedSync } from "@/lib/feed-sync";
import { FEED_CATALOG_TAG } from "@/lib/feed-catalog-db";

// Streaming a few catalogues of up to 250k products; runFeedSync starts no new feed after 700 s
export const maxDuration = 800;

// Vercel cron (vercel.json), daily at 04:20 UTC (Awin asks not to download at the top of the hour): chollos found in the
// stores' own catalogues. See src/lib/feed-sync.ts
export async function GET(req: Request) {
  if (!cronAuthorized(process.env.CRON_SECRET, req.headers.get("authorization"))) return new Response("Unauthorized", { status: 401 });
  try {
    const r = await runFeedSync();
    // one line per run in the runtime logs: per feed, what was read, made, re-priced and retired
    console.log("feeds cron", JSON.stringify(r));
    // prices moved even when no deal changed: Panel → Chollos reads them fresh (the old copy is served meanwhile)
    if (r.runs.length) revalidateTag(FEED_CATALOG_TAG, "max");
    if (r.runs.some((x) => x.created || x.updated || x.archived)) revalidatePath("/", "layout");
    return Response.json(r);
  } catch (e) {
    console.error("feeds cron failed", e);
    return Response.json({ error: "Falló el cron de chollos de catálogos" }, { status: 500 });
  }
}
