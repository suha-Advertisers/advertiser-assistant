import { h } from '../ui.js';
export function loginView({ sb }, onDone) {
  const err = h('div', { class: 'msg bad', role: 'alert', hidden: true });
  const email = h('input', { type: 'email', id: 'email', autocomplete: 'username', required: true, dir: 'ltr' });
  const pw = h('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true, dir: 'ltr' });
  const btn = h('button', { class: 'pri', type: 'submit' }, 'دخول');
  const form = h('form', { class: 'card login', onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; err.hidden = true;
    const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.value });
    btn.disabled = false;
    if (error) { err.textContent = error.status === 400 ? 'البريد أو كلمة المرور غير صحيحة.' : `تعذّر الدخول: ${error.message}`; err.hidden = false; return; }
    onDone();
  } }, h('h1', {}, 'المساعد الذكي للمعلنين'), h('label', { for: 'email' }, 'البريد الإلكتروني'), email, h('label', { for: 'pw' }, 'كلمة المرور'), pw, err,
  h('div', { style: 'margin-block-start:1rem' }, btn), h('p', { class: 'mut small' }, 'الدخول للمفعَّلين فقط. لا يوجد تسجيل ذاتي.'));
  return form;
}
