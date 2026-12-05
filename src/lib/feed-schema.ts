// Price state of the stores' catalogues (feed-sync.ts): the current price and first day seen per product, and one row
// per price change. In SCHEMA_SQL too; the feeds cron also runs it, so a deploy works without running SQL by hand.
export const FEED_SQL = `
CREATE TABLE IF NOT EXISTS feed_products (
  merchant_id text NOT NULL,
  product_id text NOT NULL,
  price numeric(12,2) NOT NULL,
  first_seen date NOT NULL,
  PRIMARY KEY (merchant_id, product_id)
);
ALTER TABLE feed_products ENABLE ROW LEVEL SECURITY;
-- what the panel's «Chollos» pages show, only for the products we follow (feed-catalog.ts productLine): the rest keep
-- price state alone
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS line text NOT NULL DEFAULT '';
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS name text NOT NULL DEFAULT '';
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS url text NOT NULL DEFAULT '';
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS image text NOT NULL DEFAULT '';
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS old numeric(12,2);
ALTER TABLE feed_products ADD COLUMN IF NOT EXISTS seen date;
CREATE INDEX IF NOT EXISTS feed_products_line ON feed_products (line) WHERE line <> '';
CREATE TABLE IF NOT EXISTS feed_prices (
  merchant_id text NOT NULL,
  product_id text NOT NULL,
  day date NOT NULL,
  price numeric(12,2) NOT NULL,
  PRIMARY KEY (merchant_id, product_id, day)
);
ALTER TABLE feed_prices ENABLE ROW LEVEL SECURITY;
`;
