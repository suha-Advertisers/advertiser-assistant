# سيناريو المستخدم الكامل. كل فحص يطبع ✓ أو يفشل الاختبار. الحالة الفعلية تُقرأ من الخادم الوهمي لا من الواجهة فقط.
import sys, json, io, urllib.request, os
from playwright.sync_api import sync_playwright, expect
import openpyxl

WEB, API = sys.argv[1], sys.argv[2]
def db(t): return json.load(urllib.request.urlopen(f'{API}/__db/{t}'))
def ok(msg): print('✓', msg)
import time
def wait_for(fn, what, timeout=6):
    # الواجهة غير متزامنة: ننتظر تحقق الشرط في قاعدة البيانات بدل افتراض الفورية (ولا نعتمد على رسالة toast قديمة)
    end = time.time() + timeout; last = None
    while time.time() < end:
        try:
            last = fn()
            if last: return last
        except Exception as e: last = e
        time.sleep(0.15)
    raise AssertionError(f'لم يتحقق في الوقت: {what} (آخر قيمة: {last})')

CHAT = '\n'.join([
 '12/3/2025, 9:05 م - سها: هلا', '12/3/2025, 9:06 م - نورة: هلا فيك، سعر الإعلان حضوري 1800 ومنزلي 1500',
 '12/3/2025, 9:07 م - نورة: جوالي 0551234567', '12/3/2025, 9:08 م - نورة: ساكنة في الرياض حي الملقا',
 '12/3/2025, 9:09 م - نورة: سنابي @noura_ad', '13/3/2025, 9:00 م - نورة: بس الحين منزلي 1700', '12/3/2025, 9:10 م - نورة: البيانات البنكية', 'الآيبان SA0380000000608010167519', 'اسم الحساب: نورة محمد'])

wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'الورقة1'
ws.append(['المعلن', 'رابط تيك توك', 'سعر منزلي', 'سعر حضوري', 'المتابعين'])
ws.append(['ريم', 'ريم تيك', 1500, 1800, '212k']); ws['B2'].hyperlink = 'https://www.tiktok.com/@reem_ad'
ws.append(['هند', 'غير متوفر', '200 / 250 مع سناب', 900, '50k'])
ws.append(['ريم', 'ريم تيك', 1400, 1700, '210k']); ws['B4'].hyperlink = 'https://www.tiktok.com/@reem_ad'
buf = io.BytesIO(); wb.save(buf)

with sync_playwright() as p:
    b = p.chromium.launch(); ctx = b.new_context(viewport={'width': 1100, 'height': 800}, accept_downloads=True); pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append('console: ' + m.text))
    pg.on('dialog', lambda d: d.accept())

    # ---- الدخول
    pg.goto(WEB + '/web/index.html')
    expect(pg.locator('h1')).to_have_text('المساعد الذكي للمعلنين')
    assert pg.evaluate('document.documentElement.dir') == 'rtl' and pg.evaluate('document.documentElement.lang') == 'ar'; ok('الصفحة عربية RTL')
    pg.fill('#email', 'owner@test'); pg.fill('#pw', 'غلط'); pg.click('button[type=submit]')
    expect(pg.locator('.msg.bad')).to_contain_text('غير صحيحة'); ok('كلمة مرور خاطئة: رسالة واضحة')
    pg.fill('#pw', 'pw'); pg.click('button[type=submit]')
    expect(pg.locator('.who')).to_contain_text('مالك'); ok('دخول المالك')

    # ---- الإعدادات: أسماؤي
    pg.click('nav >> text=الإعدادات'); pg.fill('#names', 'سها'); pg.click('text=حفظ >> nth=0')
    expect(pg.locator('.toast')).to_contain_text('حُفظت'); assert db('app_settings')[0]['my_names'] == ['سها']; ok('حفظ أسماء واتساب في قاعدة البيانات')

    # ---- استيراد واتساب
    pg.click('nav >> text=الاستيراد')
    pg.set_input_files('#files', {'name': 'دردشة واتساب مع نورة.txt', 'mimeType': 'text/plain', 'buffer': CHAT.encode('utf-8')})
    expect(pg.locator('.card .msg.ok')).to_contain_text('اكتمل', timeout=20000); ok('استيراد واتساب اكتمل: ' + pg.locator('.card .msg.ok').inner_text())
    adv = db('advertisers'); assert [a['display_name'] for a in adv] == ['نورة'], adv
    assert 'SA0380000000608010167519' not in json.dumps(db('extracted_messages'), ensure_ascii=False); ok('الآيبان لم يُحفظ في الرسائل')

    # إعادة رفع نفس الملف
    pg.set_input_files('#files', {'name': 'دردشة واتساب مع نورة.txt', 'mimeType': 'text/plain', 'buffer': CHAT.encode('utf-8')})
    expect(pg.locator('.card .msg.warn').first).to_contain_text('مستورد سابقًا'); assert len(db('advertisers')) == 1; ok('إعادة الرفع: لا تكرار')

    # ZIP مرفوض بوضوح
    pg.set_input_files('#files', {'name': 'x.zip', 'mimeType': 'application/zip', 'buffer': b'PK'})
    expect(pg.locator('.card .msg.bad').first).to_contain_text('ZIP'); ok('ZIP: رسالة واضحة بدل فشل صامت')

    # ---- استيراد إكسل
    pg.set_input_files('#files', {'name': 'معلنين.xlsx', 'mimeType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'buffer': buf.getvalue()})
    expect(pg.locator('.card .msg.ok').first).to_contain_text('3 معلنًا', timeout=20000); ok('استيراد إكسل: ' + pg.locator('.card .msg.ok').first.inner_text())
    recs = db('extraction_records'); assert any(r['field'] == 'account' and r['value_json'].get('handle') == 'reem_ad' for r in recs); ok('الرابط المخفي خلف نص الخلية استُخرج في المتصفح')
    pg.wait_for_timeout(800)
    assert len(db('duplicate_candidates')) == 1 and db('duplicate_candidates')[0]['class'] == 'confirmed'; ok('تكرار مؤكد بين ريم وريم (حساب مشترك + اسم)')

    # ---- المراجعة
    pg.click('nav >> text=المراجعة')
    expect(pg.locator('h1')).to_have_text('المراجعة')
    expect(pg.locator('text=ملاحظات من ملفات الإكسل')).to_be_visible(); ok('ملاحظات إكسل (السعر المركّب) تظهر للمراجع')
    row = pg.locator('tbody tr', has_text='نورة').filter(has_text='منزلي: 1500')
    expect(row).to_have_count(1); row.locator('button.ok').click()
    expect(pg.locator('.toast')).to_contain_text('اعتُمد'); 
    wait_for(lambda: (lambda pr: len(pr) == 1 and pr[0]['slot'] == 'home' and pr[0]['amount'] == 1500 and pr[0]['verification'] == 'approved')(db('advertiser_prices')), 'سعر معتمد'); ok('اعتماد سعر منزلي أنشأ سعرًا معتمدًا')

    # حساب بلا منصة => يطلب اختيار المنصة
    acct = pg.locator('tbody tr', has_text='@noura_ad'); expect(acct).to_have_count(1); acct.locator('button.ok').click()
    expect(pg.locator('dialog')).to_be_visible(); pg.select_option('dialog select', 'snapchat'); pg.click('dialog button.pri')
    expect(pg.locator('.toast')).to_contain_text('اعتُمد')
    wait_for(lambda: [(x['platform'], x['handle_norm']) for x in db('advertiser_platforms')] == [('snapchat', 'noura_ad')], 'منصة سناب'); ok('حساب بلا منصة: حوار اختيار ثم اعتماد')

    # تعارض سعر: نورة لها منزلي 1500 معتمد، وسعر منزلي ثانٍ 1700 في رسالة لاحقة
    pg.locator('tbody tr', has_text='نورة').filter(has_text='منزلي: 1700').locator('button.ok').click()
    expect(pg.locator('dialog')).to_contain_text('يوجد سعر منزلي معتمد'); pg.screenshot(path='/tmp/e2e-conflict.png')
    pg.click('dialog >> text=إلغاء')
    assert [x['amount'] for x in db('advertiser_prices') if x['verification'] == 'approved' and x['slot'] == 'home'] == [1500]; ok('تعارض السعر: الإلغاء لا يغيّر شيئًا')
    pg.locator('tbody tr', has_text='نورة').filter(has_text='منزلي: 1700').locator('button.ok').click(); pg.click('dialog button.pri')
    wait_for(lambda: sorted((x['amount'], x['verification']) for x in db('advertiser_prices') if x['slot'] == 'home') == [(1500, 'inferred'), (1700, 'approved')], 'الاستبدال')
    assert len(db('advertiser_price_history')) >= 2; ok('الاستبدال: القديم خرج من الاعتماد وبقي في السجل التاريخي')

    # رفض
    pg.reload(); expect(pg.locator('h1')).to_have_text('المراجعة')
    first = pg.locator('tbody tr', has_text='جوال').first; first.locator('button.bad').click()
    wait_for(lambda: any(r['status'] == 'rejected' and r['field'] == 'contact' for r in db('extraction_records')), 'رفض'); ok('الرفض يحفظ الحالة')

    # ---- المعلنون
    pg.click('nav >> text=المعلنون'); expect(pg.locator('h1')).to_contain_text('المعلنون (4)')
    pg.fill('#q', 'نور'); expect(pg.locator('tbody tr')).to_have_count(1); pg.click('text=نورة')
    expect(pg.locator('h1')).to_have_text('نورة'); expect(pg.locator('dl.kv')).to_contain_text('ريال')
    expect(pg.locator('.card', has_text='الحسابات')).to_contain_text('@noura_ad'); ok('صفحة المعلن تعرض المعتمد')
    pg.select_option('#st', 'approved'); wait_for(lambda: [a for a in db('advertisers') if a['display_name'] == 'نورة'][0]['status'] == 'approved', 'حالة معتمد'); ok('تغيير حالة المعلن إلى معتمد')

    # ---- التكرارات
    pg.click('nav >> text=التكرارات'); expect(pg.locator('tbody tr')).to_have_count(1); expect(pg.locator('tbody tr')).to_contain_text('مؤكد')
    pg.click('text=إبقاؤهما منفصلين'); wait_for(lambda: db('duplicate_candidates')[0]['decision'] == 'keep_separate', 'قرار'); ok('قرار التكرار محفوظ (بلا دمج)')

    # ---- التصدير
    pg.click('nav >> text=التصدير')
    with pg.expect_download() as dl: pg.click('text=تنزيل ملف Excel')
    path = '/tmp/e2e-export.xlsx'; dl.value.save_as(path); expect(pg.locator('.msg.ok')).to_contain_text('تم إنشاء الملف')
    x = openpyxl.load_workbook(path); assert len(x.sheetnames) == 9 and all(s.sheet_view.rightToLeft for s in x.worksheets)
    rows = list(x['المعلنون'].iter_rows(min_row=2, values_only=True)); assert [r[1] for r in rows] == ['نورة'] and rows[0][8] == 1700, rows
    ok('تصدير المعتمد فقط: 9 أوراق RTL، ومعلنة واحدة معتمدة بسعرها')
    pg.select_option('#mode', 'all')
    with pg.expect_download() as dl2: pg.click('text=تنزيل ملف Excel')
    dl2.value.save_as('/tmp/e2e-export-all.xlsx'); x2 = openpyxl.load_workbook('/tmp/e2e-export-all.xlsx'); assert x2['المعلنون'].max_row - 1 == 4; ok('تصدير شامل لغير المعتمد: 4 معلنين')

    # ---- لقطات
    pg.click('nav >> text=المراجعة'); pg.wait_for_timeout(300); pg.screenshot(path='/tmp/e2e-review.png')
    pg.set_viewport_size({'width': 390, 'height': 800}); pg.click('nav >> text=الرئيسية'); pg.wait_for_timeout(300); pg.screenshot(path='/tmp/e2e-mobile.png')
    sw = pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'); assert sw, 'تمرير أفقي في الجوال'; ok('الجوال 390px: لا تمرير أفقي في الصفحة')

    # ---- حساب غير مفعّل
    pg.click('text=خروج'); pg.fill('#email', 'new@test'); pg.fill('#pw', 'pw'); pg.click('button[type=submit]')
    expect(pg.locator('h1')).to_have_text('حسابك بانتظار التفعيل'); ok('حساب بلا ملف شخصي: شاشة انتظار، بلا وصول للبيانات')

    assert not errors, errors; ok('لا أخطاء في وحدة التحكم')
    b.close()
