import { h, clear, toast, ask, fmtDate } from '../ui.js';
import { refreshDuplicates, fetchAll } from '../data.js';
import { pickKeeper, rootOf, mergePair, unmergeLog, mergeMany } from '../merge.js';
import { STATUS } from '../labels.js';

const CLS = { confirmed: 'مؤكد', probable: 'محتمل' };
const TABS = [['pending', 'بانتظار القرار'], ['ready', 'معلّقة للدمج'], ['merged', 'تم دمجها'], ['separate', 'أُبقيت منفصلة']];

export async function duplicatesView(ctx) {
  const { sb } = ctx;
  const st = { tab: 'ready' };
  const body = h('div', {}); const tabs = h('div', { class: 'row', role: 'tablist' });
  let data;

  async function load() {
    const [cands, advs, logs, recs] = await Promise.all([
      fetchAll(sb, 'duplicate_candidates'), fetchAll(sb, 'advertisers', { select: 'id,display_name,status,created_at,merged_into_id,deleted_at' }),
      fetchAll(sb, 'merge_log', { select: 'id,from_id,into_id,merged_at,undone_at' }), fetchAll(sb, 'extraction_records', { select: 'id,advertiser_id' }),
    ]);
    const A = new Map(advs.map((a) => [a.id, a])); const merged = new Map(advs.filter((a) => a.merged_into_id).map((a) => [a.id, a.merged_into_id]));
    const evidence = new Map(); for (const r of recs) evidence.set(r.advertiser_id, (evidence.get(r.advertiser_id) ?? 0) + 1);
    const alive = (c) => !merged.has(c.a_id) && !merged.has(c.b_id) && !A.get(c.a_id)?.deleted_at && !A.get(c.b_id)?.deleted_at;
    data = { A, merged, evidence, logs: logs.filter((l) => !l.undone_at).sort((x, y) => String(y.merged_at).localeCompare(String(x.merged_at))),
      pending: cands.filter((c) => c.decision === 'pending' && alive(c)), ready: cands.filter((c) => c.decision === 'merge' && alive(c)), separate: cands.filter((c) => c.decision === 'keep_separate') };
    data.counts = { pending: data.pending.length, ready: data.ready.length, merged: data.logs.length, separate: data.separate.length };
  }

  const nm = (id) => data.A.get(id)?.display_name ?? '—';
  const pick = (ra, rb, forceKeep) => forceKeep && [ra, rb].includes(forceKeep) ? { keep: forceKeep, drop: forceKeep === ra ? rb : ra } : (() => { const r = pickKeeper(data.A.get(ra), data.A.get(rb), data.evidence); return { keep: r.keep.id, drop: r.drop.id }; })();
  const setDecision = async (c, decision) => { const x = await sb.from('duplicate_candidates').update({ decision }).eq('id', c.id); if (x.error) throw new Error(x.error.code === '42501' ? 'القرار للمراجع أو المالك فقط.' : x.error.message); };
  const guard = (fn) => async (e) => { const btns = [...e.currentTarget.closest('tr')?.querySelectorAll('button') ?? [e.currentTarget]]; btns.forEach((b) => (b.disabled = true)); try { await fn(); await refresh(); } catch (err) { toast(err.message, 6000); btns.forEach((b) => (b.disabled = false)); } };
  const ev = (e = {}) => [e.shared_handles?.length ? `حسابات مشتركة: ${e.shared_handles.join('، ')}` : '', e.shared_phones?.length ? 'جوال مشترك (قد يكون لوكالة)' : '', e.name_relation ? `الاسم: ${{ exact: 'مطابق', close: 'متقارب', partial: 'جزئي' }[e.name_relation] ?? e.name_relation}` : '', e.conflicting_platforms?.length ? `حسابات مختلفة في: ${e.conflicting_platforms.join('، ')}` : ''].filter(Boolean).join(' · ');
  const lbl = (id) => { const a = data.A.get(id); return `${nm(id)} — ${STATUS[a?.status] ?? ''} · ${data.evidence.get(id) ?? 0} دليلًا · أُضيف ${fmtDate(a?.created_at)}`; };
  const person = (id) => h('span', {}, h('a', { href: `#/advertiser/${id}` }, nm(id)), data.A.get(id) ? h('span', { class: 'mut small' }, ` (${STATUS[data.A.get(id).status] ?? ''}${data.evidence.get(id) ? ` · ${data.evidence.get(id)} دليلًا` : ''})`) : null);
  const canR = ctx.canReview;

  function render() {
    clear(tabs).append(...TABS.map(([k, t]) => h('button', { class: st.tab === k ? 'pri' : '', role: 'tab', 'aria-selected': String(st.tab === k), onclick: () => { st.tab = k; render(); } }, `${t} (${data.counts[k]})`)));
    clear(body);
    if (st.tab === 'pending') {
      const nConf = data.pending.filter((c) => c.class === 'confirmed').length;
      body.append(h('div', { class: 'msg warn' }, 'النظام يقترح فقط ولا يدمج من تلقائه. ادمج الكل دفعة واحدة، أو قرّر زوجًا زوجًا: «دمج الآن» أو «إبقاؤهما منفصلين».'),
        data.pending.length ? h('div', { class: 'row' }, h('button', { class: 'pri', disabled: !canR, title: canR ? null : 'للمراجع أو المالك فقط', onclick: mergeAllPending }, `دمج الكل (${data.pending.length})`), h('span', { class: 'mut small' }, `منها ${nConf} مؤكدة و${data.pending.length - nConf} محتملة`)) : null,
        table(data.pending, (c) => [h('button', { class: 'pri', disabled: !canR, onclick: guard(() => doMerge(c)) }, 'دمج الآن'), h('button', { disabled: !canR, onclick: guard(() => setDecision(c, 'keep_separate')) }, 'إبقاؤهما منفصلين')], 'لا تكرارات بانتظار القرار.'));
    } else if (st.tab === 'ready') {
      body.append(h('div', { class: 'msg warn' }, 'هذه الأزواج قررتِ أنها مكرَّرة لكنها لم تُدمج بعد: ما زال كل معلن ظاهرًا في «المعلنون». «دمج الآن» ينفّذ الدمج فعليًا وهو قابل للتراجع من تبويب «تم دمجها».'),
        data.ready.length ? h('div', { class: 'row' }, h('button', { class: 'pri', disabled: !canR, onclick: mergeAll }, `دمج الكل (${data.ready.length})`)) : null,
        table(data.ready, (c) => [h('button', { class: 'pri', disabled: !canR, onclick: guard(() => doMerge(c)) }, 'دمج الآن'), h('button', { disabled: !canR, onclick: guard(() => setDecision(c, 'pending')) }, 'إلغاء القرار')], 'لا أزواج معلّقة للدمج.'));
    } else if (st.tab === 'merged') {
      body.append(h('div', { class: 'msg ok' }, 'المعلن المدموج يختفي من القوائم وتنتقل بياناته إلى المُبقى. التراجع يعيد كل شيء كما كان.'),
        data.logs.length ? h('div', { class: 'card table-wrap' }, h('table', {}, h('tbody', {}, data.logs.map((l) => h('tr', {},
          h('td', {}, h('span', { class: 'mut' }, nm(l.from_id)), ' ← دُمج في ← ', h('a', { href: `#/advertiser/${l.into_id}` }, nm(l.into_id))), h('td', { class: 'mut small' }, fmtDate(l.merged_at)),
          h('td', {}, h('button', { disabled: !canR, onclick: guard(async () => { await unmergeLog(sb, l.id); toast('تم التراجع'); }) }, 'تراجع'))))))) : h('p', { class: 'empty' }, 'لم يُدمج شيء بعد.'));
    } else {
      body.append(table(data.separate, (c) => [h('button', { disabled: !canR, onclick: guard(() => setDecision(c, 'pending')) }, 'إعادة للقرار')], 'لا أزواج أُبقيت منفصلة.'));
    }
  }

  function table(rows, actions, emptyText) {
    if (!rows.length) return h('p', { class: 'empty' }, emptyText);
    return h('div', { class: 'card table-wrap' }, h('table', {}, h('tbody', {}, rows.map((c) => h('tr', {},
      h('td', {}, person(c.a_id), ' ⟷ ', person(c.b_id)), h('td', {}, h('span', { class: `tag ${c.class === 'confirmed' ? 'bad' : 'warn'}` }, CLS[c.class])), h('td', { class: 'small' }, ev(c.evidence_json)),
      h('td', {}, h('div', { class: 'row' }, actions(c))))))));
  }

  async function doMerge(c) {
    const ra = rootOf(c.a_id, data.merged), rb = rootOf(c.b_id, data.merged); if (ra === rb) return;
    const def = pick(ra, rb);
    const ans = await ask({ title: 'دمج معلنَين', body: `سيُدمج (${lbl(def.drop)}) في (${lbl(def.keep)}): تنتقل أدلته وأسعاره وحساباته وجوالاته إلى المُبقى، ويختفي المدموج من القوائم. يمكن التراجع لاحقًا.`,
      fields: [{ name: 'keep', label: 'من يبقى؟', options: [[def.keep, `${lbl(def.keep)} (المقترح)`], [def.drop, lbl(def.drop)]] }], ok: 'دمج' });
    if (!ans) throw new Error('أُلغي');
    const keep = ans.keep, drop = keep === ra ? rb : ra;
    await mergePair(sb, keep, drop); toast('تم الدمج');
  }

  /** ينفّذ دمج مجموعة أزواج بالتتابع مع شريط تقدم؛ كل دمج قابل للتراجع من «تم دمجها». */
  async function runMerge(cands) {
    const pairs = cands.map((c) => ({ id: c.id, a_id: c.a_id, b_id: c.b_id }));
    const prog = h('progress', { max: pairs.length, value: 0 }); body.prepend(prog);
    const r = await mergeMany(sb, pairs, { mergedMap: data.merged, pick, onProgress: (p) => { prog.value = p.i; } });
    toast(`تم دمج ${r.done.length}${r.skipped.length ? `، وتخطّي ${r.skipped.length} (دُمجت سلسلتها)` : ''}${r.failed.length ? `، وفشل ${r.failed.length}: ${r.failed[0].error}` : ''}`, 9000);
    await refresh();
  }

  async function mergeAll() {
    const ans = await ask({ title: `دمج ${data.ready.length} زوجًا`, body: 'يُبقي النظام في كل زوج المعلن الأكثر اعتمادًا وأدلة (ثم الأقدم) ويدمج الآخر فيه. كل دمج قابل للتراجع من «تم دمجها». هل تتابع؟', ok: 'دمج الكل' });
    if (ans) await runMerge(data.ready);
  }

  async function mergeAllPending() {
    const conf = data.pending.filter((c) => c.class === 'confirmed'), all = data.pending;
    const ans = await ask({ title: 'دمج الكل', body: 'يُبقي النظام في كل زوج المعلن الأكثر اعتمادًا وأدلة (ثم الأقدم) ويدمج الآخر فيه، وتنتقل أدلته وأسعاره وحساباته إلى المُبقى. كل دمج قابل للتراجع من «تم دمجها». انتبه: «المحتملة» قد تكون لأشخاص مختلفين (مثل جوال مشترك لوكالة)، لذلك الأسلم دمج المؤكدة فقط.',
      fields: [{ name: 'scope', label: 'ما الذي يُدمج؟', options: [['confirmed', `المؤكدة فقط (${conf.length}) — الموصى به`], ['all', `الكل: المؤكدة والمحتملة (${all.length})`]] }], ok: 'دمج' });
    if (!ans) return;
    const list = ans.scope === 'all' ? all : conf;
    if (!list.length) return toast('لا أزواج مؤكدة للدمج.');
    await runMerge(list);
  }

  async function refresh() { await load(); render(); }
  await load(); if (!data.counts.ready) st.tab = data.counts.pending ? 'pending' : data.counts.merged ? 'merged' : 'pending';
  const box = h('div', {}, h('h1', {}, 'التكرارات'),
    h('div', { class: 'row' }, h('button', { onclick: async (e) => { e.target.disabled = true; try { const r = await refreshDuplicates(sb); toast(`فُحص ${r.advertisers} معلنًا`); await refresh(); } catch (err) { toast(err.message); } e.target.disabled = false; } }, 'إعادة الفحص')),
    tabs, body);
  render(); return box;
}
