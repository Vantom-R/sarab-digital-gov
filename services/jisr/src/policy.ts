// Jisr routing table and access policy (seeded into jisr_db on start-up).
// A request is allowed only if a rule matches: client + target + method + path + purpose,
// and — when requires_consent — the request carries a consent id.
// `method` may list several methods ("GET|POST"); a path ending in "/**" also matches deeper paths.
import { RECORD_MINISTRIES, RECORD_PURPOSE } from '#shared/records.ts';
import { DEALERS } from '#shared/dealers.ts';

export const MEMBER_URLS: Record<string, string> = {
  'mithaq': 'http://identity:3000',
  'civil-registry': 'http://civil-registry:3000',
  'idhn': 'http://consent:3000',
  'bank-alwaha': 'http://bank-alwaha:3000',
  'education': 'http://education:3000',
  'health': 'http://health:3000',
  'labor': 'http://labor:3000',
  'property': 'http://property:3000',
  'royal-court': 'http://royal-court:3000',
  // One container per car dealership (services/dealership), each its own member.
  ...Object.fromEntries(DEALERS.map((d) => [d.id, `http://${d.id}:3000`])),
};

export interface RuleSeed {
  client: string;
  target: string;
  method: string;
  path_pattern: string;
  purposes: string[];
  requires_consent?: boolean;
  description: string;
}

export const RULES: RuleSeed[] = [
  {
    client: 'mithaq', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id',
    purposes: ['authentication', 'citizen-self-service', 'credential-issuance', 'delegation-check', 'birth-notification', 'assisted-service', 'adulthood-check'],
    description: 'Mithaq reads the civil record to sign citizens in, show them their data, issue credentials, check a proposed delegate is an adult, check the parents a hospital names in a birth report, and derive an "over 18" proof when another member asks for one',
  },
  {
    client: 'idhn', target: 'mithaq', method: 'POST', path_pattern: '/x/presentations',
    purposes: ['consent-fulfilment'], requires_consent: true,
    description: 'The consent service asks Mithaq for a selective-disclosure presentation of approved claims only',
  },
  {
    client: 'bank-alwaha', target: 'idhn', method: 'POST', path_pattern: '/x/requests',
    purposes: ['account-opening', 'kyc-refresh'],
    description: 'Bank Al-Waha asks a citizen for consent (checked against the regulator allow-list)',
  },
  {
    client: 'bank-alwaha', target: 'idhn', method: 'GET', path_pattern: '/x/consents/:id/presentation',
    purposes: ['account-opening', 'kyc-refresh'], requires_consent: true,
    description: 'Bank Al-Waha fetches the proof the citizen approved',
  },
  // ---- Phase 2 ministries: Mithaq shows citizens their own data ----
  {
    client: 'mithaq', target: 'education', method: 'GET', path_pattern: '/x/persons/:id/education',
    purposes: ['citizen-self-service'],
    description: 'Mithaq shows a citizen their own qualifications',
  },
  {
    client: 'mithaq', target: 'health', method: 'GET', path_pattern: '/x/persons/:id/health',
    purposes: ['citizen-self-service'],
    description: 'Mithaq shows a citizen their own health summary (no other client or purpose may read health data)',
  },
  {
    client: 'mithaq', target: 'labor', method: 'GET', path_pattern: '/x/persons/:id/employment',
    purposes: ['citizen-self-service'],
    description: 'Mithaq shows a citizen their own employment and social-insurance record',
  },
  {
    client: 'mithaq', target: 'labor', method: 'POST', path_pattern: '/x/credentials/employment',
    purposes: ['credential-issuance'], requires_consent: true,
    description: 'Mithaq (as the citizen’s wallet) obtains a Labor-signed employment credential to fulfil a consent',
  },
  {
    client: 'mithaq', target: 'property', method: 'GET', path_pattern: '/x/persons/:id/assets',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'Mithaq shows a citizen their own vehicles and properties — or a delegate / a service-centre employee serving them',
  },
  // ---- Phase 3: life events and delegation ----
  {
    client: 'mithaq', target: 'property', method: 'POST', path_pattern: '/x/vehicles/:plate/renewals',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'Renew a vehicle registration — by the owner, a delegate holding a Mithaq-signed mandate, or a service-centre employee in a confirmed counter session',
  },
  {
    client: 'mithaq', target: 'health', method: 'POST', path_pattern: '/x/birth-notifications',
    purposes: ['birth-notification'],
    description: 'A hospital reports a birth (hospital staff, named in on_behalf_of, use the staff portal) — mother, father, sex, date; no name yet',
  },
  {
    client: 'civil-registry', target: 'health', method: 'GET', path_pattern: '/x/birth-notifications/:id',
    purposes: ['birth-registration'],
    description: 'After a birth event, the Civil Registry pulls the notification details it needs to register the child',
  },
  {
    client: 'labor', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id',
    purposes: ['benefit-eligibility'],
    description: 'After a newborn is registered, Social Insurance reads the child’s record (parents) to award child benefit automatically',
  },
  {
    client: 'mithaq', target: 'civil-registry', method: 'GET|POST', path_pattern: '/x/births/**',
    purposes: ['birth-naming'],
    description: 'A parent (signed in to Mithaq) sees the births waiting for a name, proposes a name, or confirms the name the other parent proposed',
  },
  {
    client: 'mithaq', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id/name',
    purposes: ['news-feed'],
    description: 'Mithaq reads ONLY the name of each person an event is about, to post it to the operator’s Telegram news feed',
  },
  // ---- Civil registration by staff (naturalisation, a person missing from the registry) ----
  {
    client: 'mithaq', target: 'civil-registry', method: 'POST', path_pattern: '/x/persons',
    purposes: ['civil-registration'],
    description: 'A registrar (service-centre employee or administrator, named in on_behalf_of) enters a new adult citizen; the Civil Registry allocates the national ID',
  },
  // ---- Record maintenance by ministry staff ("Manage citizen"); each call also needs a Mithaq staff token ----
  ...Object.values(RECORD_MINISTRIES).map((m): RuleSeed => ({
    client: 'mithaq', target: m.target, method: 'GET|POST|PUT|DELETE', path_pattern: '/x/records/persons/:id/**',
    purposes: [RECORD_PURPOSE],
    description: `A ${m.name.en} employee (named in on_behalf_of, with a Mithaq-signed staff token for scope ${m.scope}) reads or changes a person's ${m.name.en} records`,
  })),
  {
    client: 'mithaq', target: 'civil-registry', method: 'GET', path_pattern: '/x/records/search',
    purposes: [RECORD_PURPOSE],
    description: 'A Civil Registry employee looks a person up by name (at most 20 results; the search itself is audited)',
  },
  {
    client: 'health', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id',
    purposes: ['care-assignment'],
    description: 'After an address change, Health reads the new address to assign the nearest health centre',
  },
  {
    client: 'property', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id',
    purposes: ['ownership-transfer'],
    description: 'Before a vehicle changes hands, the Property Authority checks that the new owner exists, is alive and is an adult',
  },
  // ---- Selling a vehicle between two citizens ----
  {
    client: 'mithaq', target: 'property', method: 'GET', path_pattern: '/x/persons/:id/vehicle-sales',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'A citizen (or their delegate, or a service-centre employee serving them) sees the vehicle sales they are part of, as seller and as buyer',
  },
  {
    client: 'mithaq', target: 'property', method: 'POST', path_pattern: '/x/vehicles/:plate/sales/quote',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'Prepare a vehicle sale: the Authority checks seller, buyer and vehicle and writes the contract to be signed (nothing is stored yet)',
  },
  {
    client: 'mithaq', target: 'property', method: 'POST', path_pattern: '/x/vehicles/:plate/sales',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'Create the offer with the seller’s signature on the contract (a delegate needs the "vehicles.sell" scope in their mandate)',
  },
  {
    client: 'mithaq', target: 'property', method: 'POST', path_pattern: '/x/vehicle-sales/:id/**',
    purposes: ['citizen-self-service', 'delegated-service', 'assisted-service'],
    description: 'The buyer accepts (signing the same contract) or declines, or the seller cancels while the buyer has not answered',
  },
  {
    client: 'property', target: 'mithaq', method: 'GET', path_pattern: '/x/persons/:id/adulthood',
    purposes: ['adulthood-check'],
    description: 'Before a sale, the Property Authority asks Mithaq for an "over 18" proof about the buyer — a signed yes/no, never a birth date',
  },
  {
    client: 'property', target: 'mithaq', method: 'GET', path_pattern: '/x/citizens/:id/signing-keys',
    purposes: ['signature-check'],
    description: 'The Property Authority fetches a citizen’s public signing keys to verify their signature on a sale contract itself',
  },
  {
    client: 'property', target: 'civil-registry', method: 'GET', path_pattern: '/x/persons/:id/name',
    purposes: ['ownership-transfer'],
    description: 'In a vehicle sale each party is shown the other party’s NAME only, read at the source',
  },
  // ---- Buying a NEW car from a dealership, paid from the citizen's own bank account ----
  // Every dealership gets exactly the same four rules, and nothing else: it can ask the citizen for the
  // data on its own list, ask the bank for money, ask how its own payment went, and have the car
  // registered. It cannot read a balance, a salary, a birth date or anyone else's payment.
  ...DEALERS.flatMap((d): RuleSeed[] => [
    {
      client: d.id, target: 'idhn', method: 'POST', path_pattern: '/x/requests',
      purposes: ['vehicle-purchase'],
      description: `${d.name.en} asks a citizen for the name, "over 18" proof and address it needs to register a car (checked against the regulator's list for car dealerships AND this company's own list)`,
    },
    {
      client: d.id, target: 'idhn', method: 'GET', path_pattern: '/x/consents/:id/presentation',
      purposes: ['vehicle-purchase'], requires_consent: true,
      description: `${d.name.en} fetches the proofs the citizen approved`,
    },
    {
      client: d.id, target: 'bank-alwaha', method: 'POST', path_pattern: '/x/payments',
      purposes: ['vehicle-payment'], requires_consent: true,
      description: `${d.name.en} asks the citizen's bank for the price of the car; the answer says nothing about the account or its balance`,
    },
    {
      client: d.id, target: 'bank-alwaha', method: 'GET', path_pattern: '/x/payment-requests/:id',
      purposes: ['vehicle-payment'],
      description: `${d.name.en} asks how its OWN payment request ended (and gets the bank's signed receipt once it was paid)`,
    },
    {
      client: d.id, target: 'property', method: 'POST', path_pattern: '/x/vehicles/first-registration',
      purposes: ['first-registration'], requires_consent: true,
      description: `${d.name.en} has the car registered to its first owner, handing over the bank's signed receipt`,
    },
    {
      client: 'bank-alwaha', target: d.id, method: 'POST', path_pattern: '/x/payments/:id/settled',
      purposes: ['vehicle-payment'],
      description: `The bank tells ${d.name.en} that its payment request was paid (only the payee is told)`,
    },
  ]),
  // ---- The citizen's own money at Bank Al-Waha, through Mithaq ----
  {
    client: 'mithaq', target: 'bank-alwaha', method: 'GET', path_pattern: '/x/persons/:id/banking',
    purposes: ['citizen-self-service'],
    description: 'Mithaq shows a citizen their own balance, transactions, payment requests and loans (and the read appears in their own access log)',
  },
  {
    client: 'mithaq', target: 'bank-alwaha', method: 'POST', path_pattern: '/x/payment-requests/:id/**',
    purposes: ['payment-approval'],
    description: 'The citizen approves a payment (signing the authorisation with their own key, after a fresh confirmation) or declines it',
  },
  {
    client: 'mithaq', target: 'bank-alwaha', method: 'POST', path_pattern: '/x/loan-applications',
    purposes: ['loan-application'],
    description: 'The citizen applies for a personal loan at their bank',
  },
  {
    client: 'mithaq', target: 'bank-alwaha', method: 'POST', path_pattern: '/x/loans/:id/**',
    purposes: ['loan-application'],
    description: 'The citizen accepts a loan offer (signing the agreement) or turns it down',
  },
  {
    client: 'bank-alwaha', target: 'labor', method: 'GET', path_pattern: '/x/persons/:id/employment-proof',
    purposes: ['loan-assessment'],
    description: 'For a loan decision the bank gets "employed: yes/no" and an income BRACKET, signed by the Ministry of Labor — there is no rule that lets it read the employment record or the exact salary',
  },
  {
    client: 'bank-alwaha', target: 'mithaq', method: 'GET', path_pattern: '/x/persons/:id/adulthood',
    purposes: ['adulthood-check'],
    description: 'Before lending, the bank asks Mithaq for an "over 18" proof — a signed yes/no, never a birth date',
  },
  {
    client: 'bank-alwaha', target: 'mithaq', method: 'GET', path_pattern: '/x/citizens/:id/signing-keys',
    purposes: ['signature-check'],
    description: 'The bank fetches a citizen’s public signing keys to verify their signature on a payment authorisation or a loan agreement itself',
  },
  // ---- The President and the Presidency ----
  // Two rules, and no others: the Court can be given a decree to sign, and the Civil Registry can read
  // one back. Nothing leads FROM the Presidency to any register, ministry, bank or consent service, so
  // the Presidency — and the President through it — cannot reach a single citizen's record.
  {
    client: 'mithaq', target: 'royal-court', method: 'POST', path_pattern: '/x/decrees',
    purposes: ['royal-decree'],
    description: 'The President (signed in to Mithaq, acting for himself) issues a presidential decree; the Presidency signs it with its own key and publishes it',
  },
  {
    client: 'civil-registry', target: 'royal-court', method: 'GET', path_pattern: '/x/decrees/:number',
    purposes: ['decree-check'],
    description: 'Before issuing a national ID for the reason "naturalisation", the Civil Registry reads the presidential decree the registrar named and verifies the Presidency’s signature on it',
  },
];

/** Purposes that need a Mithaq-signed act-as token (the delegation mandate) — checked by Jisr itself. */
export const DELEGATED_PURPOSES = ['delegated-service', 'assisted-service'];

export function matchPath(pattern: string, path: string): boolean {
  const pathname = path.split('?')[0]!;
  if (pathname.split('/').some((seg) => seg === '..' || seg === '.')) return false;
  const deep = pattern.endsWith('/**');
  const base = deep ? pattern.slice(0, -3) : pattern;
  const re = new RegExp('^' + base.split('/').map((seg) => (seg.startsWith(':') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('/') + (deep ? '(?:/[^/]+)*' : '') + '$');
  return re.test(pathname);
}

/** Does a rule's method field ("GET" or "GET|POST|…") allow this method? */
export const methodAllowed = (ruleMethod: string, method: string) => ruleMethod.split('|').includes(method);
