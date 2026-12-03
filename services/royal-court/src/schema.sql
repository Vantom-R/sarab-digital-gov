-- The Presidency — the presidential decrees, and nothing else. (The service id stays royal-court: an
-- internal code name, like "sarab" itself.)
-- It holds no person's record: the only data here is what the President published himself.
CREATE TABLE IF NOT EXISTS decrees (
  number           text PRIMARY KEY,                -- RD-<year>-<4 digits>
  kind             text NOT NULL CHECK (kind IN ('general','naturalisation')),
  title            jsonb NOT NULL,
  body             jsonb NOT NULL,
  -- A naturalisation decree NAMES the person it is for; the Civil Registry refuses to issue a national
  -- ID for the reason "naturalisation" unless a decree names exactly that person.
  subject_name     jsonb,
  issued_by        text NOT NULL,                   -- the royal national ID (the actor, as audited)
  lang             text CHECK (lang IN ('ar','en')),
  document         text NOT NULL,                   -- the exact text that was signed
  document_sha256  text NOT NULL,
  signature        text NOT NULL,                   -- JWS by the Presidency's key (typ sarab-royal-decree+jwt)
  signed_kid       text NOT NULL,
  jisr_request_id  text NOT NULL,
  published_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS decrees_published_idx ON decrees (published_at DESC);

-- One number series per year, allocated inside the same transaction as the decree.
CREATE TABLE IF NOT EXISTS decree_numbers (year integer PRIMARY KEY, last integer NOT NULL DEFAULT 0);
