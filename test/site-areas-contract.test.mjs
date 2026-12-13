// سلوك استيراد الموقع (النسخة المعدّلة): فهم المنطقة من اسم الملف، و«أخرى» للجدد فقط. يُشغَّل على نسخة حرفية من كوده.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { resolveArea, OTHER_CITY } from './fixtures/site-contract/import-contract.ts';
import { areaHintFromFileName } from './fixtures/site-contract/csv.ts';

const AREA = JSON.parse(fs.readFileSync(new URL('./fixtures/site-contract/regions.json', import.meta.url), 'utf8'));
const WITH_OTHER = { regions: AREA.regions, cities: [...AREA.cities, ...AREA.regions.map((r) => ({ region_slug: r.slug, name_ar: OTHER_CITY }))] };
const hint = areaHintFromFileName;
const R = (cands, area = WITH_OTHER) => { const r = resolveArea(cands, area); return r && [r.region_slug, r.city, r.fallbackCity]; };

test('«بلوقرز غرب الرياض» تُفهم من اسم الملف (لم تكن تُفهم قبل التعديل)', () => {
  assert.equal(hint('بلوقرز غرب الرياض (2).xlsx'), 'غرب الرياض');
  assert.deepEqual(R([hint('بلوقرز غرب الرياض.csv')]), ['riyadh', 'غرب الرياض', null]);
  assert.deepEqual(R(['', 'مؤثرين شرق الرياض']), ['riyadh', 'شرق الرياض', null]);
  assert.deepEqual(R(['بلوقرات جدة']), ['makkah', 'جدة', null]);
});

test('المدينة المذكورة في اسم الملف تغلب عمود منطقة عام (الرياض)', () => {
  assert.deepEqual(R(['الرياض', 'بلوقرز شمال الرياض', '']), ['riyadh', 'شمال الرياض', null]);
});

test('منطقة بلا جهة فرعية: المدينة تبقى فارغة و«أخرى» احتياطية للإضافة فقط، وتختفي إن لم تكن في قاعدة الموقع بعد', () => {
  assert.deepEqual(R(['الرياض']), ['riyadh', null, 'أخرى']);
  assert.deepEqual(R(['بلوقرز الشرقية']), ['eastern', null, 'أخرى'], 'المنطقة الشرقية تُفهم بـ«الشرقية»');
  assert.deepEqual(R(['منطقة الحدود الشمالية']), ['northern-borders', null, 'أخرى']);
  assert.deepEqual(R(['الرياض'], AREA), ['riyadh', null, null], 'قبل تطبيق الترحيلة');
});

test('«أخرى» لا تُحلّ بالاسم (موجودة في كل منطقة)، وما لا يُفهم يبقى بلا منطقة', () => {
  assert.equal(R(['أخرى']), null); assert.equal(R(['ملف الجنوب']), null); assert.equal(R(['بلوقرز شرق']), null);
});

test('كل منطقة من الـ13 تحمل «أخرى» عندنا وفي الموقع المعدّل بنفس الاسم', () => {
  for (const r of AREA.regions) assert.deepEqual(R([r.slug]), [r.slug, null, 'أخرى'], r.slug);
});
