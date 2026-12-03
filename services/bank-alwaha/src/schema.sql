-- Bank Al-Waha (fictional private-sector app). It stores ONLY what the citizen agreed to share.
CREATE TABLE IF NOT EXISTS onboardings (
  id          text PRIMARY KEY,
  request_id  text UNIQUE,
  scenario    text NOT NULL,
  status      text NOT NULL CHECK (status IN ('started','completed','refused','declined','rejected_by_policy')),
  detail      jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  account_number  text PRIMARY KEY,
  national_id     text NOT NULL UNIQUE,
  full_name       jsonb NOT NULL,
  city            jsonb,
  consent_id      text NOT NULL,
  opened_at       timestamptz NOT NULL DEFAULT now(),
  last_kyc_at     timestamptz NOT NULL DEFAULT now(),
  kyc_status      text NOT NULL DEFAULT 'verified'
);

-- Phase 2: employment KYC (bracket only — the bank never gets the exact salary).
ALTER TABLE customers ADD COLUMN IF NOT EXISTS employment_status text;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS income_bracket jsonb;

-- Phase 6: nonce chosen when the bank asks (citizens with device-held keys sign over it at approval).
ALTER TABLE onboardings ADD COLUMN IF NOT EXISTS nonce text;

-- ---------------- Money: balances, transactions, payments and personal loans ----------------
-- Every citizen account is this bank's own record. A balance only ever changes inside a transaction that
-- also writes the matching transaction rows, and `balance >= 0` is a database CHECK: the bank cannot go
-- below zero even if the application code is wrong.
CREATE TABLE IF NOT EXISTS accounts (
  account_number  text PRIMARY KEY,
  holder_kind     text NOT NULL CHECK (holder_kind IN ('citizen','company')),
  national_id     text UNIQUE,                    -- citizens (NULL for a company account)
  member_id       text UNIQUE,                    -- companies: the Jisr member id of the business
  holder_name     jsonb NOT NULL,
  balance         bigint NOT NULL DEFAULT 0 CHECK (balance >= 0),   -- Sarabi dinars
  currency        text NOT NULL DEFAULT 'SRD',                      -- stored code (displayed as "Sarabi dinars" / "دينار سرابي")
  opened_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS transactions (
  id              bigserial PRIMARY KEY,
  account_number  text NOT NULL REFERENCES accounts(account_number),
  at              timestamptz NOT NULL DEFAULT now(),
  direction       text NOT NULL CHECK (direction IN ('in','out')),
  amount          bigint NOT NULL CHECK (amount > 0),
  balance_after   bigint NOT NULL,
  kind            text NOT NULL,                  -- opening | salary | pension | rent | purchase | loan …
  description     jsonb NOT NULL,
  counterparty    jsonb,
  reference       text                            -- payment id / loan id
);
CREATE INDEX IF NOT EXISTS transactions_account_idx ON transactions (account_number, at DESC, id DESC);

-- A business asks for money; the citizen approves it in Mithaq with a fresh confirmation and signs the
-- authorisation with their own key. The business never learns the balance — only whether it was paid.
CREATE TABLE IF NOT EXISTS payment_requests (
  id               text PRIMARY KEY,
  payee_member     text NOT NULL,
  payee_account    text NOT NULL REFERENCES accounts(account_number),
  payer_id         text NOT NULL,
  amount           bigint NOT NULL CHECK (amount > 0),
  description      jsonb NOT NULL,
  reference        text,                           -- the business's own order number
  consent_id       text,
  status           text NOT NULL CHECK (status IN ('pending','paid','declined','refused','expired')),
  reason           text,
  lang             text CHECK (lang IN ('ar','en')),
  contract         text NOT NULL,                  -- the authorisation text the citizen signs
  contract_sha256  text NOT NULL,
  signature        text,
  signed_by        text,
  receipt          text,                           -- the bank's signed receipt, handed to the payee
  jisr_request_id  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  expires_at       timestamptz NOT NULL,
  decided_at       timestamptz
);
CREATE INDEX IF NOT EXISTS payment_requests_payer_idx ON payment_requests (payer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS payment_requests_open_idx ON payment_requests (expires_at) WHERE status = 'pending';

-- Personal loans. The bank decides from PROOFS only: "employed: yes/no" and the income bracket, both
-- signed by the Ministry of Labor. The exact salary is never requested, received or stored.
CREATE TABLE IF NOT EXISTS loans (
  id                text PRIMARY KEY,
  national_id       text NOT NULL,
  account_number    text REFERENCES accounts(account_number),
  amount            bigint NOT NULL CHECK (amount > 0),
  term_months       integer NOT NULL CHECK (term_months > 0),
  rate_percent      numeric(4,1) NOT NULL,
  monthly_payment   bigint NOT NULL,
  total_payable     bigint NOT NULL,
  status            text NOT NULL CHECK (status IN ('offered','declined','active','cancelled','expired')),
  reason            text NOT NULL,                 -- approved | not_employed | over_limit | under_18 …
  employed          boolean,
  income_bracket    jsonb,                         -- the bracket the proof carried (never an amount)
  max_amount        bigint,
  agreement         text NOT NULL,
  agreement_sha256  text NOT NULL,
  signature         text,
  signed_by         text,
  lang              text CHECK (lang IN ('ar','en')),
  jisr_request_id   text NOT NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),
  expires_at        timestamptz NOT NULL,
  decided_at        timestamptz,
  disbursed_at      timestamptz
);
CREATE INDEX IF NOT EXISTS loans_person_idx ON loans (national_id, created_at DESC);
-- At most one loan waiting for an answer, and at most one running loan, per person.
CREATE UNIQUE INDEX IF NOT EXISTS loans_one_offered ON loans (national_id) WHERE status = 'offered';
CREATE UNIQUE INDEX IF NOT EXISTS loans_one_active ON loans (national_id) WHERE status = 'active';

-- The Presidential Treasury (packages/shared/src/royal.ts): the President's own account. It is never short of
-- money, so a payment from it is never refused for lack of funds; `balance` therefore stays 0 and what
-- it has spent is added up in `total_spent`. Every movement is still written to `transactions` like any
-- other account's (with balance_after 0: there is no balance to run down).
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS unlimited boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS total_spent bigint NOT NULL DEFAULT 0 CHECK (total_spent >= 0);

-- Which generation of seeded accounts this database holds.
CREATE TABLE IF NOT EXISTS bank_state (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
