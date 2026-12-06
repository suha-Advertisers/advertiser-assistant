// قراءة/كتابة إكسل وCSV عبر ExcelJS (مُمرَّر من الخارج: window.ExcelJS في المتصفح). يحوّل إلى {v, link} للمحرك.
const textOf = (val) => {
  if (val == null) return '';
  if (typeof val === 'object') {
    if (Object.prototype.toString.call(val) === '[object Date]') return val.toISOString().slice(0, 10);   // بلا instanceof: قد يأتي من سياق آخر
    if (Array.isArray(val.richText)) return val.richText.map((t) => t.text).join('');
    if ('text' in val && val.text != null) return typeof val.text === 'object' ? textOf(val.text) : String(val.text);
    if ('result' in val) return textOf(val.result);
    if ('hyperlink' in val) return String(val.hyperlink);
    return '';
  }
  return val;
};
const linkOf = (cell) => {
  const h = cell.hyperlink ?? (cell.value && typeof cell.value === 'object' ? cell.value.hyperlink : null);
  return h && /^(https?:|www\.)/i.test(String(h)) ? String(h) : undefined;   // روابط mailto وغيرها لا تُعامل حسابات
};

export async function readXlsx(ExcelJS, bytes) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  return wb.worksheets.map((ws) => {
    const cols = ws.actualColumnCount || ws.columnCount;
    const headers = Array.from({ length: cols }, (_, i) => String(textOf(ws.getRow(1).getCell(i + 1).value) ?? '').trim());
    const rows = [];
    for (let r = 2; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      rows.push(Array.from({ length: cols }, (_, i) => { const c = row.getCell(i + 1); const link = linkOf(c); return link ? { v: textOf(c.value), link } : { v: textOf(c.value) }; }));
    }
    return { name: ws.name, headers, rows };
  });
}

/** CSV بسيط وفق RFC 4180 (علامات اقتباس، فواصل داخل الحقول، أسطر داخل الحقول) */
export function parseCsv(text) {
  const t = text.replace(/^\uFEFF/, ''); const table = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ',' || ch === '\t' || ch === ';' && !t.includes(',')) { row.push(cur); cur = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x !== '') || row.length > 1) table.push(row); row = []; }
    else cur += ch;
  }
  if (cur !== '' || row.length) { row.push(cur); table.push(row); }
  return table;
}
export function readCsv(bytes, name = 'CSV') {
  const table = parseCsv(new TextDecoder('utf-8').decode(bytes));
  const headers = (table[0] ?? []).map((h) => h.trim());
  return [{ name, headers, rows: table.slice(1).map((r) => headers.map((_, i) => ({ v: (r[i] ?? '').trim() }))) }];
}

/** يبني ملف xlsx من أوراق buildExportSheets (RTL، عرض أعمدة، ترويسة بارزة، الجوال نص) */
export async function writeXlsx(ExcelJS, sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'المساعد الذكي للمعلنين';
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31), { views: [{ rightToLeft: s.rtl !== false, state: 'frozen', ySplit: 1 }] });
    ws.columns = s.headers.map((h, i) => ({ header: h, width: s.widths?.[i] ?? 16, style: { alignment: { horizontal: 'right', vertical: 'top', wrapText: true } } }));
    s.rows.forEach((r) => ws.addRow(r.map((x) => (typeof x === 'string' ? x : x ?? ''))));
    const head = ws.getRow(1); head.font = { bold: true }; head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF6' } };
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: Math.max(1, s.headers.length) } };
  }
  return wb.xlsx.writeBuffer();
}
