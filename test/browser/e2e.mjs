// اختبار شامل في Chromium حقيقي: التطبيق الحقيقي + عميل supabase-js الحقيقي + خادم Supabase وهمي محلي.
import { startFake } from '../support/fake-supabase.mjs';
import { startStatic } from '../support/static-server.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';

const fake = await startFake({
  users: { 'owner@test': { id: '11111111-1111-4111-8111-111111111111', email: 'owner@test', password: 'pw' }, 'new@test': { id: '22222222-2222-4222-8222-222222222222', email: 'new@test', password: 'pw' } },
  profiles: { u1: { id: '11111111-1111-4111-8111-111111111111', display_name: 'سها', role: 'owner', is_active: true, created_at: '2026-01-01' } },
});
const web = await startStatic({ overrides: { '/web/config.js': `window.APP_CONFIG = { SUPABASE_URL: '${fake.url}', SUPABASE_KEY: 'test' };` } });
let code = 1;
try {
  const r = await promisify(execFile)('python3', [path.resolve(import.meta.dirname, 'e2e.py'), web.url, fake.url], { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? '/opt/pw-browsers' }, timeout: 240000, maxBuffer: 10 * 1024 * 1024 });
  console.log(r.stdout); code = 0;
} catch (e) { console.log(e.stdout ?? ''); const err = e.stderr ?? e.message; console.error(err.slice(0, 1800) + '\n…\n' + err.slice(-600)); }
await web.close(); await fake.close(); process.exit(code);
