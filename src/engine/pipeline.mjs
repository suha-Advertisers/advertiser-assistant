// معالجة على دفعات صغيرة مع حفظ التقدم. المؤشر (cursor) لا يتقدم إلا بعد نجاح حفظ الدفعة،
// والحفظ idempotent (مفتاح فريد لكل سجل)، فالاستكمال بعد انقطاع لا يكرر ولا يفقد.
// لا تعتمد على الشبكة: دوال الحفظ تُمرَّر من الخارج (Supabase في التطبيق، مخزن وهمي في الاختبار).
import { extractPricesFromMessages } from './prices.mjs';
import { extractLocations } from './regions.mjs';
import { extractAccountMentions, extractReferrals } from './mentions.mjs';
import { extractCooperation } from './cooperation.mjs';
import { extractContacts } from './initial.mjs';

export const chunk = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

/** يشغّل كل المستخرجات ويتأكد أن مفاتيح التكرار فريدة (وإلا فهناك خطأ برمجي لا يُسكَت عنه) */
/**
 * سياسة الملاحظات (قاعدة المالك): لا يُسجَّل شيء لا يخص سعر الإعلان المنزلي/الحضوري أو مقابل المنتج (الضيافة)
 * أو طريقة الإعلان. سعر بلا نوع إعلان (خانة note) هو رقم عائم لا نعرف ما هو => يُسقَط، ولا يبقى منه إلا ما ربطه
 * النص صراحةً بالمنزلي/الحضوري (أول تعامل/خاص مع نوع الإعلان).
 */
export const isRelevantRecord = (r) => !(r.field === 'price' && r.value?.slot === 'note' && r.value?.ad_type !== 'home' && r.value?.ad_type !== 'onsite');

export function extractAll(messages) {
  const records = [
    ...extractPricesFromMessages(messages).filter(isRelevantRecord), ...extractLocations(messages),
    ...extractAccountMentions(messages), ...extractReferrals(messages),
    ...extractCooperation(messages), ...extractContacts(messages),
  ];
  const seen = new Set();
  for (const r of records) {
    if (!r.quote || !r.quote.trim()) throw new Error(`record without quote: ${r.dedupe_key}`);
    if (seen.has(r.dedupe_key)) throw new Error(`duplicate dedupe_key: ${r.dedupe_key}`);
    seen.add(r.dedupe_key);
  }
  return records;
}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

/** إعادة محاولة مع تأخير متزايد. الأخطاء غير القابلة لإعادة المحاولة تُرمى فورًا. */
export async function withRetry(fn, { retries = 3, baseMs = 300, sleep = sleepReal, isRetryable = () => true } = {}) {
  let attempt = 0;
  for (;;) {
    try { return await fn(attempt); }
    catch (e) {
      if (attempt >= retries || !isRetryable(e)) throw e;
      await sleep(baseMs * 2 ** attempt);
      attempt++;
    }
  }
}

/** يحفظ items على دفعات من cursor. يعيد {state, cursor, error?} ولا يرمي. */
export async function runBatches({ items, size = 50, cursor = 0, saveBatch, retry, shouldStop, onProgress }) {
  let c = cursor;
  while (c < items.length) {
    if (shouldStop?.()) return { state: 'paused', cursor: c };
    const batch = items.slice(c, c + size);
    try {
      await withRetry(() => saveBatch(batch, { from: c }), retry);
    } catch (e) {
      return { state: 'failed', cursor: c, error: e?.code ?? e?.message ?? 'save_failed' };
    }
    c += batch.length;                       // يتقدم بعد النجاح فقط
    onProgress?.({ cursor: c, total: items.length });
  }
  return { state: 'done', cursor: c };
}

export const newJob = () => ({ state: 'queued', phase: 'messages', cursor: { messages: 0, records: 0 }, attempts: 0, error_code: null, last_heartbeat: null });

/**
 * يستكمل مهمة معالجة من حالتها المحفوظة. المراحل: الرسائل ثم السجلات.
 * job قابلة للتسلسل JSON (تُحفظ في processing_jobs.cursor). يعيد job جديدة (لا يعدّل المدخلة).
 */
export async function runJob(job, { messages, records, saveMessages, saveRecords, size = 50, retry, shouldStop, onProgress, now = () => new Date().toISOString() }) {
  let j = { ...job, cursor: { ...job.cursor }, attempts: job.attempts + 1, state: 'processing', error_code: null, last_heartbeat: now() };
  const beat = (p) => { j.last_heartbeat = now(); onProgress?.({ phase: j.phase, ...p }); };

  if (j.phase === 'messages') {
    const r = await runBatches({ items: messages, size, cursor: j.cursor.messages, saveBatch: saveMessages, retry, shouldStop, onProgress: beat });
    j.cursor.messages = r.cursor;
    if (r.state !== 'done') return { ...j, state: r.state, error_code: r.error ?? null };
    j.phase = 'records';
  }
  if (j.phase === 'records') {
    const r = await runBatches({ items: records, size, cursor: j.cursor.records, saveBatch: saveRecords, retry, shouldStop, onProgress: beat });
    j.cursor.records = r.cursor;
    if (r.state !== 'done') return { ...j, state: r.state, error_code: r.error ?? null };
    j.phase = 'done';
  }
  return { ...j, state: 'done' };
}

/** صف processing_jobs من حالة المهمة */
export const toJobRow = (fileId, job) => ({
  file_id: fileId, state: job.state, cursor: { phase: job.phase, ...job.cursor },
  attempts: job.attempts, last_heartbeat: job.last_heartbeat, error_code: job.error_code,
});
