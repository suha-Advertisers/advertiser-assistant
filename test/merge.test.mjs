import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { pickKeeper, rootOf, mergePair, unmergeLog, mergeMany } from '../web/js/merge.js';

const adv = (id, status = 'in_review', created_at = '2026-01-01') => ({ id, status, created_at });

test('اختيار من يبقى: المعتمد أولًا ثم الأكثر أدلة ثم الأقدم', () => {
  assert.equal(pickKeeper(adv('a', 'in_review'), adv('b', 'approved')).keep.id, 'b');
  const ev = new Map([['a', 9], ['b', 2]]);
  assert.equal(pickKeeper(adv('a'), adv('b'), ev).keep.id, 'a');
  assert.equal(pickKeeper(adv('a', 'in_review', '2026-05-01'), adv('b', 'in_review', '2026-02-01')).keep.id, 'b', 'تعادل => الأقدم');
  const r = pickKeeper(adv('a'), adv('b', 'approved'), ev); assert.equal(r.drop.id, 'a');
});

test('جذر الدمج يتبع السلاسل ولا يدور في حلقة', () => {
  const m = new Map([['a', 'b'], ['b', 'c']]); assert.equal(rootOf('a', m), 'c'); assert.equal(rootOf('c', m), 'c'); assert.equal(rootOf('x', m), 'x');
  assert.doesNotThrow(() => rootOf('a', new Map([['a', 'b'], ['b', 'a']])));
});

const base = () => startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } });
const seed = async (sb) => { await sb.from('advertisers').insert(['a', 'b', 'c', 'd'].map((id) => ({ id, display_name: id, status: 'in_review' }))); };

test('دمج زوج ثم التراجع عنه (عبر دوال القاعدة)', async () => {
  const f = await base(); const sb = await makeClient(f.url); await seed(sb);
  f.db.extraction_records.push({ id: 'r1', advertiser_id: 'b', field: 'contact', status: 'pending' });
  const r = await mergePair(sb, 'a', 'b'); assert.ok(r.log_id);
  assert.equal(f.db.advertisers.find((x) => x.id === 'b').merged_into_id, 'a'); assert.equal(f.db.extraction_records[0].advertiser_id, 'a');
  await assert.rejects(() => mergePair(sb, 'a', 'b'), /مدموج أو محذوف مسبقًا/);
  await unmergeLog(sb, r.log_id);
  assert.equal(f.db.advertisers.find((x) => x.id === 'b').merged_into_id, null); assert.equal(f.db.extraction_records[0].advertiser_id, 'b');
  await f.close();
});

test('دمج عدة أزواج متسلسلة: يتخطى ما صار في الجذر نفسه ويكمل بعد الفشل', async () => {
  const f = await base(); const sb = await makeClient(f.url); await seed(sb);
  const merged = new Map(); const pick = (ra, rb) => ({ keep: ra < rb ? ra : rb, drop: ra < rb ? rb : ra });
  // a~b, b~c, a~c (سلسلة)، و c~z (z غير موجود => يفشل ويستمر) ثم c~d
  const pairs = [{ a_id: 'a', b_id: 'b' }, { a_id: 'b', b_id: 'c' }, { a_id: 'a', b_id: 'c' }, { a_id: 'c', b_id: 'z' }, { a_id: 'c', b_id: 'd' }];
  const seen = []; const res = await mergeMany(sb, pairs, { mergedMap: merged, pick, onProgress: (p) => seen.push(p.i) });
  assert.equal(res.done.length, 3, 'a<-b ثم a<-c ثم a<-d'); assert.equal(res.skipped.length, 1, 'a~c صار في جذر واحد'); assert.equal(res.failed.length, 1);
  assert.deepEqual(seen, [1, 2, 3, 4, 5]);
  assert.deepEqual(f.db.advertisers.filter((x) => !x.merged_into_id).map((x) => x.id), ['a']);
  await f.close();
});
