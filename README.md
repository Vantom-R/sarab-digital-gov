# Kingdom of Brennmark — a fully digital government (learning prototype)

> **Fictional country, fake data only.** The Kingdom of Brennmark (مملكة برينمارك), its ministries, its
> citizens and its King are invented. Every person in the seed data is generated. Nothing here is
> affiliated with, or modelled on the branding of, any real government, monarchy or company.
>
> The currency is the **Crown** (تاج), the people are **Brennish** (برينماركي) and the nationality code is
> the fictional **BMK**. Inside the code the project keeps its original code name **sarab**: the Docker
> project, container and volume names, database names, cookie and header names, JWT `typ` values, event
> subjects and the repository name are unchanged, because renaming them would invalidate existing
> signatures, sessions and passkeys. Documents signed before the rename keep the text they were signed
> with; only new ones carry the new name.

---

## What Brennmark is

Brennmark is a small, architecturally honest prototype of a digital state, built to learn how the pieces
of a real e-government fit together: digital identity, ministries that each own their data, a secure data
exchange layer, citizen consent, selective-disclosure proofs, a tamper-evident audit log, life events that
flow between ministries without forms, delegation — and a monarch whose privileges stop at his own
affairs.

It is a **learning prototype**, not production software. It was built with **Claude Code** (Anthropic's
coding agent) under the author's direction, and it contains **fake data only**.

## The pieces

| Piece | Name | What it does |
|---|---|---|
| Digital identity | **Mithaq** (ميثاق) | Passkeys (WebAuthn), a password + one-time-code fallback, sessions, one key pair per citizen, document signatures, credential issuer |
| Data exchange layer | **Jisr** (جسر) | X-Road style: every service-to-service request is signed, checked against an access policy and written to a hash-chained audit log |
| Consent | **Idhn** (إذن) | A company asks for specific claims; the regulator's allow-list is enforced automatically; the citizen approves, denies or revokes |
| Ministries | Civil Registry, Education, Health, Labor & Social Insurance, Property & Vehicles | Each with its own database and no direct access to the others |
| Event bus | NATS JetStream | Life events ("a baby was born") reach every ministry that needs them; signed, least-privilege, audited |
| Demo company | **Bank Al-Waha** (بنك الواحة) | Opens an account with no forms: identity + consent + a selective-disclosure proof. Holds the citizens' balances and transaction history, moves money only on the citizen's own signature, and lends from proofs alone |
| Demo companies | **Seven car dealerships** | Private companies selling the real car brands. Each has its own service, database, key, private network and allowed-data list |
| Royal Court | **الديوان الملكي** (الديوان) | Holds the key that signs **royal decrees**, and nothing else: every decree is published with its signature for anyone to verify, and no access rule leads from the Court to any register, ministry, bank or consent service |
| Web portal | — | Arabic (right-to-left) first, and English; citizen, bank, service-centre and admin views |

## Architecture in brief

* **Jisr, the exchange layer.** Ministries cannot reach each other directly: each one sits on its own
  private network shared only with Jisr. A request is a signed token (EdDSA) naming the caller, the
  target, the purpose and the citizen. Jisr checks it against the access policy, forwards it, verifies the
  target's signed answer and records the exchange. Citizens see every access to their data under
  "Who accessed my data".
* **Idhn, consent.** A bank asks for claims such as "over 18" or "income bracket". Idhn shows the
  citizen exactly what is asked and refuses anything outside the regulator's allow-list. Consent can be
  revoked, after which no further proof is released.
* **Selective-disclosure proofs (SD-JWT).** The bank receives a signed proof that reveals only the
  approved claims; the rest are salted digests. A 16-year-old is refused without the bank ever seeing a
  birth date. Several issuers sign their own claims (for example Labor signs the employment claim), and
  the proof is bound to a key kept on the citizen's device.
* **Hash-chained audit log with anchors.** Every Jisr entry contains the hash of the previous one, so
  editing or deleting an entry breaks the chain at exactly that point. Jisr's database user may only read
  and append to the log, and an append-only trigger guards it as well. Every hour a separate operations
  container takes Jisr's signed chain head (an *anchor*), recomputes the whole chain, checks it against
  every earlier anchor and can post a copy outside the server. The admin page has a *tamper demo* that
  edits a copy of the log and shows the verifier catching it.
* **Life events.** When a hospital reports a birth, the parents name the baby, the Civil Registry issues
  an ID, Health opens a file and Social Insurance starts the child benefit. Nobody fills in a form. Each
  step is an event on the bus, and each citizen gets an inbox message.
* **Delegation.** A citizen can grant a signed mandate with limited scopes (for example, a son renewing
  his elderly father's car registration). The mandate is checked on every request and can be revoked at
  any time.
* **Assisted channel.** A service-centre employee can serve a citizen only after the citizen confirms with
  a one-time code. Every action is recorded with the employee's ID and reported to the citizen.
* **Selling a vehicle between two citizens.** The seller picks one of their own vehicles, the buyer's
  national ID and the agreed price. The Property & Vehicles Authority checks that they own it, that its
  registration is valid, that no other sale is open for it, and that the buyer is an adult — an
  "over 18: yes" proof from Mithaq, never a birth date — and writes the contract; the seller is shown the
  buyer's name to confirm, and nothing else. Both parties sign that same contract with their own keys, and
  only once both signatures verify does ownership move, in one transaction. "One open sale per vehicle" is
  a database guarantee, so two buyers can never both be promised the same car. An offer expires by itself
  after 72 hours, the seller can cancel until the buyer accepts, a delegate needs a separate "sell"
  permission, and a service-centre employee can do it for a citizen who is present.
* **Buying a new car from a dealership.** The citizen browses a company's showroom and presses Buy. The
  company asks, through Idhn, for the least it needs to register the car: name, an "over 18: yes/no" proof
  and an address — never a birth date, and nothing about money. It then asks the citizen's bank for the
  price; the answer says only that a request was created, never the balance. The citizen approves the
  payment in the portal with a fresh confirmation (passkey, or password + one-time code) and signs the
  bank's own authorisation text with their own key; the bank verifies that signature itself, debits in one
  conditional transaction that can never go below zero, and hands the company a **signed receipt**. Only
  then does the Property & Vehicles Authority register the car to the buyer as its first owner — checking
  the receipt (right payer, payee and amount), that the company is the dealer for that make, and that the
  buyer is an adult. One payment can register at most one car, ever.
* **Money and personal loans.** Every citizen's account has a balance and a transaction history, which the
  citizen sees through Mithaq, so each look is an audited exchange in their own "who accessed my data". A
  personal loan is decided from **proofs only**: "employed: yes/no" and an income bracket, both signed by
  the Ministry of Labor. There is no access rule by which the bank could read the employment record or the
  exact salary — and the proof itself carries no amount. The bank approves or declines with a clear reason,
  the citizen accepts by signing the agreement, and the money is in the account at once, to spend wherever
  they like. The bank and the dealership never talk about the citizen beyond that one payment request.
* **The King, and what a privilege may be.** Brennmark is a kingdom, and the King is a **citizen**:
  national ID `1111111111` (the one documented exception to the check digit every other ID must pass), the
  same sign-in, the same consent screens, the same audit entries. His display name is never hard-coded —
  it comes from `KING_NAME` in `.env`, and the Civil Register applies it on every start. What is royal is
  only about **his own affairs**: his account at the bank is the **Royal Treasury**, shown as
  "Royal Treasury: unlimited" with a running total spent, and a payment from it is never refused for lack
  of funds (every movement is still recorded, and `balance >= 0` stays a database check for every account);
  he can buy any car from any dealership with no balance check and no loan; and limits that protect a
  customer from themselves — an income-bracket loan limit, one loan at a time — do not bind him (the
  database indexes exempt exactly that one ID). He gets **no** access to anybody else's data: no royal
  staff role, no royal access rule, no royal read anywhere in the code. The red-team suite tries all of it.
* **Royal decrees, published with their signature.** The King writes a decree in both languages; the Royal
  Court signs the exact published text with the Court's own key and publishes it. Anyone — signed in or
  not — can read every decree, fetch the Court's public key and verify a signature, or paste an altered
  text and watch the check fail. A **naturalisation** is an act of the King: the decree names the person,
  a registrar enters its number, and the Civil Registry verifies the Court's signature, that the decree is
  a naturalisation issued by the King, that its text is unaltered, that it names this very person, and
  that it has never been used — only then is a national ID issued. Whoever held the Court's key could sign
  decrees, and nothing more: a decree is a public text, the Court can read nobody's records, and turning a
  decree into citizenship needs a registrar as well.
* **A real vehicle catalog.** The vehicle register uses real makes and models — 39 makes and 254 models
  with their body types and the model years each was sold in, named in Arabic and English — the one piece
  of non-fictional data in Brennmark. A record stores the catalog codes, so one catalog change renames every
  record in both languages, and the staff form offers make → model → year → colour with no free text.
* **Operations.** A monitor (containers, health, errors, disk, memory), encrypted backups with a restore
  test, a maintenance mode for planned redeploys, and alerts. Everything runs in Docker Compose, and the
  databases have no published ports.
* **Messages, in the person's own language and without emojis.** Every message a person's action causes — a
  one-time code, a news-feed message — is written in the language that person's portal was using: the portal
  sends it with each request (`x-sarab-lang`, `ar` or `en` only) and it travels on as a signed Jisr claim and
  a signed event field. Messages nobody triggered (alerts, maintenance notices, audit anchors, the daily
  report, backups) use `NOTIFY_DEFAULT_LANG` from `.env`. A government writes words, not symbols: each
  message is one **bold heading** ("رمز تحقق" / "Verification code", "تنبيه" / "Alert", "خبر حكومي" /
  "Government notice", …) and plain lines under it, every field escaped, so no field can fake a heading.

More detail: [docs/architecture.md](docs/architecture.md).

## Run it locally

You need Docker with Compose v2, `make`, and about 3 GB of free RAM (39 containers). Linux is tested; on macOS or Windows
use Docker Desktop.

```sh
git clone https://github.com/Vantom-R/sarab-digital-gov.git
cd sarab-digital-gov
make init      # creates keys, the trust list and .env with random passwords (DEMO_MODE=true)
make up        # builds and starts every container, then waits until all are healthy
```

Then open **http://localhost:18090**.

* **Demo citizens.** With `DEMO_MODE=true` the sign-in page lists the demo citizens and their shared
  password. The password is generated by `make init` and stored in `.env`:
  * Layla Al-Murjani `1100000049`: the bank demo.
  * Yousef Al-Nakhli `1100000056`: aged 16, so the bank refuses him without seeing his birth date.
  * Omar Al-Nakhli `1100000031`: acts for his father Saleh as a delegate.
  * Saleh Al-Nakhli `1100000015`: elderly father; delegation and service-centre demos.
  * The King `1111111111`: the Royal Treasury, buying any car, and issuing royal decrees.
  * Money: Layla has 38,000 Crowns (enough for a loan demo, not for a new car), Omar 2,800 (the
    "not enough balance" case), Saleh 96,000 and Aminah 158,000 — so buying a car, being refused, and
    taking a loan first can all be demonstrated with the seeded citizens.
  * The rest of the generated population: run `make citizens` to list them.
* **One-time codes.** Every code (sign-in, activation, service-centre) normally goes to a Telegram chat,
  standing in for SMS. Without a bot configured, the notifier runs in **console mode** and prints every
  message: `docker compose logs -f notifier`. To use Telegram, put your own bot token and chat ID in `.env`.
* **Staff.** `admin` (password `ADMIN_PASSWORD` in `.env`) and the service-centre employee `clerk`
  (`CLERK_PASSWORD`), each followed by a one-time code.
* **Tests.** `make e2e` (end-to-end API tests), `make a11y` (browser accessibility tests), `make redteam`
  and `make redteam-inside` (attacks). Tests use a dedicated automated-test staff account and a short-lived
  test ticket, so they never send codes.
* If your Docker needs root: `make up DOCKER="sudo docker"`. `make help` lists every command.
* Port 18090 taken, or a second copy on the same machine? Before `make init`, create `.env` with, for
  example, `GATEWAY_PORT=18190` and `COMPOSE_PROJECT_NAME=sarab2`. The portal is then at
  http://localhost:18190, and the containers, volumes and images are all named `sarab2`, so the two copies
  share nothing.
* `all predefined address pools have been fully subnetted`: the stack uses 38 small Docker networks (one per
  member and per database, for isolation), and Docker's default pools run out after about 30 networks on a
  machine. Remove unused networks (`docker network prune`), or give Docker more pools with
  `default-address-pools` in `/etc/docker/daemon.json`.

For a public deployment, set `DEMO_MODE=false`, your own `PUBLIC_ORIGIN` and `RP_ID`, and put a TLS
reverse proxy in front of the gateway (it listens on 127.0.0.1 only).

## Accessibility first

The portal was built for screen-reader users from the start, in Arabic and English:

* It aims at WCAG 2.2 AA and is built for **NVDA** (Windows) and **VoiceOver** (macOS and iOS); automated checks run with axe, and a manual NVDA / VoiceOver test script is included.
* Semantic HTML, one `h1` per page with focus moved to it on navigation, live-region announcements,
  error summaries whose items link to their fields in form order, and tables with captions.
* Right-to-left layout with logical CSS properties, forced-colours support, 320 px reflow, and a
  session-timeout warning (WCAG 2.2.1).
* Long lists have paging (20 per page) and filters, so a screen reader is not flooded.
* Every list of words is joined the way the current language joins lists (one shared helper over
  `Intl.ListFormat`), so an English page never shows an Arabic comma, and every amount is written with its
  currency in words ("48,000 Crowns" / "48,000 تاج") rather than a bare number or a symbol.
* `make a11y` runs axe, keyboard and focus tests in both languages. [docs/accessibility.md](docs/accessibility.md)
  has the manual NVDA and VoiceOver test script.

## Security testing (red team)

The project includes its own attack suites, run from the machine itself:

* `make redteam`: about 132 attacks through the gateway. They cover sign-in and one-time-code brute force and races, forged
  and altered session tokens, privilege escalation, other citizens' data (IDOR), consent and proof abuse,
  vehicle sales (selling a car you do not own, accepting an offer meant for someone else, two buyers at
  the same moment, replaying an acceptance), money (paying from someone else's account, two approvals of
  one payment at the same moment, spending more than the balance, a dealership asking for more data than
  it may, accepting someone else's loan offer), the King (guessing his password, getting his national ID
  or his unlimited balance, issuing a decree as somebody else, a tampered or rewritten decree, naturalising
  a person without a valid decree), injection, path traversal, SSRF, XSS, CORS and CSRF.
* `make redteam-inside`: 75 attempts in which an attacker who already controls one container (the gateway,
  the bank, the operations container, Jisr, Mithaq, a car dealership or the Royal Court) tries to go further — among them a
  compromised identity service trying to change the price after a sale contract was signed or the amount
  after a payment was authorised, to sign with its own key, or to pay someone else's bill from an account;
  a compromised dealership reading a balance or a salary, or registering a car with a receipt it signed
  itself; a compromised bank looking for an exact salary inside the proof it is allowed to get; a
  compromised Royal Court trying to read any citizen's record, pay itself from the Royal Treasury or
  register a citizen with a decree it just signed; and a compromised identity service issuing a royal
  decree in somebody else's name. It also includes a "perfect" audit-log rewrite on a copy restored from
  a backup.

Fixes made after these runs include:
* consent bound to its own request;
* an atomic consent decision (a race condition);
* timing-safe sign-in;
* a separate code budget for staff;
* a per-account sign-in slowdown that never locks anyone out;
* an audit log that the exchange layer itself cannot change;
* a minimal read-only Docker proxy for the monitor;
* message templates built by the notifier itself, so a compromised identity service cannot send arbitrary text;
* a sale contract whose signatures the Property Authority verifies itself, against the keys the identity
  service publishes, so not even that service can change a signed price or sign as the wrong person;
* payment authorisations that cover the amount and are verified by the bank itself, so no amount can be
  changed after the citizen signed it, and a payee that is told only whether it was paid — never why not;
* hourly off-server anchors.

In the most recent run, 130 of 132 gateway attacks and 75 of 75 inside-container attacks were blocked. The
remaining two are low-severity design trade-offs and are not described here.

## Honest notes

* A learning prototype built with Claude Code. Not audited, not for real people or real data.
* All data is fake: the seed generator (`packages/shared/src/seed.ts`) creates the citizens, families,
  records and ministries' data from scratch on first start. The one exception is the vehicle catalog
  (`packages/shared/src/vehicles.ts`): real makes and models, so the vehicle register looks like a real
  one. No real person, company or government is involved.
* No database dumps, backups or audit-log exports are included. `.env`, keys and secrets are created on
  your machine by `make init` and are never committed.

## License

[MIT](LICENSE).
