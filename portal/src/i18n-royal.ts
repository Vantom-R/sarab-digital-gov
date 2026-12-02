// Strings for the King and the royal decrees: the public decrees page, the King's own decree form,
// the Royal Treasury on the banking page, and the decree a registrar enters for a naturalisation.
import type { Bi } from './i18n.tsx';

export const royalDict = {
  // ---------------- Navigation and the home page ----------------
  navDecrees: { ar: 'الأوامر الملكية', en: 'Royal decrees' },
  homeDecrees: { ar: 'الأوامر الملكية: نصّ كل أمر وتوقيع الديوان الملكي عليه، ويمكن لأي شخص التحقق منه.', en: 'Royal decrees: the text of every decree with the Royal Court’s signature on it, which anyone can verify.' },

  // ---------------- The public decrees page ----------------
  rd_title: { ar: 'الأوامر الملكية', en: 'Royal decrees' },
  rd_intro: { ar: 'يكتب الملك الأمر، ويوقّعه الديوان الملكي بمفتاحه، ويُنشر هنا للجميع. التوقيع منشور مع كل أمر، ويمكن لأي شخص التحقق منه — ولو غُيّر حرف واحد من النص لظهر ذلك.', en: 'The King writes a decree, the Royal Court signs it with its key, and it is published here for everyone. The signature is published with each decree, and anyone can check it: change one letter of the text and it shows.' },
  rd_none: { ar: 'لم يصدر أي أمر ملكي بعد.', en: 'No royal decree has been issued yet.' },
  rd_number: { ar: 'رقم الأمر', en: 'Decree no.' },
  rd_kind: { ar: 'النوع', en: 'Kind' },
  rd_kind_general: { ar: 'أمر عام', en: 'General decree' },
  rd_kind_naturalisation: { ar: 'أمر تجنيس', en: 'Naturalisation decree' },
  rd_publishedAt: { ar: 'تاريخ النشر', en: 'Published' },
  rd_concerning: { ar: 'بشأن', en: 'Concerning' },
  rd_text: { ar: 'نص الأمر', en: 'The decree' },
  rd_signedBy: { ar: 'جهة التوقيع', en: 'Signed by' },
  rd_court: { ar: 'الديوان الملكي', en: 'Royal Court' },
  rd_keyHeading: { ar: 'مفتاح التحقق', en: 'The verification key' },
  rd_keyHelp: { ar: 'المفتاح العام للديوان الملكي. يمكنك التحقق من أي توقيع بنفسك خارج هذه البوابة.', en: 'The Royal Court’s public key. You can verify any signature yourself, outside this portal.' },
  rd_kid: { ar: 'معرّف المفتاح', en: 'Key id' },
  rd_showSigFor: { ar: 'إظهار توقيع الأمر {n}', en: 'Show the signature of decree {n}' },
  rd_hideSigFor: { ar: 'إخفاء توقيع الأمر {n}', en: 'Hide the signature of decree {n}' },
  rd_signature: { ar: 'التوقيع (JWS)', en: 'Signature (JWS)' },
  rd_verifyHeading: { ar: 'التحقق من التوقيع', en: 'Verify the signature' },
  rd_verifyHelp: { ar: 'اضغط «تحقّق» للتأكد من التوقيع كما هو منشور، أو غيّر النص أو التوقيع في المربع ثم تحقّق: يجب أن يفشل.', en: 'Press "Verify" to check the signature as published, or change the text or the signature in the box and verify: it must fail.' },
  rd_verifyBtn: { ar: 'تحقّق', en: 'Verify' },
  rd_verifyFor: { ar: 'التحقق من توقيع الأمر {n}', en: 'Verify the signature of decree {n}' },
  rd_verifying: { ar: 'جارٍ التحقق…', en: 'Verifying…' },
  rd_valid: { ar: 'التوقيع صحيح: موقَّع بمفتاح الديوان الملكي، ومطابق للأمر المنشور، والنص لم يُغيَّر.', en: 'Valid: signed with the Royal Court’s key, the same as the published decree, and the text is unchanged.' },
  rd_validNotPublished: { ar: 'التوقيع صحيح، لكنه ليس توقيع أي أمر منشور هنا.', en: 'The signature is valid, but it is not the signature of any decree published here.' },
  rd_textAltered: { ar: 'التوقيع صحيح، لكن النص لا يطابق ما وُقّع عليه: الأمر غُيّر.', en: 'The signature is valid, but the text does not match what was signed: the decree was altered.' },
  rd_invalid: { ar: 'التوقيع غير صحيح: {reason}', en: 'Not valid: {reason}' },

  // ---------------- The King issues a decree ----------------
  rd_newHeading: { ar: 'إصدار أمر ملكي', en: 'Issue a royal decree' },
  rd_newHelp: { ar: 'يوقّع الديوان الملكي الأمر بمفتاحه وينشره. يلزم تسجيل دخول قوي حديث (مفتاح مرور، أو كلمة مرور ورمز لمرة واحدة) خلال 15 دقيقة.', en: 'The Royal Court signs the decree with its key and publishes it. It needs a recent strong sign-in (a passkey, or a password and a one-time code) within 15 minutes.' },
  rd_f_kind: { ar: 'نوع الأمر', en: 'Kind of decree' },
  rd_f_title_ar: { ar: 'الموضوع (بالعربية)', en: 'Subject (Arabic)' },
  rd_f_title_en: { ar: 'الموضوع (بالإنجليزية)', en: 'Subject (English)' },
  rd_f_body_ar: { ar: 'نص الأمر (بالعربية)', en: 'Text of the decree (Arabic)' },
  rd_f_body_en: { ar: 'نص الأمر (بالإنجليزية)', en: 'Text of the decree (English)' },
  rd_f_subject_ar: { ar: 'اسم الشخص المعني (بالعربية)', en: 'Name of the person concerned (Arabic)' },
  rd_f_subject_en: { ar: 'اسم الشخص المعني (بالإنجليزية)', en: 'Name of the person concerned (English)' },
  rd_subjectHint: { ar: 'الاسم الكامل كما سيُسجّله الموظف: الاسم الأول واسم العائلة.', en: 'The full name as the registrar will enter it: given name and family name.' },
  rd_publish: { ar: 'توقيع الأمر ونشره', en: 'Sign and publish the decree' },
  rd_publishedOk: { ar: 'صدر الأمر الملكي {n} ونُشر.', en: 'Royal decree {n} was issued and published.' },

  // ---------------- The Royal Treasury (banking page) ----------------
  bk_treasuryHeading: { ar: 'الخزانة الملكية', en: 'Royal Treasury' },
  bk_treasury: { ar: 'الخزانة الملكية: غير محدودة', en: 'Royal Treasury: unlimited' },
  bk_treasuryNote: { ar: 'لا يُرفض أي دفع من الخزانة الملكية لعدم كفاية الرصيد، وتُسجَّل كل حركة كغيرها.', en: 'A payment from the Royal Treasury is never refused for lack of funds, and every movement is recorded like any other.' },
  bk_totalSpent: { ar: 'إجمالي المدفوع', en: 'Total spent' },
  bk_noBalance: { ar: 'لا ينطبق', en: 'Not applicable' },

  // ---------------- A registrar enters the decree for a naturalisation ----------------
  reg_decree_number: { ar: 'رقم الأمر الملكي', en: 'Royal decree number' },
  reg_decree_hint: { ar: 'مثال: RD-2026-0001. لا يُمنح رقم هوية بالتجنيس إلا بأمر ملكي موقَّع يسمّي هذا الشخص، ويُستخدم الأمر مرة واحدة.', en: 'For example RD-2026-0001. A naturalisation issues a national ID only with a signed royal decree naming this person, and a decree is used once.' },
  reg_err_decree_required: { ar: 'التجنيس يلزمه رقم أمر ملكي.', en: 'A naturalisation needs the number of a royal decree.' },
  reg_err_decree_format: { ar: 'رقم الأمر الملكي يكون على الشكل RD-2026-0001.', en: 'A royal decree number looks like RD-2026-0001.' },
  reg_err_decree_not_found: { ar: 'لا يوجد أمر ملكي بهذا الرقم.', en: 'There is no royal decree with that number.' },
  reg_err_decree_signature_invalid: { ar: 'توقيع الديوان الملكي على هذا الأمر غير صحيح.', en: 'The Royal Court’s signature on that decree is not valid.' },
  reg_err_decree_not_naturalisation: { ar: 'هذا الأمر الملكي ليس أمر تجنيس.', en: 'That royal decree is not a naturalisation decree.' },
  reg_err_decree_not_royal: { ar: 'هذا الأمر لم يصدر من الملك.', en: 'That decree was not issued by the King.' },
  reg_err_decree_altered: { ar: 'نص الأمر لا يطابق ما وُقّع عليه.', en: 'The text of that decree does not match what was signed.' },
  reg_err_decree_names_someone_else: { ar: 'الأمر الملكي لا يسمّي هذا الشخص.', en: 'That royal decree does not name this person.' },
  reg_err_decree_number_mismatch: { ar: 'التوقيع يخصّ أمرًا ملكيًا آخر.', en: 'The signature belongs to a different royal decree.' },

  // ---------------- API error codes (err_<code>) ----------------
  err_decree_already_used: { ar: 'استُخدم هذا الأمر الملكي في تجنيس شخص آخر. لكل شخص أمره.', en: 'That royal decree has already naturalised someone. Each person needs their own decree.' },
  err_king_only: { ar: 'إصدار الأوامر الملكية للملك وحده.', en: 'Only the King can issue a royal decree.' },
  err_strong_signin_required: { ar: 'يلزم تسجيل دخول بمفتاح مرور، أو بكلمة مرور ورمز لمرة واحدة.', en: 'Sign in with a passkey, or a password and a one-time code.' },
  err_subject_name_required: { ar: 'أمر التجنيس يجب أن يسمّي الشخص المعني.', en: 'A naturalisation decree must name the person it is for.' },
} satisfies Record<string, Bi>;
