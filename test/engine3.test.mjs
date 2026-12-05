import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppExport } from '../src/engine/whatsapp.mjs';
import { extractLocations } from '../src/engine/regions.mjs';
import { extractAccountMentions, extractReferrals } from '../src/engine/mentions.mjs';
import { extractCooperation, summarizeCooperation } from '../src/engine/cooperation.mjs';
import { findDuplicateCandidates, nameRelation, levenshtein } from '../src/engine/dedupe.mjs';
import { buildInitialAdvertiser, completeness, extractContacts } from '../src/engine/initial.mjs';

const L = (who, body, n = 0) => `${10 + n}/9/2026، ١٠:٠٠ ص - ${who}: ${body}`;
const parse = (lines) => parseWhatsAppExport(lines.join('\n'), { myNames: ['✨✨'] }).messages;
const ADV = 'معلنة';

// ===== المناطق =====
test('سكن صريح: «أسكن في جدة حي الروضة»', () => {
  const r = extractLocations(parse([L(ADV, 'انا اسكن في جدة حي الروضة')]));
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].value.kind, r[0].value.city, r[0].value.region_slug, r[0].value.neighborhood], ['residence', 'جدة', 'makkah', 'الروضة']);
});

test('تغطية: عدة مدن في جملة واحدة، وكل مدينة سجل مستقل', () => {
  const r = extractLocations(parse([L(ADV, 'اغطي الرياض وجدة والدمام')]));
  assert.deepEqual(r.map((x) => x.value.city).sort(), ['الدمام', 'الرياض', 'جدة'].sort());
  assert.equal(r.every((x) => x.value.kind === 'coverage'), true);
});

test('مكان بلا قرينة يُسجَّل بنوع null للمراجع، لا يُخمَّن أنه سكن', () => {
  const r = extractLocations(parse([L(ADV, 'بالرياض')]));
  assert.equal(r.length, 1);
  assert.equal(r[0].value.kind, null);
  assert.equal(r[0].confidence <= 0.4, true);
});

test('موقعي أنا (من رسائلي) لا يُستخرج كمكان المعلنة', () => {
  assert.equal(extractLocations(parse([L('✨✨', 'موقعنا الرياض حي الندوه'), L(ADV, 'تمام')])).length, 0);
});

test('اسم شخص «رياض» ليس مدينة، و«مكة المكرمة» لا تتكرر كمكة', () => {
  assert.equal(extractLocations(parse([L(ADV, 'اسمي رياض واسكن عندكم')])).length, 0);
  const r = extractLocations(parse([L(ADV, 'اسكن في مكة المكرمة')]));
  assert.equal(r.length, 1);
  assert.equal(r[0].value.city, 'مكة المكرمة');
});

test('«الخبر» (الأخبار) لا تُقبل مدينة بلا قرينة، وتُقبل معها', () => {
  assert.equal(extractLocations(parse([L(ADV, 'شفت الخبر امس')])).length, 0);
  assert.equal(extractLocations(parse([L(ADV, 'اسكن في الخبر')]))[0].value.city, 'الخبر');
});

test('منطقة بلا مدينة: «الشرقية»', () => {
  const r = extractLocations(parse([L(ADV, 'اغطي الشرقية كلها')]));
  assert.deepEqual([r[0].value.city, r[0].value.region_slug], [null, 'eastern']);
});

test('بوادئ الحروف: بجدة، للرياض، والمدينة العامة لا تُلتقط', () => {
  assert.equal(extractLocations(parse([L(ADV, 'اسكن بجدة')]))[0].value.city, 'جدة');
  assert.equal(extractLocations(parse([L(ADV, 'اسافر للرياض')]))[0].value.city, 'الرياض');
  assert.equal(extractLocations(parse([L(ADV, 'الزحمة في المدينة كبيرة')])).length, 0);
});

// ===== الحسابات والترشيحات =====
test('حساب المعلنة: «حسابي» = own، وبلا قرينة unknown، و«يوزركم» (حساب الشركة) يُستبعد', () => {
  const own = extractAccountMentions(parse([L(ADV, 'حسابي https://www.instagram.com/Test_User?igshid=1')]));
  assert.deepEqual([own[0].value.ownership, own[0].value.handle], ['own', 'test_user']);
  const unk = extractAccountMentions(parse([L(ADV, 'هذا السناب https://www.snapchat.com/add/abc.def?share_id=1')]));
  assert.equal(unk[0].value.ownership, 'unknown');
  assert.equal(extractAccountMentions(parse([L(ADV, 'هذا يوزركم بالتيك توك https://www.tiktok.com/@brand')])).length, 0);
});

test('رابط مختصر يُسجَّل short_link للمراجعة، وأرقامي ورسائلي لا تدخل', () => {
  const r = extractAccountMentions(parse([L(ADV, 'رابط التيك توك https://vt.tiktok.com/ZSabc123/')]));
  assert.equal(r[0].value.short_link, true);
  assert.equal(extractAccountMentions(parse([L('✨✨', 'حسابنا https://www.instagram.com/brand')])).length, 0);
});

test('ترشيح صريح: اسم + معرّف + سعر', () => {
  const r = extractReferrals(parse([L(ADV, 'انصحكم بمعلنة اسمها سارة @sara_test سعرها 900')]));
  assert.equal(r.length, 1);
  assert.equal(r[0].value.handle, 'sara_test');
  assert.equal(r[0].value.price_raw, '900');
  assert.equal(r[0].confidence, 0.65);
});

test('عبارة ترشيح بلا هوية: ثقة منخفضة، وحسابات بلا عبارة ترشيح ليست ترشيحًا', () => {
  const r = extractReferrals(parse([L(ADV, 'عندي صديقة تشتغل بنفس المجال')]));
  assert.equal(r.length, 1);
  assert.equal(r[0].confidence, 0.3);
  assert.equal(extractReferrals(parse([L(ADV, 'هذا حسابي @my_account')])).length, 0);
});

test('الترشيح برقم جوال: يُوحَّد الرقم', () => {
  const r = extractReferrals(parse([L(ADV, 'ارشح لكم زميلتي تواصلوا ٠٥٥٥١٢٣٤٥٦')]));
  assert.equal(r[0].value.phone_norm, '966555123456');
});

// ===== نوع التعاون =====
test('«شراكة مدفوعة» ميزة منصة وليست مبلغًا ماليًا', () => {
  assert.equal(extractCooperation(parse([L(ADV, 'ارسلولي طلب شراكة مدفوعة بالسناب')])).length, 0);
});

test('اسم المنتج «بوكس الوردات» ليس تعاونًا بمنتج', () => {
  assert.equal(extractCooperation(parse([L(ADV, 'العروض لبوكس الوردات تشمل قهوة ولا بدون')])).length, 0);
});

test('منتج فقط / مبلغ / كلاهما', () => {
  assert.equal(extractCooperation(parse([L(ADV, 'اقبل منتجات فقط')]))[0].value.type, 'product');
  assert.equal(extractCooperation(parse([L(ADV, 'ابي مقابل مادي')]))[0].value.type, 'cash');
  assert.equal(extractCooperation(parse([L(ADV, 'مبلغ ومنتج')]))[0].value.type, 'both');
});

test('حوالة/فاتورة أدلة غير مباشرة بثقة أقل، والتلخيص يجمعها', () => {
  const r = extractCooperation(parse([L(ADV, 'عشان ارسلك الفاتوره'), L(ADV, 'فيه حوالة وصلتني', 1)]));
  assert.equal(r.every((x) => x.value.type === 'cash' && x.confidence === 0.55), true);
  assert.equal(summarizeCooperation(r).type, 'cash');
  const mixed = [...r, ...extractCooperation(parse([L(ADV, 'اقبل منتجات فقط', 2)]))];
  assert.equal(summarizeCooperation(mixed).type, 'both');
  assert.equal(summarizeCooperation([]).type, 'unknown');
});

// ===== التكرار =====
test('علاقات الأسماء', () => {
  assert.equal(nameRelation('سارة', 'ساره'), 'exact');
  assert.equal(nameRelation('سارة العتيبي', 'سارة محمد العتيبي'), 'contains');
  assert.equal(nameRelation('سارة', 'سارة العتيبي'), null); // اسم أول وحده لا يكفي
  assert.equal(nameRelation('Maha Test', 'Maha Tests'), 'similar');
  assert.equal(nameRelation('منى', 'ليلى'), null);
  assert.equal(levenshtein('كتاب', 'كتب'), 1);
});

test('حساب مشترك + اسم متوافق = confirmed، دون أي دمج', () => {
  const advs = [
    { id: 'b', names: ['لمياء'], platforms: [{ platform: 'tiktok', handle: 'Lamya.test' }] },
    { id: 'a', names: ['لمياء'], platforms: [{ platform: 'tiktok', handle: 'lamya.test' }, { platform: 'snapchat', handle: 'n1' }] },
  ];
  const r = findDuplicateCandidates(advs);
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].a_id, r[0].b_id, r[0].class], ['a', 'b', 'confirmed']);
  assert.equal(advs.length, 2); // لا شيء تغيّر
});

test('حساب مشترك لكن الأسماء مختلفة = probable فقط', () => {
  const r = findDuplicateCandidates([
    { id: '1', names: ['شركة الورد'], platforms: [{ platform: 'snapchat', handle: 'x1' }] },
    { id: '2', names: ['منى'], platforms: [{ platform: 'snapchat', handle: 'x1' }] },
  ]);
  assert.equal(r[0].class, 'probable');
});

test('جوال مشترك وحده لا يكفي (قد يكون لوكالة)، ومع اسم متوافق = probable', () => {
  const only = findDuplicateCandidates([{ id: '1', names: ['أ ب'], phones: ['966555000001'] }, { id: '2', names: ['ج د'], phones: ['966555000001'] }]);
  assert.equal(only.length, 0);
  const withName = findDuplicateCandidates([{ id: '1', names: ['منى العتيبي'], phones: ['966555000001'] }, { id: '2', names: ['منى محمد العتيبي'], phones: ['966555000001'] }]);
  assert.equal(withName[0].class, 'probable');
});

test('اسم مطابق فقط = probable مع تنبيه حسابات متعارضة؛ أسماء مختلفة بلا دليل = لا شيء', () => {
  const r = findDuplicateCandidates([
    { id: '1', names: ['ريم'], platforms: [{ platform: 'tiktok', handle: 'reem1' }] },
    { id: '2', names: ['ريم'], platforms: [{ platform: 'tiktok', handle: 'reem2' }] },
  ]);
  assert.equal(r[0].class, 'probable');
  assert.deepEqual(r[0].evidence.conflicting_platforms, ['tiktok']);
  assert.equal(findDuplicateCandidates([{ id: '1', names: ['ريم'] }, { id: '2', names: ['لمى'] }]).length, 0);
});

// ===== السجل الأولي =====
test('محادثة ناقصة تنشئ سجلًا أوليًا بحالة «يحتاج استكمال» وقائمة النواقص', () => {
  const msgs = parse([L(ADV, 'السلام عليكم')]);
  const r = buildInitialAdvertiser({ title: 'متجر تجريبي', senders: ['✨✨', ADV], myNames: ['✨✨'], records: [] });
  assert.equal(r.status, 'needs_completion');
  assert.deepEqual(r.missing.sort(), ['contact', 'location', 'platform', 'price']);
  assert.deepEqual(r.aliases, [ADV]);
  assert.equal(msgs.length, 1);
});

test('السجل الكامل يصير in_review، والاسم المكرر لا يصير اسمًا مستعارًا', () => {
  const recs = [
    { field: 'contact', value: {} }, { field: 'account', value: { ownership: 'own' } },
    { field: 'price', value: { slot: 'home' } }, { field: 'location', value: { kind: 'residence' } },
  ];
  assert.equal(completeness(recs).status, 'in_review');
  const r = buildInitialAdvertiser({ title: 'سارة', senders: ['ساره', '✨✨'], myNames: ['✨✨'], records: recs });
  assert.deepEqual(r.aliases, []);
});

test('ملاحظة سعر لا تكفي لاكتمال السعر، وحساب «theirs» لا يكفي للمنصة', () => {
  assert.equal(completeness([{ field: 'price', value: { slot: 'note' } }]).has.price, false);
  assert.equal(completeness([{ field: 'account', value: { ownership: 'theirs' } }]).has.platform, false);
});

test('بلا عنوان ولا مرسِل: اسم بديل مع علامة name_missing', () => {
  const r = buildInitialAdvertiser({ title: null, senders: ['✨✨'], myNames: ['✨✨'], records: [] });
  assert.equal(r.name_missing, true);
  assert.equal(r.display_name.length > 0, true);
});

test('جوال المعلنة يُستخرج، لكن رقم داخل رسالة ترشيح لا يُنسب لها', () => {
  assert.equal(extractContacts(parse([L(ADV, 'رقمي ٠٥٥٥١٢٣٤٥٦')]))[0].value.value_norm, '966555123456');
  assert.equal(extractContacts(parse([L(ADV, 'ارشح لكم زميلتي ٠٥٥٥١٢٣٤٥٦')])).length, 0);
});

test('«حبيت أتواصل معكم / معك» ليست ترشيحًا، لكن «تواصلي مع سارة» ترشيح', () => {
  assert.equal(extractReferrals(parse([L(ADV, 'السلام عليكم حبيت أتواصل معكم بخصوص التجربة')])).length, 0);
  assert.equal(extractReferrals(parse([L(ADV, 'اتواصل معك بكرة')])).length, 0);
  assert.equal(extractReferrals(parse([L(ADV, 'تواصلي مع سارة @sara_test')])).length, 1);
  assert.equal(extractContacts(parse([L(ADV, 'حبيت أتواصل معكم رقمي ٠٥٥٥١٢٣٤٥٦')])).length, 1); // رقمها هي، ليس لغيرها
});
