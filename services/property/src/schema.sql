-- Property & Vehicles Authority — vehicle registrations and property deeds.
CREATE TABLE IF NOT EXISTS vehicles (
  plate                text PRIMARY KEY,
  owner_id             text NOT NULL,
  make                 text NOT NULL,
  model                text NOT NULL,
  year                 integer NOT NULL,
  color                jsonb NOT NULL,
  registration_expiry  date NOT NULL
);
CREATE INDEX IF NOT EXISTS vehicles_owner_idx ON vehicles (owner_id);

CREATE TABLE IF NOT EXISTS properties (
  deed_no        text PRIMARY KEY,
  owner_id       text NOT NULL,
  type           jsonb NOT NULL,
  city           jsonb NOT NULL,
  district       jsonb NOT NULL,
  area_m2        integer NOT NULL,
  share_percent  integer NOT NULL
);
CREATE INDEX IF NOT EXISTS properties_owner_idx ON properties (owner_id);

-- Phase 3: renewals (by the owner, or by a delegate under a Mithaq mandate).
CREATE TABLE IF NOT EXISTS renewals (
  id            text PRIMARY KEY,
  plate         text NOT NULL REFERENCES vehicles(plate),
  owner_id      text NOT NULL,
  renewed_by    text NOT NULL,                  -- national ID of the person who did it
  on_behalf_of  text NOT NULL,                  -- 'self', 'delegate:<id>' or 'employee:<id>'
  delegation_id text,
  old_expiry    date NOT NULL,
  new_expiry    date NOT NULL,
  fee           integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Record maintenance by Authority staff ("Manage citizen").
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS deregistered_at timestamptz;   -- scrapped / exported (history kept)
CREATE TABLE IF NOT EXISTS transfers (
  id               bigserial PRIMARY KEY,
  plate            text NOT NULL REFERENCES vehicles(plate),
  from_id          text NOT NULL,
  to_id            text NOT NULL,
  actor            text NOT NULL,
  jisr_request_id  text NOT NULL,
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS record_changes (
  id               bigserial PRIMARY KEY,
  national_id      text NOT NULL,
  action           text NOT NULL,
  detail           jsonb NOT NULL DEFAULT '{}',
  actor            text NOT NULL,
  jisr_request_id  text NOT NULL,
  at               timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS record_changes_person_idx ON record_changes (national_id, id DESC);

-- ---------------- Real vehicle catalog (packages/shared/src/vehicles.ts) ----------------
-- A vehicle record stores the catalog CODES ("toyota", "camry"); the names, in both languages, and the
-- body type come from the catalog, so renaming a model renames every record.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'vehicles' AND column_name = 'make') THEN
    ALTER TABLE vehicles RENAME COLUMN make TO make_code;
    ALTER TABLE vehicles RENAME COLUMN model TO model_code;
  END IF;
END $$;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS body_type text;
-- Which catalog generation the stored vehicles come from (index.ts re-seeds when it is behind).
CREATE TABLE IF NOT EXISTS catalog_state (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

-- ---------------- Selling a vehicle between two citizens ----------------
-- The seller offers; the buyer accepts; BOTH sign the same contract with their own key; only then does
-- the vehicle change owner (the plate stays). One vehicle can have at most ONE open offer: the partial
-- unique index below makes that a database guarantee, so two buyers can never both be promised the car.
CREATE TABLE IF NOT EXISTS vehicle_sales (
  id                text PRIMARY KEY,
  plate             text NOT NULL REFERENCES vehicles(plate),
  seller_id         text NOT NULL,
  buyer_id          text NOT NULL,
  price             integer NOT NULL,                 -- Sarabi dinars
  status            text NOT NULL CHECK (status IN ('offered','completed','declined','cancelled','expired')),
  lang              text NOT NULL CHECK (lang IN ('ar','en')),   -- the portal language of whoever started it
  contract          text NOT NULL,                    -- the exact text both sides sign
  contract_sha256   text NOT NULL,
  seller_signature  text NOT NULL,                    -- JWS over the contract, by the seller's own key
  seller_signed_by  text NOT NULL,                    -- national ID of whoever signed for the seller
  started_by        text NOT NULL,                    -- 'self', 'delegate:<id>' or 'employee:<id>'
  buyer_signature   text,
  buyer_signed_by   text,
  accepted_by       text,                             -- 'self' or 'employee:<id>' (at a service centre)
  jisr_request_id   text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  decided_at        timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS vehicle_sales_one_open ON vehicle_sales (plate) WHERE status = 'offered';
CREATE INDEX IF NOT EXISTS vehicle_sales_seller_idx ON vehicle_sales (seller_id, created_at DESC);
CREATE INDEX IF NOT EXISTS vehicle_sales_buyer_idx ON vehicle_sales (buyer_id, created_at DESC);
-- A completed sale is also a transfer: transfers.sale_id links the two.
ALTER TABLE transfers ADD COLUMN IF NOT EXISTS sale_id text REFERENCES vehicle_sales(id);

-- ---------------- A new car bought from a dealership (first registration) ----------------
-- The Authority registers a brand-new vehicle to its FIRST owner only against the bank's signed receipt:
-- the right payer, the right payee (the dealership that asks), and the right amount. `payment_id` is
-- unique, so one payment can never register two cars and a replayed receipt changes nothing.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS first_owner_id text;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS trim text;
CREATE TABLE IF NOT EXISTS first_registrations (
  id               text PRIMARY KEY,
  plate            text NOT NULL REFERENCES vehicles(plate),
  owner_id         text NOT NULL,
  dealer           text NOT NULL,
  price            bigint NOT NULL CHECK (price > 0),
  payment_id       text NOT NULL UNIQUE,
  order_reference  text,
  jisr_request_id  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS first_registrations_owner_idx ON first_registrations (owner_id, created_at DESC);
