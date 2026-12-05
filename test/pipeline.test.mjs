import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWhatsAppExport } from '../src/engine/whatsapp.mjs';
import { chunk, extractAll, withRetry, runBatches, runJob, newJob, toJobRow } from '../src/engine/pipeline.mjs';

const noSleep = () => Promise.resolve();
// مخزن وهمي يحاكي قيد UNIQUE (run_id, dedupe_key) مع ON CONFLICT DO NOTHING
const makeStore = (keyOf) => {
  const rows = new Map(); const calls = [];
  return { rows, calls, save: async (batch, meta) => { calls.push(meta.from); for (const x of batch) if (!rows.has(keyOf(x))) rows.set(keyOf(x), x); } };
};
const numbered = (n) => Array.from({ length: n }, (_, i) => ({ dedupe_key: `k${i}`, fingerprint: `f${i}`, quote: 'q' }));

test('chunk يقسم بدقة', () => {
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunk([], 3), []);
});

test('withRetry: ينجح بعد أعطال عابرة، ويتوقف عند الحد، ولا يعيد غير القابل', async () => {
  let n = 0;
  assert.equal(await withRetry(async () => { if (++n < 3) throw new Error('net'); return 'ok'; }, { sleep: noSleep }), 'ok');
  assert.equal(n, 3);
  let m = 0;
  await assert.rejects(withRetry(async () => { m++; throw new Error('x'); }, { retries: 2, sleep: noSleep }));
  assert.equal(m, 3);
  let k = 0;
  await assert.rejects(withRetry(async () => { k++; throw Object.assign(new Error('rls'), { code: '42501' }); }, { sleep: noSleep, isRetryable: (e) => e.code !== '42501' }));
  assert.equal(k, 1);
});

test('التأخير بين المحاولات متزايد (300، 600، 1200)', async () => {
  const waits = [];
  await assert.rejects(withRetry(async () => { throw new Error('x'); }, { retries: 3, baseMs: 300, sleep: async (ms) => { waits.push(ms); } }));
  assert.deepEqual(waits, [300, 600, 1200]);
});

test('runBatches: يحفظ كل شيء على دفعات ويبلّغ بالتقدم', async () => {
  const items = numbered(7); const st = makeStore((x) => x.dedupe_key); const prog = [];
  const r = await runBatches({ items, size: 3, saveBatch: st.save, onProgress: (p) => prog.push(p.cursor) });
  assert.deepEqual([r.state, r.cursor, st.rows.size], ['done', 7, 7]);
  assert.deepEqual(st.calls, [0, 3, 6]);
  assert.deepEqual(prog, [3, 6, 7]);
});

test('انقطاع الإنترنت في الدفعة الثالثة: المؤشر لا يتقدم، والمحفوظ قبلها لا يضيع، والاستكمال لا يكرر', async () => {
  const items = numbered(10); const st = makeStore((x) => x.dedupe_key);
  let online = true;
  const save = async (b, m) => { if (m.from === 4 && !online) throw new Error('network down'); return st.save(b, m); };
  online = false;
  const r1 = await runBatches({ items, size: 2, saveBatch: save, retry: { retries: 1, sleep: noSleep } });
  assert.deepEqual([r1.state, r1.cursor, st.rows.size], ['failed', 4, 4]);     // الأولى والثانية محفوظتان
  online = true;
  const r2 = await runBatches({ items, size: 2, cursor: r1.cursor, saveBatch: save, retry: { retries: 1, sleep: noSleep } });
  assert.deepEqual([r2.state, r2.cursor, st.rows.size], ['done', 10, 10]);
});

test('إغلاق التطبيق وسط الدفعة (الحفظ نجح لكن المؤشر لم يُحفظ): إعادة التشغيل من الصفر لا تكرر', async () => {
  const items = numbered(6); const st = makeStore((x) => x.dedupe_key);
  await runBatches({ items, size: 3, cursor: 0, saveBatch: st.save });
  const again = await runBatches({ items, size: 3, cursor: 0, saveBatch: st.save });   // أُعيدت كاملة
  assert.deepEqual([again.state, st.rows.size], ['done', 6]);
});

test('الإيقاف المؤقت يحفظ مكان التوقف ويستكمل منه', async () => {
  const items = numbered(6); const st = makeStore((x) => x.dedupe_key);
  let stop = false;
  const r1 = await runBatches({ items, size: 2, saveBatch: st.save, shouldStop: () => stop, onProgress: ({ cursor }) => { if (cursor === 2) stop = true; } });
  assert.deepEqual([r1.state, r1.cursor], ['paused', 2]);
  const r2 = await runBatches({ items, size: 2, cursor: r1.cursor, saveBatch: st.save });
  assert.deepEqual([r2.state, st.rows.size], ['done', 6]);
});

test('runJob: مرحلتان (رسائل ثم سجلات)، وحالة المهمة تُسلسل JSON وتُستكمل بعد انقطاع', async () => {
  const messages = numbered(5), records = numbered(8).map((r, i) => ({ ...r, dedupe_key: `r${i}` }));
  const msgStore = makeStore((x) => x.fingerprint), recStore = makeStore((x) => x.dedupe_key);
  let failRecordsAt = 4;
  const saveRecords = async (b, m) => { if (m.from === failRecordsAt) throw new Error('offline'); return recStore.save(b, m); };
  const deps = { messages, records, saveMessages: msgStore.save, saveRecords, size: 2, retry: { retries: 0, sleep: noSleep }, now: () => 't0' };

  const j1 = await runJob(newJob(), deps);
  assert.deepEqual([j1.state, j1.phase, j1.cursor.messages, j1.cursor.records], ['failed', 'records', 5, 4]);
  assert.equal(j1.error_code, 'offline');
  assert.equal(msgStore.rows.size, 5);
  assert.equal(recStore.rows.size, 4);

  const stored = JSON.parse(JSON.stringify(j1));          // كما لو حُفظت في processing_jobs ثم قُرئت بعد إعادة فتح التطبيق
  failRecordsAt = -1;
  const j2 = await runJob(stored, deps);
  assert.deepEqual([j2.state, j2.phase, j2.cursor.records, j2.attempts], ['done', 'done', 8, 2]);
  assert.equal(recStore.rows.size, 8);
  assert.equal(msgStore.rows.size, 5);                    // مرحلة الرسائل لم تُعد
  assert.equal(msgStore.calls.length, 3);                 // 3 دفعات فقط، لا إعادة
});

test('runJob لا يعدّل الحالة المدخلة، وtoJobRow يطابق عمود processing_jobs', async () => {
  const j0 = newJob(); const snap = JSON.stringify(j0);
  const st = makeStore((x) => x.dedupe_key);
  const j = await runJob(j0, { messages: [], records: [], saveMessages: st.save, saveRecords: st.save, now: () => 'T' });
  assert.equal(JSON.stringify(j0), snap);
  const row = toJobRow('file-1', j);
  assert.deepEqual(Object.keys(row).sort(), ['attempts', 'cursor', 'error_code', 'file_id', 'last_heartbeat', 'state']);
  assert.equal(['queued', 'processing', 'paused', 'done', 'failed'].includes(row.state), true);
});

test('extractAll على محادثة اصطناعية: مفاتيح فريدة، وكل سجل باقتباس', () => {
  const chat = [
    '٣٠/٨/٢٠٢٦، ٨:٥١ ص - معلنة: الاعلان الحضوري\n1800\nالاعلان المنزلي\n1500',
    '٣٠/٨/٢٠٢٦، ٩:٠٠ ص - معلنة: اسكن في جدة',
    '٣٠/٨/٢٠٢٦، ٩:٠١ ص - معلنة: رقمي ٠٥٥٥١٢٣٤٥٦',
    '٣٠/٨/٢٠٢٦، ٩:٠٢ ص - معلنة: عشان ارسلك الفاتوره',
  ].join('\n');
  const msgs = parseWhatsAppExport(chat, { myNames: ['✨✨'] }).messages;
  const recs = extractAll(msgs);
  assert.equal(new Set(recs.map((r) => r.dedupe_key)).size, recs.length);
  assert.deepEqual([...new Set(recs.map((r) => r.field))].sort(), ['compensation', 'contact', 'location', 'price']);
  assert.deepEqual(extractAll(msgs).map((r) => r.dedupe_key), recs.map((r) => r.dedupe_key)); // حتمي
});
