-- A car dealership's own database. One container, one company, one database (services/dealership).
-- It holds the showroom and, per purchase, ONLY what the citizen agreed to share: name, "over 18: yes"
-- and an address. No birth date, nothing about money beyond the price of the car it sold.

CREATE TABLE IF NOT EXISTS stock (
  sku          text PRIMARY KEY,
  make_code    text NOT NULL,
  model_code   text NOT NULL,
  body_type    text NOT NULL,
  year         integer NOT NULL,
  trim         text NOT NULL,
  color_index  integer NOT NULL,
  price        bigint NOT NULL CHECK (price > 0),   -- Sarabi dinars
  quantity     integer NOT NULL CHECK (quantity >= 0),
  sold         integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS purchases (
  id                   text PRIMARY KEY,
  sku                  text NOT NULL,
  make_code            text NOT NULL,
  model_code           text NOT NULL,
  body_type            text NOT NULL,
  year                 integer NOT NULL,
  trim                 text NOT NULL,
  color_index          integer NOT NULL,
  price                bigint NOT NULL,
  scenario             text NOT NULL DEFAULT 'standard',
  request_id           text UNIQUE,                 -- the Idhn consent request
  consent_id           text,
  nonce                text,
  buyer_id             text,
  buyer_name           jsonb,
  buyer_address        jsonb,
  buyer_nationality    text,
  status               text NOT NULL CHECK (status IN ('started','rejected_by_policy','declined','refused','payment_pending','paid','registered','failed')),
  reason               text,
  payment_id           text UNIQUE,
  receipt              text,
  plate                text,
  registration_expiry  date,
  lang                 text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purchases_buyer_idx ON purchases (buyer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS dealer_state (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
