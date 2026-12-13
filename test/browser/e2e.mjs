// اختبار شامل في Chromium حقيقي: التطبيق الحقيقي + عميل supabase-js الحقيقي + خادم Supabase وهمي محلي.
import { startFake } from '../support/fake-supabase.mjs';
import { startStatic } from '../support/static-server.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import fs from 'node:fs';

const fake = await startFake({
  users: { 'owner@test': { id: '11111111-1111-4111-8111-111111111111', email: 'owner@test', password: 'pw' }, 'new@test': { id: '22222222-2222-4222-8222-222222222222', email: 'new@test', password: 'pw' } },
  profiles: { u1: { id: '11111111-1111-4111-8111-111111111111', display_name: 'سها', role: 'owner', is_active: true, created_at: '2026-01-01' } },
});
// موقع «دليل المعلنين» الوهمي (مشروع Supabase منفصل): مناطق ومدن الموقع الحقيقية + معلنة نورة موجودة مسبقًا بسعر مختلف
const AREA = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, '../fixtures/site-contract/regions.json'), 'utf8'));
const site = await startFake({ users: { 'site@test': { id: '33333333-3333-4333-8333-333333333333', email: 'site@test', password: 'spw' } }, tables: {
  regions: AREA.regions, cities: [...AREA.cities, ...AREA.regions.map((r) => ({ region_slug: r.slug, name_ar: 'أخرى' }))], advertiser_phones: [],
  advertisers: [{ id: 'S-nora', full_name: 'نورة', username: 'noura_ad', platform: 'Snapchat', profile_url: 'https://snapchat.com/add/noura_ad', region_slug: 'riyadh', city: null, price_home: 999, price_attendance: null, followers: null, deleted_at: null }] } });
const web = await startStatic({ overrides: { '/web/config.js': `window.APP_CONFIG = { SUPABASE_URL: '${fake.url}', SUPABASE_KEY: 'test' };` } });
let code = 1;
try {
  const r = await promisify(execFile)('python3', [path.resolve(import.meta.dirname, 'e2e.py'), web.url, fake.url, site.url], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers' }, timeout: 240000, maxBuffer: 10 * 1024 * 1024 });
  console.log(r.stdout); code = 0;
} catch (e) { console.log(e.stdout ?? ''); const err = e.stderr ?? e.message; console.error(err.slice(0, 1800) + '\n…\n' + err.slice(-600)); }
await web.close(); await fake.close(); await site.close(); process.exit(code);
