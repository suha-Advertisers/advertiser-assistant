import test from 'node:test';
import assert from 'node:assert/strict';
import { toAsciiDigits, normalizeArabic, normalizePhone, extractPhones, normalizeHandle, canonicalizeUrl, extractUrls } from '../src/engine/normalize.mjs';

test('أرقام هندية وفارسية تتحول إلى لاتينية', () => {
  assert.equal(toAsciiDigits('٠٥٥٥١٢٣٤٥٦٧'), '0555123456' + '7');
  assert.equal(toAsciiDigits('۱۲۳'), '123');
});

test('توحيد النص العربي: همزات وتشكيل وتطويل وياء وتاء مربوطة', () => {
  assert.equal(normalizeArabic('أَحْمَد'), normalizeArabic('احمد'));
  assert.equal(normalizeArabic('إيمان'), normalizeArabic('ايمان'));
  assert.equal(normalizeArabic('مـحـمـد'), 'محمد');
  assert.equal(normalizeArabic('منى'), normalizeArabic('مني'));
  assert.equal(normalizeArabic('فاطمة'), normalizeArabic('فاطمه'));
  assert.equal(normalizeArabic('  سارة   العتيبي '), 'ساره العتيبي');
});

test('الاسم العربي والإنجليزي لا يُعتبران متطابقين بالتوحيد وحده', () => {
  assert.notEqual(normalizeArabic('سارة العتيبي'), normalizeArabic('Sarah Alotaibi'));
});

test('جوال سعودي بكل الصيغ يعطي القيمة الموحدة نفسها', () => {
  const want = '966555123456'.slice(0, 3) + '555123456';
  for (const raw of ['0555123456', '555123456', '+966555123456', '966555123456', '00966555123456', '+966 55 512 3456', '٠٥٥٥١٢٣٤٥٦', '+966 0555123456']) {
    assert.equal(normalizePhone(raw)?.value_norm, want, raw);
  }
});

test('أرقام غير صالحة تعيد null ولا تُخمَّن', () => {
  for (const raw of ['', 'abc', '1500', '12345678', '0455123456', '555']) {
    assert.equal(normalizePhone(raw), null, raw);
  }
});

test('رقم دولي غير سعودي يُقبل فقط برمز صريح', () => {
  assert.equal(normalizePhone('+97150123456' + '7')?.kind, 'international');
  assert.equal(normalizePhone('971501234567'), null);
});

test('استخراج الأرقام من نص: يتجاهل الأسعار ويزيل التكرار', () => {
  const text = 'سعري 1500 ريال وللتواصل ٠٥٥٥١٢٣٤٥٦ او +966 55 512 3456 والإعلان بـ 1000';
  const r = extractPhones(text);
  assert.equal(r.length, 1);
  assert.equal(r[0].value_norm, '966555123456');
});

test('رقم من 11 خانة (زيادة خانة) يُرفض ولا يُقصّ', () => {
  assert.equal(normalizePhone('05551234567'), null);
  assert.equal(extractPhones('رقمي ٠٥٥٥١٢٣٤٥٦٧').length, 0);
});

test('توحيد المعرّفات', () => {
  assert.equal(normalizeHandle('@Sara_Test.'), 'sara_test');
  assert.equal(normalizeHandle('  '), null);
  assert.equal(normalizeHandle(null), null);
});

test('روابط إنستقرام: تتبع ومعاملات وشرطة أخيرة ورابط منشور', () => {
  const a = canonicalizeUrl('https://www.instagram.com/Sara_Test/?igshid=abc123&utm_source=x');
  assert.deepEqual([a.platform, a.handle, a.url_canonical], ['instagram', 'sara_test', 'https://instagram.com/sara_test']);
  const b = canonicalizeUrl('instagram.com/sara_test/');
  assert.equal(b.url_canonical, a.url_canonical);
  const post = canonicalizeUrl('https://instagram.com/p/AbCdEf/');
  assert.equal(post.handle, null);
});

test('تيك توك: المعرّف بين @ والرابط المختصر لا يُحلّ', () => {
  const a = canonicalizeUrl('https://www.tiktok.com/@Test.User?is_from_webapp=1');
  assert.deepEqual([a.platform, a.handle, a.url_canonical], ['tiktok', 'test.user', 'https://tiktok.com/@test.user']);
  const s = canonicalizeUrl('https://vm.tiktok.com/ZMabc123/');
  assert.equal(s.short_link, true);
  assert.equal(s.url_canonical, null);
  assert.equal(s.handle, null);
});

test('تويتر وx يتوحدان', () => {
  const a = canonicalizeUrl('https://twitter.com/Test_X');
  const b = canonicalizeUrl('https://x.com/test_x?s=20');
  assert.equal(a.url_canonical, b.url_canonical);
  assert.equal(a.platform, 'x');
  assert.equal(canonicalizeUrl('https://x.com/home').handle, null);
});

test('سناب ويوتيوب', () => {
  assert.equal(canonicalizeUrl('https://www.snapchat.com/add/TestSnap?share_id=1').url_canonical, 'https://snapchat.com/add/testsnap');
  assert.equal(canonicalizeUrl('https://www.youtube.com/@TestChan').url_canonical, 'https://youtube.com/@testchan');
});

test('روابط غير صالحة أو بروتوكول خطر ترفض', () => {
  assert.equal(canonicalizeUrl('javascript:alert(1)'), null);
  assert.equal(canonicalizeUrl(''), null);
  assert.equal(canonicalizeUrl('ftp://x.com/a'), null);
});

test('استخراج الروابط من نص عربي مع علامات ترقيم لاصقة', () => {
  const text = 'حسابي instagram.com/Sara_Test، وتيك توك https://www.tiktok.com/@sara.t) شكرا';
  const r = extractUrls(text);
  assert.equal(r.length, 2);
  assert.equal(r[0].handle, 'sara_test');
  assert.equal(r[1].handle, 'sara.t');
});

test('رابط سناب المختصر /t/ يُعلَّم مختصرًا ولا يُخمَّن له معرّف', () => {
  const r = canonicalizeUrl('https://www.snapchat.com/t/AbCdEfGh?share_id=x&locale=ar_SA');
  assert.equal(r.short_link, true);
  assert.equal(r.handle, null);
  assert.equal(r.platform, 'snapchat');
  assert.equal(r.url_canonical, 'https://snapchat.com/t/AbCdEfGh');
});
