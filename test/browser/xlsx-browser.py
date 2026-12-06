# اختبار قراءة/كتابة xlsx داخل متصفح حقيقي (Chromium) بحزمة ExcelJS المضمّنة نفسها
import json, subprocess, sys, os, time
from playwright.sync_api import sync_playwright
url = sys.argv[1]
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type == 'error' and errs.append(m.text))
    pg.goto(url + '/test/browser/harness.html'); pg.wait_for_function('window.__t && window.__t.ready')
    out = pg.evaluate('''async () => {
      const { readXlsx, writeXlsx, parseWorkbook, buildExportSheets } = window.__t;
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('الورقة1');
      ws.addRow(['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري']);
      ws.addRow(['ريم', { text: 'ريم تيك', hyperlink: 'https://www.tiktok.com/@reem_ad' }, 1500, 1800]);
      ws.addRow(['هند', 'غير متوفر', 900, 1200]);
      const buf = await wb.xlsx.writeBuffer();
      const sheets = await readXlsx(ExcelJS, buf);
      const parsed = parseWorkbook(sheets);
      const ex = buildExportSheets({ advertisers: [{ id: 'a', display_name: '=HYPERLINK("x")', status: 'approved' }], platforms: [], prices: [],
        contacts: [{ advertiser_id: 'a', kind: 'phone', value: '0551234567', value_norm: '966551234567' }] }, { now: '2026-12-06' });
      const out = await writeXlsx(ExcelJS, ex);
      const w2 = new ExcelJS.Workbook(); await w2.xlsx.load(out);
      return {
        link: sheets[0].rows[0][1].link, n: parsed.advertisers.length, handle: parsed.advertisers[0].accounts[0]?.handle,
        prices: parsed.advertisers[0].prices.map(p => [p.slot, p.amount]).sort(),
        sheets: w2.worksheets.length, rtl: w2.worksheets.every(w => w.views[0].rightToLeft === true),
        tel: w2.getWorksheet('التواصل').getRow(2).getCell(3).value, name: w2.getWorksheet('المعلنون').getRow(2).getCell(2).value,
      };
    }''')
    print(json.dumps({**out, 'errors': errs}, ensure_ascii=False)); b.close()
