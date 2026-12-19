import test from 'node:test';
import assert from 'node:assert/strict';
import { startFake, makeClient } from './support/fake-supabase.mjs';
import { purgeAdvertisers, findBlocked } from '../web/js/purge.js';

const base = async () => { const f = await startFake({ users: { 'owner@test': { id: 'u1', email: 'owner@test', password: 'pw' } } }); const sb = await makeClient(f.url); return { f, sb }; };

test('الحذف النهائي: يزيل المعلن وأدلته ومحادثته الخاصة وسجل دمجه، ولا يمس غيره', async () => {
  const { f, sb } = await base();
  await sb.from('advertisers').insert([{ id: 'x', display_name: 'مرفوض' }, { id: 'y', display_name: 'باقٍ' }]);
  await sb.from('source_files').insert([{ id: 'f-x', sha256: '1', name: 'a' }, { id: 'f-shared', sha256: '2', name: 'b' }]);
  await sb.from('source_conversations').insert([{ id: 'c1', file_id: 'f-x', owner_advertiser_id: 'x' }, { id: 'c2', file_id: 'f-shared', owner_advertiser_id: 'x' }, { id: 'c3', file_id: 'f-shared', owner_advertiser_id: 'y' }]);
  await sb.from('extraction_records').insert([{ id: 'r1', advertiser_id: 'x', field: 'price' }, { id: 'r2', advertiser_id: 'y', field: 'price' }]);
  await sb.from('advertiser_referrals').insert({ id: 'rf', referrer_id: 'y', referred_id: 'x' });
  await sb.from('merge_log').insert({ id: 'm', from_id: 'x', into_id: 'y' });
  const r = await purgeAdvertisers(sb, ['x']);
  assert.deepEqual(r, { deleted: 1, blocked: [] });
  assert.deepEqual(f.db.advertisers.map((a) => a.id), ['y']);
  assert.deepEqual(f.db.source_files.map((x) => x.id), ['f-shared'], 'ملفه الخاص حُذف والمشترك بقي');
  assert.equal(f.db.source_conversations.find((c) => c.id === 'c2').owner_advertiser_id, null, 'محادثة الملف المشترك فُكّ ارتباطها');
  assert.deepEqual(f.db.extraction_records.map((x) => x.id), ['r2']);
  assert.equal(f.db.advertiser_referrals[0].referred_id, null);
  assert.equal(f.db.merge_log.length, 0);
  await f.close();
});

test('معلن دُمج فيه غيره (خارج الحذف) لا يُحذف ويُبلَّغ عنه؛ وإن كان المدموجون ضمن الحذف يُحذف الجميع', async () => {
  const { f, sb } = await base();
  await sb.from('advertisers').insert([{ id: 'k', display_name: 'مُبقى' }, { id: 'd', display_name: 'مدموج', merged_into_id: 'k' }, { id: 'z', display_name: 'آخر' }]);
  let r = await purgeAdvertisers(sb, ['k', 'z']);
  assert.deepEqual(r.blocked, ['k']); assert.equal(r.deleted, 1); assert.ok(f.db.advertisers.some((a) => a.id === 'k'));
  r = await purgeAdvertisers(sb, ['k', 'd']);
  assert.deepEqual(r, { deleted: 2, blocked: [] }); assert.equal(f.db.advertisers.length, 0);
  await f.close();
});

test('force: يُحذف المحدد المدموج فيه غيره، ويبقى المدموجون فيه معلنين مستقلين (لا يُحذفون)', async () => {
  const { f, sb } = await base();
  await sb.from('advertisers').insert([{ id: 'k', display_name: 'مُبقى' }, { id: 'd', display_name: 'مدموج', merged_into_id: 'k' }, { id: 'z', display_name: 'آخر' }]);
  const b = await findBlocked(sb, ['k', 'z']); assert.deepEqual(b, { ids: ['k'], kids: 1 });
  const r = await purgeAdvertisers(sb, ['k'], { force: true });
  assert.deepEqual(r, { deleted: 1, blocked: [] });
  assert.deepEqual(f.db.advertisers.map((a) => a.id).sort(), ['d', 'z']);
  assert.equal(f.db.advertisers.find((a) => a.id === 'd').merged_into_id, null);
  await f.close();
});
