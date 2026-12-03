// Strings for the President and the presidential decrees: the public decrees page, the President's own
// decree form, the Presidential Treasury on the banking page, and the decree a registrar enters for a
// naturalisation. The keys say "rd"/"royal" — the internal code name of this part of the system — while
// every string a person reads says "President" / "الرئيس".
import type { Bi } from './i18n.tsx';

export const royalDict = {
  // ---------------- Navigation and the home page ----------------
  navDecrees: { ar: 'المراسيم الرئاسية', en: 'Presidential decrees' },
  homeDecrees: { ar: 'المراسيم الرئاسية: نصّ كل مرسوم وتوقيع رئاسة الجمهورية عليه، ويمكن لأي شخص التحقق منه.', en: 'Presidential decrees: the text of every decree with the Presidency’s signature on it, which anyone can verify.' },

  // ---------------- The public decrees page ----------------
  rd_title: { ar: 'المراسيم الرئاسية', en: 'Presidential decrees' },
  rd_intro: { ar: 'يكتب رئيس الجمهورية المرسوم، وتوقّعه رئاسة الجمهورية بمفتاحها، ويُنشر هنا للجميع. التوقيع منشور مع كل مرسوم، ويمكن لأي شخص التحقق منه — ولو غُيّر حرف واحد من النص لظهر ذلك.', en: 'The President writes a decree, the Presidency signs it with its key, and it is published here for everyone. The signature is published with each decree, and anyone can check it: change one letter of the text and it shows.' },
  rd_none: { ar: 'لم يصدر أي مرسوم رئاسي بعد.', en: 'No presidential decree has been issued yet.' },
  rd_number: { ar: 'رقم المرسوم', en: 'Decree no.' },
  rd_kind: { ar: 'النوع', en: 'Kind' },
  rd_kind_general: { ar: 'مرسوم عام', en: 'General decree' },
  rd_kind_naturalisation: { ar: 'مرسوم تجنيس', en: 'Naturalisation decree' },
  rd_publishedAt: { ar: 'تاريخ النشر', en: 'Published' },
  rd_concerning: { ar: 'بشأن', en: 'Concerning' },
  rd_text: { ar: 'نص المرسوم', en: 'The decree' },
  rd_signedBy: { ar: 'جهة التوقيع', en: 'Signed by' },
  rd_court: { ar: 'رئاسة الجمهورية', en: 'Presidency' },
  rd_keyHeading: { ar: 'مفتاح التحقق', en: 'The verification key' },
  rd_keyHelp: { ar: 'المفتاح العام لرئاسة الجمهورية. يمكنك التحقق من أي توقيع بنفسك خارج هذه البوابة.', en: 'The Presidency’s public key. You can verify any signature yourself, outside this portal.' },
  rd_kid: { ar: 'معرّف المفتاح', en: 'Key id' },
  rd_showSigFor: { ar: 'إظهار توقيع المرسوم {n}', en: 'Show the signature of decree {n}' },
  rd_hideSigFor: { ar: 'إخفاء توقيع المرسوم {n}', en: 'Hide the signature of decree {n}' },
  rd_signature: { ar: 'التوقيع (JWS)', en: 'Signature (JWS)' },
  rd_verifyHeading: { ar: 'التحقق من التوقيع', en: 'Verify the signature' },
  rd_verifyHelp: { ar: 'اضغط «تحقّق» للتأكد من التوقيع كما هو منشور، أو غيّر النص أو التوقيع في المربع ثم تحقّق: يجب أن يفشل.', en: 'Press "Verify" to check the signature as published, or change the text or the signature in the box and verify: it must fail.' },
  rd_verifyBtn: { ar: 'تحقّق', en: 'Verify' },
  rd_verifyFor: { ar: 'التحقق من توقيع المرسوم {n}', en: 'Verify the signature of decree {n}' },
  rd_verifying: { ar: 'جارٍ التحقق…', en: 'Verifying…' },
  rd_valid: { ar: 'التوقيع صحيح: موقَّع بمفتاح رئاسة الجمهورية، ومطابق للمرسوم المنشور، والنص لم يُغيَّر.', en: 'Valid: signed with the Presidency’s key, the same as the published decree, and the text is unchanged.' },
  rd_validNotPublished: { ar: 'التوقيع صحيح، لكنه ليس توقيع أي مرسوم منشور هنا.', en: 'The signature is valid, but it is not the signature of any decree published here.' },
  rd_textAltered: { ar: 'التوقيع صحيح، لكن النص لا يطابق ما وُقّع عليه: المرسوم غُيّر.', en: 'The signature is valid, but the text does not match what was signed: the decree was altered.' },
  rd_invalid: { ar: 'التوقيع غير صحيح: {reason}', en: 'Not valid: {reason}' },

  // ---------------- The President issues a decree ----------------
  rd_newHeading: { ar: 'إصدار مرسوم رئاسي', en: 'Issue a presidential decree' },
  rd_newHelp: { ar: 'توقّع رئاسة الجمهورية المرسوم بمفتاحها وتنشره. يلزم تسجيل دخول قوي حديث (مفتاح مرور، أو كلمة مرور ورمز لمرة واحدة) خلال 15 دقيقة.', en: 'The Presidency signs the decree with its key and publishes it. It needs a recent strong sign-in (a passkey, or a password and a one-time code) within 15 minutes.' },
  rd_f_kind: { ar: 'نوع المرسوم', en: 'Kind of decree' },
  rd_f_title_ar: { ar: 'الموضوع (بالعربية)', en: 'Subject (Arabic)' },
  rd_f_title_en: { ar: 'الموضوع (بالإنجليزية)', en: 'Subject (English)' },
  rd_f_body_ar: { ar: 'نص المرسوم (بالعربية)', en: 'Text of the decree (Arabic)' },
  rd_f_body_en: { ar: 'نص المرسوم (بالإنجليزية)', en: 'Text of the decree (English)' },
  rd_f_subject_ar: { ar: 'اسم الشخص المعني (بالعربية)', en: 'Name of the person concerned (Arabic)' },
  rd_f_subject_en: { ar: 'اسم الشخص المعني (بالإنجليزية)', en: 'Name of the person concerned (English)' },
  rd_subjectHint: { ar: 'الاسم الكامل كما سيُسجّله الموظف: الاسم الأول واسم العائلة.', en: 'The full name as the registrar will enter it: given name and family name.' },
  rd_publish: { ar: 'توقيع المرسوم ونشره', en: 'Sign and publish the decree' },
  rd_publishedOk: { ar: 'صدر المرسوم الرئاسي {n} ونُشر.', en: 'Presidential decree {n} was issued and published.' },

  // ---------------- The Presidential Treasury (banking page) ----------------
  bk_treasuryHeading: { ar: 'الخزينة الرئاسية', en: 'Presidential Treasury' },
  bk_treasury: { ar: 'الخزينة الرئاسية: غير محدودة', en: 'Presidential Treasury: unlimited' },
  bk_treasuryNote: { ar: 'لا يُرفض أي دفع من الخزينة الرئاسية لعدم كفاية الرصيد، وتُسجَّل كل حركة كغيرها.', en: 'A payment from the Presidential Treasury is never refused for lack of funds, and every movement is recorded like any other.' },
  bk_totalSpent: { ar: 'إجمالي المدفوع', en: 'Total spent' },
  bk_noBalance: { ar: 'لا ينطبق', en: 'Not applicable' },

  // ---------------- A registrar enters the decree for a naturalisation ----------------
  reg_decree_number: { ar: 'رقم المرسوم الرئاسي', en: 'Presidential decree number' },
  reg_decree_hint: { ar: 'مثال: RD-2026-0001. لا يُمنح رقم هوية بالتجنيس إلا بمرسوم رئاسي موقَّع يسمّي هذا الشخص، ويُستخدم المرسوم مرة واحدة.', en: 'For example RD-2026-0001. A naturalisation issues a national ID only with a signed presidential decree naming this person, and a decree is used once.' },
  reg_err_decree_required: { ar: 'التجنيس يلزمه رقم مرسوم رئاسي.', en: 'A naturalisation needs the number of a presidential decree.' },
  reg_err_decree_format: { ar: 'رقم المرسوم الرئاسي يكون على الشكل RD-2026-0001.', en: 'A presidential decree number looks like RD-2026-0001.' },
  reg_err_decree_not_found: { ar: 'لا يوجد مرسوم رئاسي بهذا الرقم.', en: 'There is no presidential decree with that number.' },
  reg_err_decree_signature_invalid: { ar: 'توقيع رئاسة الجمهورية على هذا المرسوم غير صحيح.', en: 'The Presidency’s signature on that decree is not valid.' },
  reg_err_decree_not_naturalisation: { ar: 'هذا المرسوم الرئاسي ليس مرسوم تجنيس.', en: 'That presidential decree is not a naturalisation decree.' },
  reg_err_decree_not_royal: { ar: 'هذا المرسوم لم يصدر من رئيس الجمهورية.', en: 'That decree was not issued by the President.' },
  reg_err_decree_altered: { ar: 'نص المرسوم لا يطابق ما وُقّع عليه.', en: 'The text of that decree does not match what was signed.' },
  reg_err_decree_names_someone_else: { ar: 'المرسوم الرئاسي لا يسمّي هذا الشخص.', en: 'That presidential decree does not name this person.' },
  reg_err_decree_number_mismatch: { ar: 'التوقيع يخصّ مرسومًا رئاسيًا آخر.', en: 'The signature belongs to a different presidential decree.' },

  // ---------------- API error codes (err_<code>) ----------------
  err_decree_already_used: { ar: 'استُخدم هذا المرسوم الرئاسي في تجنيس شخص آخر. لكل شخص مرسومه.', en: 'That presidential decree has already naturalised someone. Each person needs their own decree.' },
  err_president_only: { ar: 'إصدار المراسيم الرئاسية لرئيس الجمهورية وحده.', en: 'Only the President can issue a presidential decree.' },
  err_strong_signin_required: { ar: 'يلزم تسجيل دخول بمفتاح مرور، أو بكلمة مرور ورمز لمرة واحدة.', en: 'Sign in with a passkey, or a password and a one-time code.' },
  err_subject_name_required: { ar: 'مرسوم التجنيس يجب أن يسمّي الشخص المعني.', en: 'A naturalisation decree must name the person it is for.' },
} satisfies Record<string, Bi>;
