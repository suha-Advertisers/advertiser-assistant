import { h, clear, toast } from './ui.js';
import { ROLE } from './labels.js';
import { loginView } from './views/login.js';
import { homeView } from './views/home.js';
import { importView } from './views/import.js';
import { reviewView } from './views/review.js';
import { advertisersView, advertiserView } from './views/advertisers.js';
import { duplicatesView } from './views/duplicates.js';
import { exportView } from './views/export.js';
import { settingsView } from './views/settings.js';

const root = document.getElementById('app');
const cfg = window.APP_CONFIG;
const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
const ctx = { sb, profile: null, settings: null, get canReview() { return this.profile?.role === 'owner' || this.profile?.role === 'reviewer'; }, get isOwner() { return this.profile?.role === 'owner'; } };

const NAV = [['#/', 'الرئيسية'], ['#/import', 'الاستيراد'], ['#/review', 'المراجعة'], ['#/advertisers', 'المعلنون'], ['#/duplicates', 'التكرارات'], ['#/export', 'التصدير'], ['#/settings', 'الإعدادات']];
const ROUTES = [
  [/^\/$/, homeView], [/^\/import$/, importView], [/^\/review$/, reviewView], [/^\/advertisers$/, advertisersView],
  [/^\/advertiser\/([0-9a-f-]{36})$/, advertiserView], [/^\/duplicates$/, duplicatesView], [/^\/export$/, exportView], [/^\/settings$/, settingsView],
];

async function loadProfile() {
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return 'anon';
  const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
  if (error) throw error;
  ctx.profile = data; ctx.email = session.user.email;
  if (!data || !data.is_active) return 'pending';
  const s = await sb.from('app_settings').select('*').maybeSingle(); ctx.settings = s.data ?? { my_names: [] };
  return 'ok';
}

function pendingView() {
  return h('div', { class: 'card login' }, h('h1', {}, 'حسابك بانتظار التفعيل'),
    h('p', {}, ctx.profile ? 'لم يفعّل المالك حسابك بعد.' : 'لا يوجد ملف شخصي لهذا الحساب. اطلب من المالك إضافته وتفعيله.'),
    h('button', { onclick: async () => { await sb.auth.signOut(); location.hash = '#/'; boot(); } }, 'تسجيل الخروج'));
}

function shell(content, path) {
  return h('div', {}, h('header', { class: 'top' }, h('div', { class: 'top-in' },
    h('span', { class: 'brand' }, 'المساعد الذكي للمعلنين'),
    h('nav', { 'aria-label': 'التنقل الرئيسي' }, NAV.map(([href, t]) => h('a', { href, 'aria-current': ('#' + path) === href ? 'page' : null }, t))),
    h('span', { class: 'who' }, `${ctx.profile.display_name ?? ctx.email} · ${ROLE[ctx.profile.role]}`),
    h('button', { onclick: async () => { await sb.auth.signOut(); ctx.profile = null; boot(); } }, 'خروج'))), h('main', {}, content));
}

let renderToken = 0;
async function route() {
  const token = ++renderToken;
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const hit = ROUTES.map(([re, fn]) => [re.exec(path), fn]).find(([m]) => m);
  const body = h('div', {}, h('p', { class: 'boot' }, 'جارٍ التحميل…'));
  clear(root).append(shell(body, hit ? path : '/'));
  try {
    const view = hit ? await hit[1](ctx, hit[0].slice(1)) : h('p', { class: 'empty' }, 'الصفحة غير موجودة.');
    if (token !== renderToken) return;
    clear(body).append(view);
  } catch (e) {
    if (token !== renderToken) return;
    console.error(e);
    clear(body).append(h('div', { class: 'msg bad', role: 'alert' }, `تعذّر تحميل الصفحة: ${e?.message ?? e}`));
  }
  document.title = 'المساعد الذكي للمعلنين';
}

async function boot() {
  try {
    const st = await loadProfile();
    if (st === 'anon') return void clear(root).append(loginView(ctx, boot));
    if (st === 'pending') return void clear(root).append(pendingView());
    route();
  } catch (e) { clear(root).append(h('div', { class: 'msg bad card login', role: 'alert' }, `خطأ في الاتصال: ${e.message}`)); }
}
window.addEventListener('hashchange', () => { if (ctx.profile?.is_active) route(); });
boot();
export { toast };
