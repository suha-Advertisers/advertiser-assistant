// أدوات DOM صغيرة. لا innerHTML إطلاقًا: كل نص يأتي من البيانات يُدرج كنص (حماية XSS).
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') el.value = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

let toastTimer;
export function toast(text, ms = 3500) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, text); document.body.append(t);
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.remove(), ms);
}

/** حوار تأكيد/اختيار. fields: [{name,label,options:[[value,text]]}] يعيد null عند الإلغاء أو كائن القيم */
export function ask({ title, body, fields = [], ok = 'تأكيد', cancel = 'إلغاء' }) {
  return new Promise((resolve) => {
    const sels = fields.map((f) => (f.options ? h('select', { name: f.name, id: `f-${f.name}` }, f.options.map(([v, t]) => h('option', { value: v }, t))) : h('input', { name: f.name, id: `f-${f.name}`, type: f.type ?? 'text', autocomplete: f.autocomplete ?? 'off', dir: f.dir, required: f.required, placeholder: f.placeholder })));
    fields.forEach((f, i) => { if (f.value != null) sels[i].value = f.value; });
    const dlg = h('dialog', {}, h('form', { method: 'dialog' },
      h('h2', {}, title), body && (typeof body === 'string' ? h('p', {}, body) : body),
      fields.map((f, i) => [h('label', { for: `f-${f.name}` }, f.label), sels[i]]),
      h('div', { class: 'row', style: 'margin-block-start:1rem' },
        h('button', { class: 'pri', value: 'ok' }, ok), h('button', { value: 'cancel', formnovalidate: true }, cancel))));
    dlg.addEventListener('close', () => { const okd = dlg.returnValue === 'ok'; const out = okd ? Object.fromEntries(fields.map((f, i) => [f.name, sels[i].value])) : null; dlg.remove(); resolve(out); });
    document.body.append(dlg); dlg.showModal();
  });
}

export const fmtDate = (ts) => { if (!ts) return ''; const d = new Date(ts); return Number.isNaN(+d) ? '' : d.toLocaleDateString('ar-SA-u-nu-latn', { year: 'numeric', month: '2-digit', day: '2-digit' }); };
export const fmtNum = (n) => (n == null ? '' : new Intl.NumberFormat('ar-SA-u-nu-latn').format(n));
