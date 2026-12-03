// Government news feed: every life event and registry change is also posted to the operator's Telegram chat
// (same notifier and chat as the one-time codes), in short messages under the heading "خبر حكومي" /
// "Government notice" — codes carry the heading "رمز تحقق" / "Verification code", so the two are told
// apart by their headings (no emoji: a government does not send emojis).
//
// Each message says what happened, to whom (name + national ID), who did it (the citizen, or the employee
// ID) and when. Names are read from the Civil Registry through Jisr (purpose "news-feed", name only) — so
// those reads show in each citizen's "who accessed my data", like every other read.
//
// LANGUAGE: every wording below exists in Arabic and in English, and the message is written in the
// language the person's portal was using when they acted — the event carries it as a signed field
// (`lang`, ar | en; see packages/shared/src/lang.ts). Events nobody triggered (a deadline passing, a
// follow-up a ministry derives) carry the language of the action they came from, or the default.
//
// Delivery: messages are queued in feed_outbox (Mithaq's database) and sent one at a time, in order, as
// structured fields: the notifier builds the text itself (packages/shared/src/telegram-text.ts). The
// notifier paces everything it sends to the chat (Telegram's limits); when it answers "too fast" the message
// waits and is retried — nothing is dropped. Codes are never queued behind the feed: they go straight out.
//
// Tests never reach Telegram: while a test ticket is valid (make e2e / make a11y mint one, and expire it
// when they finish) or when a name carries a test-run tag, a message is stored as "mocked" and not sent.
// Tests read the mocked messages back through GET /api/identity/test/feed (with the ticket).
//
// New event types are covered automatically: an event without its own wording below gets a generic
// message built from its label in event-policy.ts. Only the types in NOT_IN_FEED are left out.
import { feedText as renderFeed, feedRequestProblem, type FeedRequest } from '#shared/telegram-text.ts';
import { asLang, defaultLang, isLang, type Lang } from '#shared/lang.ts';
import type { FastifyInstance } from 'fastify';
import type { Db } from '#shared/db.ts';
import { httpError } from '#shared/http.ts';
import { jisrCall } from '#shared/jisr.ts';
import { sha256hex } from '#shared/crypto.ts';
import { EVENT_TYPES } from '#shared/event-policy.ts';
import type { SarabEvent } from '#shared/events.ts';
import type { Bilingual } from '#shared/catalog.ts';
import { DELEGATION_SCOPES, amountText } from '#shared/catalog.ts';

/** Not news: a code is sent on its own; counter-session steps and session control are access, not life events. */
export const NOT_IN_FEED = new Set(['mithaq.activation.issued', 'mithaq.assisted.action', 'mithaq.admin.action']);

const TEST_TAG = /qa[0-9a-f]{6}/;
const date = (d: unknown) => String(d ?? '').slice(0, 10);
const bi = (ar: string, en: string): Bilingual => ({ ar, en });
const sex = (g: string) => (g === 'F' ? bi('أنثى', 'a girl') : bi('ذكر', 'a boy'));
/** The vehicle as an event carries it: the make and model names (both languages), year and plate. */
const vehicleOf = (d: any): Bilingual => {
  const mk = biOf(d.make);
  const mo = biOf(d.model);
  const year = d.year ? ` ${d.year}` : '';
  return bi(`${mk.ar} ${mo.ar}${year} — اللوحة ${d.plate ?? ''}`.trim(), `${mk.en} ${mo.en}${year} — plate ${d.plate ?? ''}`.trim());
};
/** A price in Sarabi dinars. */
const price = (n: unknown): Bilingual => bi(`السعر: ${amountText(Number(n), 'ar')}`, `Price: ${amountText(Number(n), 'en')}`);
/** Why a loan was declined, in words (the bank's reason code). */
const loanReason = (code: string, max: unknown): Bilingual => {
  const limit = bi(`الحد الأعلى لفئة دخله: ${amountText(Number(max), 'ar')}`, `Limit for this income bracket: ${amountText(Number(max), 'en')}`);
  const map: Record<string, Bilingual> = {
    approved: bi('مقبول', 'Approved'),
    approved_royal: bi('مقبول (الخزينة الرئاسية)', 'Approved (Presidential Treasury)'),
    not_employed: bi('السبب: ليس على رأس العمل (إثبات من وزارة العمل)', 'Reason: not employed (proof from the Ministry of Labor)'),
    over_limit: bi(`السبب: المبلغ أعلى من حد فئة الدخل. ${limit.ar}`, `Reason: the amount is above the income-bracket limit. ${limit.en}`),
    under_18: bi('السبب: لا يُمنح التمويل لمن هم أقل من 18 سنة', 'Reason: nobody under 18 can borrow'),
  };
  return map[code] ?? bi(`السبب: ${code}`, `Reason: ${code}`);
};
/** A bilingual value that came with the event (a city, a hospital, a job title), or an empty string. */
const biOf = (v: unknown): Bilingual => {
  const x = v as { ar?: unknown; en?: unknown } | null | undefined;
  return bi(typeof x?.ar === 'string' ? x.ar : '', typeof x?.en === 'string' ? x.en : '');
};

// ---- Names (Civil Registry, through Jisr, name only; cached 10 minutes) ----
const names = new Map<string, { name: Bilingual | null; at: number }>();
async function nameOf(id: string): Promise<Bilingual | null> {
  const hit = names.get(id);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  let name: Bilingual | null = null;
  try {
    const r = await jisrCall<{ name: Bilingual }>({ target: 'civil-registry', method: 'GET', path: `/x/persons/${id}/name`, purpose: 'news-feed', subject: id, onBehalfOf: 'self' });
    name = r.name;
  } catch { /* unknown person (e.g. removed) — the ID alone is shown */ }
  names.set(id, { name, at: Date.now() });
  if (names.size > 5000) names.delete(names.keys().next().value!);
  return name;
}

interface Draft { title: Bilingual; people: string[]; lines?: Bilingual[]; by: Bilingual | null }

function actorText(actor: unknown): Bilingual | null {
  const a = String(actor ?? '');
  if (a.startsWith('employee:')) return bi(`الموظف ${a.slice(9)}`, `employee ${a.slice(9)}`);
  return null;
}

/** What to say about one event (null = not news). `db` is Mithaq's (delegations live here). */
async function draft(db: Db, e: SarabEvent): Promise<Draft | null> {
  if (NOT_IN_FEED.has(e.type)) return null;
  const d = e.data ?? {};
  const emp = actorText(d.actor);
  const citizen = (id: string) => bi(`المواطن نفسه (${id})`, `the citizen themselves (${id})`);
  const registryAuto = bi('السجل المدني (تلقائيًا)', 'Civil Registry (automatically)');
  switch (e.type) {
    case 'registry.person.registered':
      return { title: bi('تسجيل مواطن جديد في السجل المدني', 'New citizen registered in the Civil Registry'), people: [d.national_id], by: emp };
    case 'mithaq.account.activated':
      return { title: bi('تفعيل حساب في ميثاق', 'Mithaq account activated'), people: e.subjects.slice(0, 1), by: citizen(e.subjects[0]!) };
    case 'registry.marriage.registered':
      return { title: bi('تسجيل زواج', 'Marriage registered'), people: d.spouses ?? e.subjects, lines: [bi(`تاريخ الزواج: ${date(d.married_on)}`, `Marriage date: ${date(d.married_on)}`)], by: emp };
    case 'registry.marriage.dissolved':
      return { title: bi('تسجيل طلاق', 'Divorce registered'), people: d.spouses ?? e.subjects, lines: [bi(`تاريخ الطلاق: ${date(d.divorced_on)}`, `Divorce date: ${date(d.divorced_on)}`)], by: emp };
    case 'health.birth.notified': {
      const g = sex(d.child_gender);
      const h = biOf(d.hospital);
      return {
        title: bi('إبلاغ المستشفى عن ولادة', 'Hospital reported a birth'),
        people: [d.mother_id, d.father_id].filter(Boolean),
        lines: [bi(`المولود: ${g.ar}، بتاريخ ${date(d.birth_date)}`, `Baby: ${g.en}, born ${date(d.birth_date)}`), ...(d.hospital ? [bi(`المستشفى: ${h.ar}`, `Hospital: ${h.en}`)] : [])],
        by: emp,
      };
    }
    case 'registry.birth.awaiting_name':
      return {
        title: bi('السجل المدني بانتظار اسم المولود', 'The Civil Registry is waiting for the baby’s name'),
        people: [d.mother_id, d.father_id].filter(Boolean),
        lines: [bi(`المهلة حتى ${date(d.name_deadline)}`, `Deadline: ${date(d.name_deadline)}`)],
        by: registryAuto,
      };
    case 'registry.birth.name_proposed': {
      const n = biOf(d.given_name);
      return {
        title: bi('اقتراح اسم للمولود', 'A name was proposed for the baby'),
        people: e.subjects,
        lines: [
          bi(`الاسم المقترح: ${n.ar}`, `Proposed name: ${n.en}`),
          d.awaiting ? bi(`بانتظار تأكيد ${d.awaiting}`, `Waiting for ${d.awaiting} to confirm`) : bi('يؤكده مقترِحه وحده', 'The parent who proposed it confirms it alone'),
        ],
        by: citizen(d.proposed_by),
      };
    }
    case 'registry.birth.named': {
      const g = biOf(d.given_name);
      const f = biOf(d.family_name);
      return {
        title: bi('اعتماد اسم المولود', 'The baby’s name is final'),
        people: e.subjects,
        lines: [bi(`الاسم: ${`${g.ar} ${f.ar}`.trim()}`, `Name: ${`${g.en} ${f.en}`.trim()}`)],
        by: d.how === 'deadline'
          ? bi('السجل المدني (انتهت المهلة فاعتُمد الاسم المقترح)', 'Civil Registry (the deadline passed, so the proposed name stands)')
          : citizen(d.confirmed_by),
      };
    }
    case 'registry.person.born':
      return {
        title: bi('تسجيل مولود في السجل المدني', 'Baby registered in the Civil Registry'),
        people: [d.national_id, d.mother_id, d.father_id].filter(Boolean),
        lines: [bi('صدر رقم الهوية الوطنية للمولود', 'The baby now has a national ID number')],
        by: bi('السجل المدني (تلقائيًا بعد اعتماد الاسم)', 'Civil Registry (automatically, once the name was final)'),
      };
    case 'registry.birth.name_overdue':
      return {
        title: bi('انتهت مهلة تسمية مولود', 'The deadline to name a baby has passed'),
        people: e.subjects,
        lines: [bi('لم يُقترح اسم بعد — ما زال بإمكان الوالدين التسمية', 'No name has been proposed yet — the parents can still choose one')],
        by: registryAuto,
      };
    case 'health.record.opened':
      return {
        title: bi('فتح ملف صحي للمولود', 'Health record opened for the baby'),
        people: [d.national_id],
        lines: [bi('سُجّلت لقاحات الولادة', 'The birth vaccinations were recorded')],
        by: bi('وزارة الصحة (تلقائيًا)', 'Ministry of Health (automatically)'),
      };
    case 'labor.benefit.awarded':
      return {
        title: bi('منح إعانة طفل', 'Child benefit awarded'),
        people: [d.payee_id, d.child_id].filter(Boolean),
        lines: [bi(`${amountText(Number(d.monthly_amount), 'ar')} شهريًا، دون طلب`, `${amountText(Number(d.monthly_amount), 'en')} a month, without an application`)],
        by: bi('التأمينات الاجتماعية (تلقائيًا)', 'Social Insurance (automatically)'),
      };
    case 'registry.address.changed': {
      const c = biOf(d.city);
      return { title: bi('تغيير عنوان', 'Address changed'), people: [d.national_id ?? e.subjects[0]], lines: [bi(`المدينة الجديدة: ${c.ar}`, `New city: ${c.en}`)], by: emp };
    }
    case 'registry.family.changed': {
      const what: Record<string, Bilingual> = {
        marital_status: bi('تصحيح الحالة الاجتماعية', 'Marital status corrected'),
        parents: bi('تغيير الأب أو الأم المسجَّل', 'Registered mother or father changed'),
        child_linked: bi('ربط طفل بوالده/والدته', 'A child was linked to a parent'),
        child_unlinked: bi('إزالة ربط طفل', 'A child link was removed'),
      };
      return { title: bi('تحديث روابط عائلية', 'Family links updated'), people: e.subjects, lines: [what[d.change] ?? bi(String(d.change), String(d.change))], by: emp };
    }
    case 'education.record.changed': {
      const n = biOf(d.level_name);
      const year = d.graduation_year ? ` (${d.graduation_year})` : '';
      const lv = n.ar ? bi(`${n.ar}${year}`, `${n.en}${year}`) : null;
      const what: Record<string, [Bilingual, Bilingual | null]> = {
        'degree.added': [bi('مؤهل جديد', 'New qualification'), lv],
        'degree.updated': [bi('تصحيح مؤهل', 'Qualification corrected'), lv],
        'degree.removed': [bi('حذف مؤهل', 'Qualification removed'), lv],
        'enrollment.set': [bi('تسجيل دراسة حالية', 'Current studies recorded'), null],
        'enrollment.ended': [bi('انتهاء دراسة حالية', 'Current studies ended'), null],
      };
      const [title, line] = what[d.action] ?? [bi('تحديث السجل التعليمي', 'Education record updated'), null];
      return { title, people: e.subjects, lines: line ? [line] : [], by: emp };
    }
    case 'labor.employment.changed': {
      const t = biOf(d.job_title);
      const em = biOf(d.job_employer);
      const job = bi([t.ar, em.ar].filter(Boolean).join(' — '), [t.en, em.en].filter(Boolean).join(' — '));
      const employer = biOf(d.employer);
      const what: Record<string, Bilingual> = {
        'job.added': bi('وظيفة جديدة', 'New job'),
        'job.ended': bi('انتهاء وظيفة', 'Job ended'),
        'job.updated': bi('تعديل وظيفة', 'Job corrected'),
        'job.removed': bi('حذف وظيفة', 'Job removed'),
        'status.set': bi('تغيير الوضع الوظيفي', 'Employment status changed'),
      };
      return {
        title: what[d.action] ?? bi('تحديث سجل العمل', 'Employment record updated'),
        people: e.subjects,
        lines: [
          ...(job.ar || job.en ? [job] : []),
          ...(d.action === 'job.ended' && d.end_date ? [bi(`آخر يوم: ${date(d.end_date)}`, `Last day: ${date(d.end_date)}`)] : []),
          bi(`جهة العمل الحالية: ${employer.ar || 'لا يوجد'}`, `Current employer: ${employer.en || 'none'}`),
        ],
        by: emp,
      };
    }
    case 'property.vehicle.registered':
      return { title: bi('تسجيل مركبة', 'Vehicle registered'), people: e.subjects, lines: [vehicleOf(d)], by: emp };
    case 'property.vehicle.transferred':
      return {
        title: bi('نقل ملكية مركبة', 'Vehicle ownership transferred'), people: [d.from_id, d.to_id].filter(Boolean),
        lines: [vehicleOf(d), bi(`من ${d.from_id} إلى ${d.to_id}`, `from ${d.from_id} to ${d.to_id}`)],
        by: emp,
      };
    // ---- Selling a vehicle between two citizens ----
    case 'property.vehicle.sale.offered': {
      const by = String(d.started_by ?? 'self');
      return {
        title: bi('عرض بيع مركبة', 'Vehicle offered for sale'), people: [d.seller_id, d.buyer_id].filter(Boolean),
        lines: [
          vehicleOf(d), price(d.price),
          bi(`البائع: ${d.seller_id}، المشتري: ${d.buyer_id}`, `Seller: ${d.seller_id}, buyer: ${d.buyer_id}`),
          bi(`بانتظار قبول المشتري حتى ${date(d.expires_at)}`, `Waiting for the buyer to accept, until ${date(d.expires_at)}`),
        ],
        by: by === 'self' ? citizen(d.seller_id)
          : by.startsWith('delegate:') ? bi(`المفوَّض ${by.slice(9)} نيابةً عن البائع`, `${by.slice(9)}, the delegate acting for the seller`)
            : bi(`الموظف ${by.slice(9)} (في مركز خدمة، بحضور البائع)`, `employee ${by.slice(9)} (at a service centre, with the seller present)`),
      };
    }
    case 'property.vehicle.sold': {
      const by = String(d.accepted_by ?? 'self');
      return {
        title: bi('بيع مركبة ونقل ملكيتها', 'Vehicle sold and ownership transferred'), people: [d.seller_id, d.buyer_id].filter(Boolean),
        lines: [
          vehicleOf(d), price(d.price),
          bi(`من ${d.seller_id} إلى ${d.buyer_id}`, `from ${d.seller_id} to ${d.buyer_id}`),
          bi('وقّع الطرفان العقد بمفتاحيهما، وتحققت الهيئة من التوقيعين', 'Both parties signed the contract with their own keys and the Authority verified both signatures'),
        ],
        by: by === 'self' ? citizen(d.buyer_id)
          : by.startsWith('delegate:') ? bi(`المفوَّض ${by.slice(9)} نيابةً عن المشتري`, `${by.slice(9)}, the delegate acting for the buyer`)
            : bi(`الموظف ${by.slice(9)} (في مركز خدمة، بحضور المشتري)`, `employee ${by.slice(9)} (at a service centre, with the buyer present)`),
      };
    }
    case 'property.vehicle.sale.declined':
      return {
        title: bi('رفض المشتري عرض بيع مركبة', 'Buyer declined a vehicle offer'), people: [d.seller_id, d.buyer_id].filter(Boolean),
        lines: [vehicleOf(d), price(d.price)], by: citizen(d.buyer_id),
      };
    case 'property.vehicle.sale.cancelled':
      return {
        title: bi('إلغاء عرض بيع مركبة', 'Vehicle offer cancelled'), people: [d.seller_id, d.buyer_id].filter(Boolean),
        lines: [vehicleOf(d), price(d.price)], by: citizen(d.seller_id),
      };
    case 'property.vehicle.sale.expired':
      return {
        title: bi('انتهت مهلة عرض بيع مركبة', 'A vehicle offer expired'), people: [d.seller_id, d.buyer_id].filter(Boolean),
        lines: [vehicleOf(d), bi(`لم يرد المشتري خلال ${d.hours} ساعة، والمركبة متاحة للبيع من جديد`, `The buyer did not answer within ${d.hours} hours; the vehicle can be offered again`)],
        by: bi('هيئة العقارات والمركبات (تلقائيًا)', 'Property & Vehicles Authority (automatically)'),
      };
    case 'property.vehicle.renewed': {
      const by = d.via === 'records' ? emp
        : String(d.on_behalf_of ?? '').startsWith('employee:') ? bi(`الموظف ${d.renewed_by} (في مركز خدمة)`, `employee ${d.renewed_by} (at a service centre)`)
          : d.on_behalf_of === 'self' ? citizen(d.renewed_by) : bi(`المفوَّض ${d.renewed_by} نيابةً عن المالك`, `${d.renewed_by}, the delegate acting for the owner`);
      return {
        title: bi('تجديد رخصة سير', 'Vehicle registration renewed'), people: e.subjects,
        lines: [vehicleOf(d), bi(`سارية حتى ${date(d.new_expiry)}`, `Valid until ${date(d.new_expiry)}`)],
        by,
      };
    }
    case 'property.record.changed': {
      const deed = d.deed_no ?? '';
      const what: Record<string, Bilingual> = {
        'vehicle.deregistered': bi(`إلغاء تسجيل مركبة: ${vehicleOf(d).ar}`, `Vehicle deregistered: ${vehicleOf(d).en}`),
        'property.added': bi(`تسجيل صك عقار ${deed}`, `Property deed ${deed} registered`),
        'property.updated': bi(`تصحيح صك عقار ${deed}`, `Property deed ${deed} corrected`),
        'property.removed': bi(`حذف صك عقار ${deed}`, `Property deed ${deed} removed`),
      };
      return { title: what[d.action] ?? bi('تحديث سجل العقارات والمركبات', 'Property and vehicles record updated'), people: e.subjects, by: emp };
    }
    case 'health.record.updated': {
      const reassigned = d.action === 'clinic.reassigned';
      const clinic = biOf(d.clinic);
      return {
        title: reassigned ? bi('تغيير المركز الصحي بعد تغيّر العنوان', 'Health centre changed after the address changed') : bi('تحديث ملف صحي', 'Health record updated'),
        people: e.subjects,
        lines: reassigned ? [clinic] : [bi('(دون تفاصيل طبية)', '(no medical details)')],
        by: reassigned ? bi('وزارة الصحة (تلقائيًا)', 'Ministry of Health (automatically)') : emp,
      };
    }
    case 'mithaq.delegation.granted':
    case 'mithaq.delegation.revoked': {
      const g = (await db.query('SELECT grantor, delegate, scopes, created_by, revoked_by FROM delegations WHERE id = $1', [d.delegation_id])).rows[0];
      if (!g) return null;
      const granted = e.type === 'mithaq.delegation.granted';
      const scopes = bi(
        (g.scopes as string[]).map((s) => DELEGATION_SCOPES[s]?.label.ar ?? s).join('، '),
        (g.scopes as string[]).map((s) => DELEGATION_SCOPES[s]?.label.en ?? s).join(', '),
      );
      const by = granted
        ? (g.created_by ? bi(`الموظف ${g.created_by} (في مركز خدمة، بحضور المواطن)`, `employee ${g.created_by} (at a service centre, with the citizen present)`) : citizen(g.grantor))
        : (String(g.revoked_by ?? '').startsWith('employee:') ? actorText(g.revoked_by) : citizen(g.revoked_by ?? g.grantor));
      return {
        title: granted ? bi('منح تفويض', 'Delegation granted') : bi('إلغاء تفويض', 'Delegation revoked'),
        people: [g.grantor, g.delegate],
        lines: [
          bi(`الصلاحيات: ${scopes.ar}`, `Permissions: ${scopes.en}`),
          bi(`الموكِّل: ${g.grantor}، المفوَّض: ${g.delegate}`, `Grantor: ${g.grantor}, delegate: ${g.delegate}`),
        ],
        by,
      };
    }
    // ---- Buying a new car from a dealership, and money at the bank ----
    case 'property.vehicle.first_registered': {
      const dealer = biOf(d.dealer_name);
      return {
        title: bi('تسجيل مركبة جديدة لأول مالك لها', 'New vehicle registered to its first owner'),
        people: e.subjects,
        lines: [
          vehicleOf(d), price(d.price),
          bi(`المعرض: ${dealer.ar}`, `Dealership: ${dealer.en}`),
          bi(`رخصة السير سارية حتى ${date(d.registration_expiry)}`, `Registration valid until ${date(d.registration_expiry)}`),
        ],
        by: bi('هيئة العقارات والمركبات، بعد تحقّقها من إيصال الدفع الموقَّع من البنك', 'Property & Vehicles Authority, after checking the bank’s signed payment receipt'),
      };
    }
    case 'bank.payment.requested': {
      const payee = biOf(d.payee_name);
      return {
        title: bi('طلب دفع من حساب بنكي', 'A payment was requested from a bank account'),
        people: e.subjects,
        lines: [bi(`المستفيد: ${payee.ar}`, `Payee: ${payee.en}`), price(d.amount), biOf(d.description)],
        by: bi(`${payee.ar} عبر بنك الواحة (بانتظار موافقة العميل)`, `${payee.en}, through Bank Al-Waha (waiting for the customer to approve)`),
      };
    }
    case 'bank.payment.completed': {
      const payee = biOf(d.payee_name);
      return {
        title: bi('تنفيذ دفع من حساب بنكي', 'Payment made from a bank account'),
        people: e.subjects,
        lines: [bi(`المستفيد: ${payee.ar}`, `Payee: ${payee.en}`), price(d.amount), biOf(d.description)],
        by: citizen(e.subjects[0]!),
      };
    }
    case 'bank.payment.declined': {
      const payee = biOf(d.payee_name);
      return {
        title: bi('رفض العميل طلب دفع', 'A customer declined a payment request'),
        people: e.subjects,
        lines: [bi(`المستفيد: ${payee.ar}`, `Payee: ${payee.en}`), price(d.amount)],
        by: citizen(e.subjects[0]!),
      };
    }
    case 'bank.payment.refused': {
      const payee = biOf(d.payee_name);
      return {
        title: bi('رُفض الدفع: الرصيد لا يكفي', 'Payment refused: not enough balance'),
        people: e.subjects,
        lines: [bi(`المستفيد: ${payee.ar}`, `Payee: ${payee.en}`), price(d.amount), bi('لم يُخصم أي مبلغ', 'Nothing was taken from the account')],
        by: bi('بنك الواحة', 'Bank Al-Waha'),
      };
    }
    case 'bank.loan.approved':
      return {
        title: bi('موافقة على تمويل شخصي', 'Personal loan approved'),
        people: e.subjects,
        lines: [
          price(d.amount),
          bi(`المدة: ${d.term_months} شهرًا، القسط ${amountText(Number(d.monthly_payment), 'ar')} شهريًا`, `Term: ${d.term_months} months, ${amountText(Number(d.monthly_payment), 'en')} a month`),
          bi('قرار مبني على إثباتات فقط: على رأس العمل وفئة الدخل، دون الراتب الدقيق', 'Decided from proofs only: employed and an income bracket, never the exact salary'),
        ],
        by: bi('بنك الواحة (بانتظار توقيع العميل)', 'Bank Al-Waha (waiting for the customer to sign)'),
      };
    case 'bank.loan.declined':
      return {
        title: bi('رفض طلب تمويل شخصي', 'Personal loan application declined'),
        people: e.subjects,
        lines: [price(d.amount), loanReason(String(d.reason ?? ''), d.max_amount)],
        by: bi('بنك الواحة', 'Bank Al-Waha'),
      };
    // ---- A presidential decree. Published openly, so the news feed says what it is, never a name. ----
    case 'royal.decree.published': {
      const subject = biOf(d.title);
      return {
        title: bi('صدور مرسوم رئاسي', 'A presidential decree was issued'),
        people: e.subjects,
        lines: [
          bi(`رقم المرسوم: ${d.number}`, `Decree no.: ${d.number}`),
          bi(`الموضوع: ${subject.ar}`, `Subject: ${subject.en}`),
          ...(d.kind === 'naturalisation' ? [bi('نوع المرسوم: تجنيس', 'Kind: naturalisation')] : []),
          bi('المرسوم ونصّه وتوقيعه منشورة للجميع في صفحة المراسيم الرئاسية', 'The decree, its text and its signature are published for everyone on the presidential decrees page'),
        ],
        by: bi('رئاسة الجمهورية (بمفتاحها)', 'Presidency (with its own key)'),
      };
    }
    case 'bank.loan.disbursed':
      return {
        title: bi('إيداع مبلغ تمويل شخصي', 'Personal loan paid into the account'),
        people: e.subjects,
        lines: [price(d.amount), bi(`القسط ${amountText(Number(d.monthly_payment), 'ar')} شهريًا`, `${amountText(Number(d.monthly_payment), 'en')} a month`)],
        by: citizen(e.subjects[0]!),
      };
    default: {
      // Any event type added later: its label from the event policy.
      const label = EVENT_TYPES[e.type]?.label ?? bi(e.type, e.type);
      return { title: label, people: e.subjects, by: emp };
    }
  }
}

/** One line of wording for the notifier: no control characters or newlines (the notifier refuses them). */
const clip = (v: unknown, max: number) => String(v ?? '').replace(/[\p{Cc}\p{Zl}\p{Zp}‎‏‪-‮⁦-⁩]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** The message (structured, for the notifier, which builds the text) and its text, with names looked up.
 *  Everything is picked in the event's language. Returns null when the event is not news. */
export async function feedText(db: Db, e: SarabEvent): Promise<{ text: string; payload: FeedRequest; test: boolean } | null> {
  const dr = await draft(db, e);
  if (!dr) return null;
  const lang: Lang = asLang(e.lang);
  const people = [...new Set(dr.people.filter((x): x is string => typeof x === 'string' && /^1\d{9}$/.test(x)))].slice(0, 4);
  const named = await Promise.all(people.map(async (id) => ({ id, name: (await nameOf(id))?.[lang] ?? null })));
  const payload: FeedRequest = {
    title: clip(dr.title[lang], 120) || (lang === 'ar' ? 'خبر' : 'Notice'),
    people: named.map((p) => ({ id: p.id, name: p.name ? clip(p.name, 80) || null : null })),
    lines: (dr.lines ?? []).map((l) => clip(l[lang], 200)).filter(Boolean).slice(0, 8),
    by: dr.by ? clip(dr.by[lang], 120) || null : null,
    at: new Date(e.at).toISOString(),
    lang,
  };
  const problem = feedRequestProblem(payload);
  if (problem) throw new Error(`news feed: message for ${e.type} would be refused (${problem})`);
  const text = renderFeed(payload);
  return { text, payload, test: named.some((p) => TEST_TAG.test(p.name ?? '')) || TEST_TAG.test(text) };
}

/** Is an automated test running? (A test ticket is valid; make e2e / make a11y expire it when they finish.) */
async function testRunning(db: Db): Promise<boolean> {
  return !!(await db.query('SELECT 1 FROM staff_test_tickets WHERE expires_at > now() LIMIT 1')).rowCount;
}

/** Called by the bus consumer for every event (idempotent per event id). */
export async function enqueueFeed(db: Db, e: SarabEvent): Promise<void> {
  if ((await db.query('SELECT 1 FROM feed_outbox WHERE event_id = $1', [e.id])).rowCount) return;
  const m = await feedText(db, e);
  if (!m) return;
  const mocked = m.test || process.env.FEED_DISABLED === '1' || (await testRunning(db));
  await db.query(
    "INSERT INTO feed_outbox (event_id, type, text, payload, status) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (event_id) DO NOTHING",
    [e.id, e.type, m.text, JSON.stringify(m.payload), mocked ? 'mocked' : 'queued'],
  );
}

/** Sends queued messages one at a time, oldest first; waits and retries instead of dropping. */
export function startFeedPump(db: Db, log: { error: (o: object, m: string) => void; info: (o: object, m: string) => void }): void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (let n = 0; n < 5; n++) {
        const m = (await db.query("SELECT id, payload, attempts, next_at <= now() AS due FROM feed_outbox WHERE status = 'queued' ORDER BY id LIMIT 1")).rows[0];
        if (!m || !m.due) return; // keep the order: the oldest message goes first, even when it has to wait
        if (!m.payload) { await db.query("UPDATE feed_outbox SET status = 'mocked', last_error = 'queued before structured messages: not sent' WHERE id = $1", [m.id]); continue; }
        // A message queued before messages carried a language (or with anything else in that field) is
        // sent in the default language rather than refused by the notifier.
        const payload = isLang(m.payload.lang) ? m.payload : { ...m.payload, lang: defaultLang() };
        let status = 0, retryAfter = 0;
        try {
          const r = await fetch(`${process.env.NOTIFIER_URL}/feed`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-notifier-key': process.env.NOTIFIER_KEY ?? '' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(20_000) });
          status = r.status;
          if (r.status === 429) retryAfter = Number((await r.json().catch(() => ({})))?.retry_after) || 5;
        } catch { status = 0; }
        if (status === 200) {
          await db.query("UPDATE feed_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1 WHERE id = $1", [m.id]);
          continue;
        }
        if (status === 429) {
          await db.query('UPDATE feed_outbox SET next_at = now() + make_interval(secs => $2) WHERE id = $1', [m.id, Math.min(retryAfter, 600)]);
        } else {
          const wait = Math.min(300, 5 * 2 ** Math.min(m.attempts, 6));
          await db.query('UPDATE feed_outbox SET attempts = attempts + 1, next_at = now() + make_interval(secs => $2), last_error = $3 WHERE id = $1', [m.id, wait, `HTTP ${status || 'unreachable'}`]);
          if (m.attempts % 5 === 0) log.error({ status, attempts: m.attempts + 1 }, 'news feed: Telegram delivery failed, will retry');
        }
        return;
      }
    } catch (err) {
      log.error({ err }, 'news feed pump failed');
    } finally { busy = false; }
  };
  setInterval(() => { void tick(); }, 1_000).unref();
  // Housekeeping: keep sent / mocked messages for 7 days.
  setInterval(() => { db.query("DELETE FROM feed_outbox WHERE status IN ('sent', 'mocked') AND created_at < now() - interval '7 days'").catch(() => {}); }, 3_600_000).unref();
}

export function registerFeed(app: FastifyInstance, db: Db): void {
  // Tests read back the messages they caused (mocked — never sent). Needs a valid test ticket (not consumed).
  app.get('/api/identity/test/feed', {
    schema: {
      tags: ['testing'], summary: 'Mocked news-feed messages of the last hour (automated tests only; needs header x-sarab-test-ticket)',
      querystring: { type: 'object', properties: { after: { type: 'integer', minimum: 0, default: 0 } } },
    },
  }, async (req) => {
    const t = req.headers['x-sarab-test-ticket'];
    if (typeof t !== 'string' || t.length < 32 || !(await db.query('SELECT 1 FROM staff_test_tickets WHERE ticket_hash = $1 AND expires_at > now()', [sha256hex(t)])).rowCount) {
      throw httpError(403, 'test_ticket_required', 'Only for automated tests');
    }
    const { after } = req.query as { after: number };
    const { rows } = await db.query("SELECT id, type, text, status, created_at FROM feed_outbox WHERE id > $1 AND created_at > now() - interval '1 hour' ORDER BY id LIMIT 500", [after]);
    const sentDuringTest = (await db.query("SELECT count(*)::int AS n FROM feed_outbox WHERE id > $1 AND status <> 'mocked' AND created_at > now() - interval '1 hour'", [after])).rows[0].n;
    return { messages: rows.map((r) => ({ ...r, id: Number(r.id) })), not_mocked: sentDuringTest };
  });
}
