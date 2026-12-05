// Postgres schema. Run with `npm run db:setup` (idempotent: CREATE ... IF NOT EXISTS).
import { CAMPAIGN_SQL } from "./campaign-schema.ts";
import { FEED_SQL } from "./feed-schema.ts";

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS clients (
  id serial PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  domain text NOT NULL DEFAULT '',
  awin_affiliate_id text NOT NULL DEFAULT '',
  clickref_prefix text NOT NULL DEFAULT '',
  brand_color text NOT NULL DEFAULT '#1d4ed8',
  logo_url text NOT NULL DEFAULT '',
  nav_items text NOT NULL DEFAULT '',
  font_style text NOT NULL DEFAULT 'serif' CHECK (font_style IN ('serif', 'sans')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stores (
  id serial PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  website text NOT NULL,
  awin_merchant_id text NOT NULL DEFAULT '',
  intro text NOT NULL DEFAULT '',
  faqs text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS coupons (
  id serial PRIMARY KEY,
  store_id int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('code', 'deal')),
  title text NOT NULL,
  code text NOT NULL DEFAULT '',
  discount text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  target_url text NOT NULL,
  expires_at text NOT NULL DEFAULT '', -- 'YYYY-MM-DD' or '' (no expiry)
  verified smallint NOT NULL DEFAULT 0,
  archived smallint NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'awin')),
  awin_offer_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS coupons_store_idx ON coupons(store_id);

-- one row per client × store the client publishes
CREATE TABLE IF NOT EXISTS pages (
  client_id int NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  store_id int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  delivery text NOT NULL DEFAULT 'subdomain' CHECK (delivery IN ('subdomain', 'html', 'widget')),
  published_at timestamptz,
  PRIMARY KEY (client_id, store_id)
);
CREATE INDEX IF NOT EXISTS pages_store_idx ON pages(store_id);

-- one row per click on a coupon button, logged by /go before redirecting to the affiliate link
CREATE TABLE IF NOT EXISTS clicks (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  client_id int NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  store_id int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  coupon_id int REFERENCES coupons(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS clicks_at_idx ON clicks(at);
ALTER TABLE clicks ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS activity (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  text text NOT NULL
);

-- the app talks to Postgres directly with the pooler role; keep the tables away from the public Data API
ALTER TABLE clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE clients ADD COLUMN IF NOT EXISTS layout text NOT NULL DEFAULT 'newspaper' CHECK (layout IN ('newspaper', 'store'));
ALTER TABLE clients ADD COLUMN IF NOT EXISTS font_family text NOT NULL DEFAULT '';
ALTER TABLE stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS network text NOT NULL DEFAULT 'awin';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS tracking_url text NOT NULL DEFAULT '';
-- square brand icon as a data: URI, served by /store-logo/<slug> (never selected in lists)
ALTER TABLE stores ADD COLUMN IF NOT EXISTS logo_data text NOT NULL DEFAULT '';
ALTER TABLE coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS source_url text NOT NULL DEFAULT '';
ALTER TABLE pages ENABLE ROW LEVEL SECURITY;
-- the hosted subdomain option was dropped: those pages are served like the widget (always current)
UPDATE pages SET delivery = 'widget' WHERE delivery = 'subdomain';
ALTER TABLE pages ALTER COLUMN delivery SET DEFAULT 'widget';
ALTER TABLE pages DROP CONSTRAINT IF EXISTS pages_delivery_check;
ALTER TABLE pages ADD CONSTRAINT pages_delivery_check CHECK (delivery IN ('html', 'widget'));
-- a client's store can be blocked (a competitor): never shown, not switched on by «Activar todas» (store-states.ts)
ALTER TABLE pages DROP CONSTRAINT IF EXISTS pages_status_check;
ALTER TABLE pages ADD CONSTRAINT pages_status_check CHECK (status IN ('draft', 'published', 'blocked'));
ALTER TABLE activity ENABLE ROW LEVEL SECURITY;

-- panel users. client_ids = clients an editor/viewer can see (admins see all).
-- session_version bumps on password change / disable to revoke existing sessions.
CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL CHECK (role IN ('admin', 'editor', 'viewer')),
  client_ids int[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  password_hash text,
  invite_token text UNIQUE,
  invite_expires_at timestamptz,
  session_version int NOT NULL DEFAULT 1,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
-- magic link sign-in: sha256 of the emailed token, single use, short-lived
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_token_hash text UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS login_expires_at timestamptz;

CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value text NOT NULL
);
ALTER TABLE settings ENABLE ROW LEVEL SECURITY;

-- one row per AI call (Costes de IA); kept when business data is wiped, it is money already spent
CREATE TABLE IF NOT EXISTS ai_usage (
  id serial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  feature text NOT NULL CHECK (feature IN ('search', 'content', 'style', 'stores')),
  about text NOT NULL DEFAULT '',
  user_name text NOT NULL DEFAULT '',
  input_tokens int NOT NULL DEFAULT 0,
  output_tokens int NOT NULL DEFAULT 0,
  web_searches int NOT NULL DEFAULT 0,
  cost_total double precision NOT NULL DEFAULT 0,
  cost_gateway double precision NOT NULL DEFAULT 0,
  ok boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS ai_usage_at_idx ON ai_usage(at);

-- ids stopped being Awin-only: merchant_id = the advertiser's id in the store's own network,
-- external_id = "<network>:<offer id>" for coupons imported from a network (dedupes re-syncs)
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'stores' AND column_name = 'awin_merchant_id') THEN
    ALTER TABLE stores RENAME COLUMN awin_merchant_id TO merchant_id;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'coupons' AND column_name = 'awin_offer_id') THEN
    ALTER TABLE coupons RENAME COLUMN awin_offer_id TO external_id;
  END IF;
END $$;
UPDATE coupons SET external_id = 'awin:' || external_id WHERE source = 'awin' AND external_id NOT LIKE 'awin:%';

-- affiliate network API accounts entered from the panel. client_id NULL = our own account;
-- a client's id = that client's own publisher account. credentials = AES-GCM JSON (see lib/secrets.ts)
CREATE TABLE IF NOT EXISTS network_accounts (
  id serial PRIMARY KEY,
  network text NOT NULL CHECK (network IN ('awin', 'tradedoubler', 'admitad', 'webgains')),
  client_id int, -- no FK on purpose: TRUNCATE clients CASCADE (wipe) would take our own account with it
  account_ref text NOT NULL DEFAULT '', -- non-secret id shown in the panel (publisher id, ad space id…)
  credentials text NOT NULL,
  last_sync_at timestamptz,
  last_result text NOT NULL DEFAULT '',
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
-- (the old one-account-per-owner index is dropped below; creating it first fails once an owner has several accounts)
ALTER TABLE network_accounts ENABLE ROW LEVEL SECURITY;
-- calls made before tracking existed, backfilled from measured averages
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS estimated boolean NOT NULL DEFAULT false;
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
-- several publisher ids per network and owner: one row per account_ref (publisher id, ad space id…)
DROP INDEX IF EXISTS network_accounts_owner_idx;
CREATE UNIQUE INDEX IF NOT EXISTS network_accounts_owner_ref_idx ON network_accounts(network, coalesce(client_id, 0), account_ref);
-- Awin publisher id of our own account that imported the coupon / joined the store: the link's awinaffid
-- when the client has no affiliate id of its own (several publisher ids → each coupon keeps the one that can track it)
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS publisher_id text NOT NULL DEFAULT '';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS publisher_id text NOT NULL DEFAULT '';
-- a client's own account in a template network (Tradedoubler, Admitad, Webgains): its tracking link per store,
-- used instead of ours (stores.tracking_url) for that client's clicks. Filled when that account syncs.
CREATE TABLE IF NOT EXISTS client_tracking (
  client_id int NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  store_id int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  network text NOT NULL,
  tracking_url text NOT NULL,
  PRIMARY KEY (client_id, store_id)
);
ALTER TABLE client_tracking ENABLE ROW LEVEL SECURITY;
-- category readers browse by on the public site ('' = none), and short facts for its guide: "Etiqueta | Valor" per line
ALTER TABLE stores ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '';
ALTER TABLE stores DROP CONSTRAINT IF EXISTS stores_category_check;
ALTER TABLE stores ADD CONSTRAINT stores_category_check
  CHECK (category IN ('', 'tecnologia', 'zapatillas', 'moda', 'hogar', 'deporte', 'viajes'));
ALTER TABLE stores ADD COLUMN IF NOT EXISTS facts text NOT NULL DEFAULT '';
-- the allowed sources and networks, defined once: an older, shorter list re-added first would reject rows a newer network already wrote
-- Adtraction, Effiliation, Kwanko, Affilae and Partnerize read through their APIs too
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_source_check;
ALTER TABLE coupons ADD CONSTRAINT coupons_source_check
  CHECK (source IN ('manual', 'web', 'awin', 'tradedoubler', 'admitad', 'webgains', 'cj', 'rakuten', 'impact', 'adtraction', 'effiliation', 'kwanko', 'affilae', 'partnerize'));
ALTER TABLE network_accounts DROP CONSTRAINT IF EXISTS network_accounts_network_check;
ALTER TABLE network_accounts ADD CONSTRAINT network_accounts_network_check
  CHECK (network IN ('awin', 'tradedoubler', 'admitad', 'webgains', 'cj', 'rakuten', 'impact', 'adtraction', 'effiliation', 'kwanko', 'affilae', 'partnerize'));
-- Telegram: '' = not sent yet, review = in the admin's chat, published / discarded / expired in the public channel
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS telegram_status text NOT NULL DEFAULT '';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS telegram_message_id bigint;
-- readers (email sign-in, no password), their votes and comments on coupons, and coupons they share
CREATE TABLE IF NOT EXISTS readers (
  id serial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  handle text UNIQUE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  session_version int NOT NULL DEFAULT 1,
  login_token_hash text UNIQUE,
  login_expires_at timestamptz,
  link_sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE readers ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS votes (
  reader_id int NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  value smallint NOT NULL CHECK (value IN (-1, 1)),
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, coupon_id)
);
CREATE INDEX IF NOT EXISTS votes_coupon_idx ON votes(coupon_id);
ALTER TABLE votes ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS comments (
  id serial PRIMARY KEY,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  reader_id int NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  body text NOT NULL,
  hidden smallint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS comments_coupon_idx ON comments(coupon_id, created_at);
ALTER TABLE comments ENABLE ROW LEVEL SECURITY;
-- who shared a coupon, and its moderation state ('' = normal)
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS shared_by int REFERENCES readers(id) ON DELETE SET NULL;
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS review text NOT NULL DEFAULT '';
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_review_check;
ALTER TABLE coupons ADD CONSTRAINT coupons_review_check CHECK (review IN ('', 'pending', 'rejected'));
-- readers mark comments as useful; replies point at their top-level comment (one level deep)
CREATE TABLE IF NOT EXISTS comment_votes (
  reader_id int NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  comment_id int NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, comment_id)
);
CREATE INDEX IF NOT EXISTS comment_votes_comment_idx ON comment_votes(comment_id);
ALTER TABLE comment_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS parent_id int REFERENCES comments(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS comments_parent_idx ON comments(parent_id) WHERE parent_id IS NOT NULL;
-- "Sobre este chollo": original text per deal, drafted by AI and public only once an editor approves it
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS about text NOT NULL DEFAULT '';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS about_status text NOT NULL DEFAULT '';
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_about_status_check;
ALTER TABLE coupons ADD CONSTRAINT coupons_about_status_check CHECK (about_status IN ('', 'draft', 'approved'));
-- product image from a network feed (https only, '' = none), deals readers save, and readers' "ha caducado" reports
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS image_url text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS saved_deals (
  reader_id int NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, coupon_id)
);
ALTER TABLE saved_deals ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS expiry_reports (
  reader_id int NOT NULL REFERENCES readers(id) ON DELETE CASCADE,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, coupon_id)
);
CREATE INDEX IF NOT EXISTS expiry_reports_coupon_idx ON expiry_reports(coupon_id);
ALTER TABLE expiry_reports ENABLE ROW LEVEL SECURITY;
-- when we last looked for a product photo on the deal's landing page (og:image): tried once, again after 30 days if none
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS image_checked_at timestamptz;
-- why an editor rejected a shared deal (one of REJECT_REASONS, '' = none), shown to the reader on /cuenta
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS review_reason text NOT NULL DEFAULT '';
-- "Avísame antes de cada fecha" (/calendario): who is subscribed, and which date each reader was already emailed about
CREATE TABLE IF NOT EXISTS date_alert_subs (
  reader_id int PRIMARY KEY REFERENCES readers(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE date_alert_subs ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS date_alert_sends (
  reader_id int REFERENCES readers(id) ON DELETE CASCADE,
  event_key text,
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (reader_id, event_key)
);
ALTER TABLE date_alert_sends ENABLE ROW LEVEL SECURITY;
-- the store's wordmark (logo with its name, data: URI, '' = none) for the landscape logo boxes; logo_data stays the square icon
ALTER TABLE stores ADD COLUMN IF NOT EXISTS wordmark_data text NOT NULL DEFAULT '';
-- the country a store sells in (ISO 3166-1 alpha-2, upper case, '' = unknown): the public site only lists ES ones (onSpanishSite);
-- where it came from: 'network' (its affiliate API), 'inferred' (scripts/backfill-store-country.ts), 'manual' (the panel, never overwritten)
ALTER TABLE stores ADD COLUMN IF NOT EXISTS country text NOT NULL DEFAULT '';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS country_source text NOT NULL DEFAULT '';
ALTER TABLE stores DROP CONSTRAINT IF EXISTS stores_country_check;
ALTER TABLE stores ADD CONSTRAINT stores_country_check CHECK (country ~ '^([A-Z]{2})?$');
ALTER TABLE stores DROP CONSTRAINT IF EXISTS stores_country_source_check;
ALTER TABLE stores ADD CONSTRAINT stores_country_source_check CHECK (country_source IN ('', 'network', 'inferred', 'manual'));
-- coupons in another language shown in Spanish: the AI's translation (or an editor's), its state and what it was made from
-- ('' = not translated, 'auto' = AI, public right away, 'approved' = checked by an editor, 'skip' = "No traducir");
-- translated_from = md5(title || E'\\n' || description) of the source it translates, so a changed source is translated again
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS title_es text NOT NULL DEFAULT '';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS description_es text NOT NULL DEFAULT '';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS translation_status text NOT NULL DEFAULT '';
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS translated_from text NOT NULL DEFAULT '';
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_translation_status_check;
ALTER TABLE coupons ADD CONSTRAINT coupons_translation_status_check CHECK (translation_status IN ('', 'auto', 'approved', 'skip'));
CREATE INDEX IF NOT EXISTS coupons_translation_auto_idx ON coupons(id) WHERE translation_status = 'auto';
-- their cost has its own line in Costes de IA
ALTER TABLE ai_usage DROP CONSTRAINT IF EXISTS ai_usage_feature_check;
ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN ('search', 'content', 'style', 'stores', 'translate', 'guides', 'assistant'));
-- tracking launch gate: other domains a store sells on (comma-separated registrable domains, see storeDomains), so a deep
-- link there keeps its page instead of falling back to the store's home
ALTER TABLE stores ADD COLUMN IF NOT EXISTS alt_domains text NOT NULL DEFAULT '';
-- what a click was: 'go' (Ir a la tienda, redirected through a tracked link), 'copy' (Copiar código) or 'untracked' (sent
-- straight to the store because its link had stopped being tracked); the page path it came from (no query string), and
-- sha256(user agent + day) truncated to dedupe repeats without storing the raw user agent or the IP
ALTER TABLE clicks ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'go';
ALTER TABLE clicks DROP CONSTRAINT IF EXISTS clicks_kind_check;
ALTER TABLE clicks ADD CONSTRAINT clicks_kind_check CHECK (kind IN ('go', 'copy', 'untracked'));
ALTER TABLE clicks ADD COLUMN IF NOT EXISTS ref text NOT NULL DEFAULT '';
ALTER TABLE clicks ADD COLUMN IF NOT EXISTS ua_hash text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS clicks_dedupe_idx ON clicks(coupon_id, ua_hash, at);
-- where a click was made (see clickSource): the ?o= of the link ("portada", "tienda", "chollo", "pagina", "widget",
-- "telegram"…) or, without one, what the page it came from says; '' = unknown (clicks from before this column)
ALTER TABLE clicks ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT '';
-- the network sync cron: when each account last synced without error (last_sync_at / last_error say when it last tried)
ALTER TABLE network_accounts ADD COLUMN IF NOT EXISTS last_success_at timestamptz;
-- an editor corrected a synced coupon's text (title, code, discount, description) in the panel: the network sync keeps
-- their version instead of overwriting it with the feed's
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS text_locked boolean NOT NULL DEFAULT false;
-- automatic SEO guides (guides-cron.ts): one per store, written by the AI, published at publish_at unless rejected.
-- content = a StoreGuide (store-guides.ts); signals = what the store looked like when it was picked
CREATE TABLE IF NOT EXISTS store_guides (
  store_id int PRIMARY KEY REFERENCES stores(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('scheduled', 'published', 'rejected')),
  content jsonb NOT NULL,
  signals jsonb NOT NULL DEFAULT '{}',
  publish_at timestamptz NOT NULL,
  published_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  rewritten_at timestamptz
);
ALTER TABLE store_guides ENABLE ROW LEVEL SECURITY;
-- a rewrite of a published guide waits here, so the live one stays on the page until the new one goes out
ALTER TABLE store_guides ADD COLUMN IF NOT EXISTS draft jsonb;
-- failed panel logins (login-limit.ts): key = hashed account or IP, never the email or IP itself; rows older than a day go
CREATE TABLE IF NOT EXISTS login_attempts (
  key text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_key_idx ON login_attempts(key, at);
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
-- network commissions (commissions.ts): one row per transaction whose clickref is one of our clients' (never another
-- publisher's sale on a shared account); status moves pending → approved / declined, so rows are re-read and updated
CREATE TABLE IF NOT EXISTS commissions (
  id text PRIMARY KEY,
  network text NOT NULL,
  publisher_id text NOT NULL DEFAULT '',
  merchant_id text NOT NULL DEFAULT '',
  store_id int REFERENCES stores(id) ON DELETE SET NULL,
  client_slug text NOT NULL DEFAULT '',
  coupon_id int,
  source text NOT NULL DEFAULT '',
  clickref text NOT NULL DEFAULT '',
  amount numeric NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'EUR',
  sale_amount numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT '',
  at timestamptz NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS commissions_at_idx ON commissions(at);
ALTER TABLE commissions ENABLE ROW LEVEL SECURITY;
-- how the reader reached CuponLab before the click (src/lib/channel.ts: google, bing, chatgpt, directo, redes…), on the
-- click and on the sale it led to (read back from the clickref); '' = unknown (older rows, reloads, client pages)
ALTER TABLE clicks ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT '';
ALTER TABLE commissions ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT '';
-- the last real check of a coupon (perks.ts / freshness): an editor ticking «Comprobado hoy» or verifying it, or the
-- network sync finding the offer still in the network's feed; NULL = never checked since the column arrived
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS checked_at timestamptz;
-- a standing offer of the store (welcome discount, newsletter, app, students, free shipping…): '' = an ordinary coupon
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS perk text NOT NULL DEFAULT '';
-- the coupon's own category on the public site when it differs from its store's ('' = the store's)
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT '';
ALTER TABLE coupons DROP CONSTRAINT IF EXISTS coupons_category_check;
ALTER TABLE coupons ADD CONSTRAINT coupons_category_check
  CHECK (category IN ('', 'tecnologia', 'zapatillas', 'moda', 'hogar', 'deporte', 'viajes'));
-- the words a store page's title leads with in Google ('' = «Código descuento», see TITLE_TERMS)
ALTER TABLE stores ADD COLUMN IF NOT EXISTS title_term text NOT NULL DEFAULT '';
-- the coupon's brands for the /marcas pages, set by an editor: '' = read from its title (see dealBrands), '-' = none,
-- else brand slugs (brands.ts) separated by commas
ALTER TABLE coupons ADD COLUMN IF NOT EXISTS brand text NOT NULL DEFAULT '';
-- «Cupones de internet sin verificar»: the store shows web finds nobody checked yet (and links straight to the shop while
-- it has no tracked link) until an affiliate network brings live coupons of it (see open-stores.ts)
ALTER TABLE stores ADD COLUMN IF NOT EXISTS open_unverified boolean NOT NULL DEFAULT false;
-- votes from visitors without an account (anon-votes.ts): voter = sha256 of a random id in their cl_voter cookie, never
-- the id itself; ip_hash = a per-day HMAC of the IP, only for the abuse limits and blanked after two days by the clicks cron
CREATE TABLE IF NOT EXISTS anon_votes (
  voter text NOT NULL,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  value smallint NOT NULL CHECK (value IN (-1, 1)),
  ip_hash text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (voter, coupon_id)
);
CREATE INDEX IF NOT EXISTS anon_votes_coupon_idx ON anon_votes(coupon_id);
CREATE INDEX IF NOT EXISTS anon_votes_ip_idx ON anon_votes(ip_hash, at) WHERE ip_hash <> '';
ALTER TABLE anon_votes ENABLE ROW LEVEL SECURITY;
-- «Marcar como caducado» from visitors without an account, only on unchecked web finds (anon-votes.ts): same voter and
-- ip_hash as anon_votes; they count with readers' expiry_reports
CREATE TABLE IF NOT EXISTS anon_expiry_reports (
  voter text NOT NULL,
  coupon_id int NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  ip_hash text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (voter, coupon_id)
);
CREATE INDEX IF NOT EXISTS anon_expiry_reports_coupon_idx ON anon_expiry_reports(coupon_id);
CREATE INDEX IF NOT EXISTS anon_expiry_reports_ip_idx ON anon_expiry_reports(ip_hash, at) WHERE ip_hash <> '';
ALTER TABLE anon_expiry_reports ENABLE ROW LEVEL SECURITY;
-- where each store fact was copied from: "Etiqueta | URL" per line, same labels as stores.facts. The daily facts checker
-- (store-facts-cron.ts) reads those pages and keeps one row per page: the policy sentences it read, and while a change
-- waits for review, the ones from before (status: pending, ok, changed, unreadable)
ALTER TABLE stores ADD COLUMN IF NOT EXISTS facts_sources text NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS store_fact_checks (
  store_id int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  url text NOT NULL,
  labels text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ok', 'changed', 'unreadable')),
  digest text NOT NULL DEFAULT '',
  sentences jsonb NOT NULL DEFAULT '[]',
  previous jsonb NOT NULL DEFAULT '[]',
  fails int NOT NULL DEFAULT 0,
  detail text NOT NULL DEFAULT '',
  checked_at timestamptz,
  changed_at timestamptz,
  PRIMARY KEY (store_id, url)
);
ALTER TABLE store_fact_checks ENABLE ROW LEVEL SECURITY;
-- Estadísticas, asistentes de IA: pages read by AI bots and search crawlers, one counter per Madrid day, bot and path
-- (no IP, no user agent kept; see src/lib/ai-traffic.ts), and each tool call to the MCP server (which assistant, which
-- tool, what it asked for). The click retention cron deletes both after 400 days.
CREATE TABLE IF NOT EXISTS ai_bot_hits (
  day date NOT NULL,
  bot text NOT NULL,
  path text NOT NULL,
  hits int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, bot, path)
);
ALTER TABLE ai_bot_hits ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS mcp_calls (
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL DEFAULT '',
  tool text NOT NULL,
  query text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS mcp_calls_at_idx ON mcp_calls(at);
ALTER TABLE mcp_calls ENABLE ROW LEVEL SECURITY;
-- IndexNow: each sitemap page's fingerprint as last sent, so the hourly cron only pings what changed (indexnow-cron.ts)
CREATE TABLE IF NOT EXISTS indexnow_pages (
  path text PRIMARY KEY,
  sig text NOT NULL,
  sent_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE indexnow_pages ENABLE ROW LEVEL SECURITY;
${CAMPAIGN_SQL}
${FEED_SQL}`;

// "Borrar todos los datos" in Administración: business data only (reader accounts, votes (anonymous ones go with coupons, CASCADE), comments and their useful marks, saved deals, expiry reports and date alerts go too); panel users, settings and our own network accounts stay
export const WIPE_DATA_SQL = `DELETE FROM network_accounts WHERE client_id IS NOT NULL; TRUNCATE commissions, votes, comment_votes, comments, saved_deals, expiry_reports, date_alert_subs, date_alert_sends, readers, clicks, activity, pages, coupons, stores, clients RESTART IDENTITY CASCADE;`;
