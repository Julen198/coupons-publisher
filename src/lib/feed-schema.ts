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
CREATE TABLE IF NOT EXISTS feed_prices (
  merchant_id text NOT NULL,
  product_id text NOT NULL,
  day date NOT NULL,
  price numeric(12,2) NOT NULL,
  PRIMARY KEY (merchant_id, product_id, day)
);
ALTER TABLE feed_prices ENABLE ROW LEVEL SECURITY;
`;
