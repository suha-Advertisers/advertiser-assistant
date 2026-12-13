# سيناريو المستخدم الكامل. كل فحص يطبع ✓ أو يفشل الاختبار. الحالة الفعلية تُقرأ من الخادم الوهمي لا من الواجهة فقط.
import sys, json, io, urllib.request, os
from playwright.sync_api import sync_playwright, expect
import openpyxl

WEB, API, SITE = sys.argv[1], sys.argv[2], sys.argv[3]
def db(t): return json.load(urllib.request.urlopen(f'{API}/__db/{t}'))
def dbs(t): return json.load(urllib.request.urlopen(f'{SITE}/__db/{t}'))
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
    expect(pg.locator('.card .msg.warn', has_text='مستورد سابقًا').first).to_be_visible(); assert len(db('advertisers')) == 1; ok('إعادة الرفع: لا تكرار')

    # ZIP مرفوض بوضوح
    pg.set_input_files('#files', {'name': 'x.zip', 'mimeType': 'application/zip', 'buffer': b'PK'})
    expect(pg.locator('.card .msg.bad', has_text='ZIP').first).to_be_visible(); ok('ZIP: رسالة واضحة بدل فشل صامت')

    # ---- استيراد إكسل
    pg.set_input_files('#files', {'name': 'بلوقرز غرب الرياض.xlsx', 'mimeType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'buffer': buf.getvalue()})
    expect(pg.locator('.card .msg.ok', has_text='3 معلنًا').first).to_be_visible(timeout=20000); ok('استيراد إكسل: ' + pg.locator('.card .msg.ok', has_text='3 معلنًا').first.inner_text())
    expect(pg.locator('.card .msg.ok', has_text='صُنّفوا في «غرب الرياض»').first).to_be_visible()
    fl = [r for r in db('extraction_records') if r['field'] == 'location' and r['value_json'].get('source') == 'filename']
    assert len(fl) == 3 and all(r['value_json']['region_slug'] == 'riyadh' and r['value_json']['city'] == 'غرب الرياض' and r['status'] == 'pending' for r in fl), fl
    ok('اسم الملف «بلوقرز غرب الرياض» صنّف المعلنين الثلاثة في غرب الرياض (بانتظار الاعتماد)')
    recs = db('extraction_records'); assert any(r['field'] == 'account' and r['value_json'].get('handle') == 'reem_ad' for r in recs); ok('الرابط المخفي خلف نص الخلية استُخرج في المتصفح')
    pg.wait_for_timeout(800)
    assert len(db('duplicate_candidates')) == 1 and db('duplicate_candidates')[0]['class'] == 'confirmed'; ok('تكرار مؤكد بين ريم وريم (حساب مشترك + اسم)')

    # ---- لقطة شاشة (OCR حقيقي داخل المتصفح)
    FIX = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'fixtures', 'chat-shot.png')
    pg.click('nav >> text=الاستيراد'); expect(pg.locator('h1')).to_have_text('الاستيراد')
    pg.set_input_files('#shots', FIX)
    expect(pg.locator('.card .msg.bad').first).to_contain_text('اختر معلنًا'); ok('صورة بلا معلن ولا اسم جديد: رسالة واضحة قبل أي معالجة')
    pg.fill('#shot-new', 'منى'); pg.select_option('#shot-side', 'left')
    pg.set_input_files('#shots', FIX)
    ta = pg.locator('textarea[aria-label="النص المقروء من الصورة"]'); expect(ta).to_be_visible(timeout=90000)
    txt = ta.input_value(); print('  OCR:', txt.replace('\n', ' | '))
    assert '1800' in txt and '0551234567' in txt and 'هلا فيك' not in txt; ok('OCR عربي حقيقي: قرأ السعر والجوال، واستبعد فقاعة الجانب الآخر')
    pg.click('text=استخراج الأدلة'); expect(pg.locator('.msg.ok').first).to_contain_text('اكتمل', timeout=20000)
    wait_for(lambda: any(a['display_name'] == 'منى' for a in db('advertisers')), 'معلنة منى')
    mona = [a for a in db('advertisers') if a['display_name'] == 'منى'][0]
    mr = [r for r in db('extraction_records') if r['advertiser_id'] == mona['id']]
    assert mr and all(r['status'] == 'pending' and r['value_json']['source'] == 'ocr' and r['confidence'] <= 0.9 for r in mr), mr
    assert {r['field'] for r in mr} >= {'price', 'contact'}; assert any(r['field'] == 'price' and r['value_json'].get('amount') == 1800 for r in mr)
    assert db('source_files')[-1]['file_type'] == 'pasted'; ok('الأدلة من الصورة محفوظة بانتظار المراجعة، موسومة OCR، والثقة أقل من 90%')

    # ---- المراجعة
    pg.click('nav >> text=المراجعة')
    expect(pg.locator('h1')).to_have_text('المراجعة')
    expect(pg.locator('text=ملاحظات من ملفات الإكسل')).to_be_visible(); ok('ملاحظات إكسل (السعر المركّب) تظهر للمراجع')
    expect(pg.locator('tbody tr', has_text='منى').first.locator('.tag', has_text='من صورة')).to_be_visible(); ok('أدلة الصور تظهر في المراجعة بوسم «من صورة»')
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
    pg.click('nav >> text=المعلنون'); expect(pg.locator('h1')).to_contain_text('المعلنون (5)')
    # تصنيف حسب المنطقة: لا مكان معتمد => «غير مصنّف»، وبعد اعتماد مكان نورة تظهر تحت الرياض
    expect(pg.locator('tbody tr', has_text='نورة')).to_contain_text('غير مصنّف')
    pg.click('nav >> text=المراجعة'); loc = pg.locator('tbody tr', has_text='نورة').filter(has_text='الملقا'); expect(loc).to_have_count(1); loc.locator('button.ok').click()
    wait_for(lambda: any(l['region_slug'] == 'riyadh' for l in db('advertiser_locations')), 'مكان معتمد')
    pg.click('nav >> text=المعلنون'); expect(pg.locator('h1')).to_contain_text('المعلنون (5)')
    pg.select_option('#rg', 'riyadh'); expect(pg.locator('tbody tr')).to_have_count(1); expect(pg.locator('tbody tr')).to_contain_text('نورة')
    pg.select_option('#rg', ''); ok('تصنيف المعلنين حسب المنطقة من الأماكن المعتمدة (غير المعتمد = غير مصنّف)')
    pg.fill('#q', 'نور'); expect(pg.locator('tbody tr')).to_have_count(1); pg.click('text=نورة')
    expect(pg.locator('h1')).to_have_text('نورة'); expect(pg.locator('dl.kv')).to_contain_text('ريال')
    expect(pg.locator('.card', has_text='الحسابات')).to_contain_text('@noura_ad'); ok('صفحة المعلن تعرض المعتمد')
    pg.select_option('#st', 'approved'); wait_for(lambda: [a for a in db('advertisers') if a['display_name'] == 'نورة'][0]['status'] == 'approved', 'حالة معتمد'); ok('تغيير حالة المعلن إلى معتمد')

    # ---- التكرارات
    pg.click('nav >> text=التكرارات'); expect(pg.locator('tbody tr')).to_have_count(1); expect(pg.locator('tbody tr')).to_contain_text('مؤكد')
    pg.click('button:has-text("إبقاؤهما منفصلين")'); wait_for(lambda: db('duplicate_candidates')[0]['decision'] == 'keep_separate', 'قرار'); ok('قرار التكرار محفوظ (بلا دمج)')

    # ---- التصدير
    pg.click('nav >> text=التصدير')
    with pg.expect_download() as dl: pg.click('text=تنزيل ملف Excel')
    path = '/tmp/e2e-export.xlsx'; dl.value.save_as(path); expect(pg.locator('.msg.ok')).to_contain_text('تم إنشاء الملف')
    x = openpyxl.load_workbook(path); assert len(x.sheetnames) == 9 and all(s.sheet_view.rightToLeft for s in x.worksheets)
    rows = list(x['المعلنون'].iter_rows(min_row=2, values_only=True)); assert [r[1] for r in rows] == ['نورة'] and rows[0][8] == 1700, rows
    ok('تصدير المعتمد فقط: 9 أوراق RTL، ومعلنة واحدة معتمدة بسعرها')
    pg.select_option('#mode', 'all')
    with pg.expect_download() as dl2: pg.click('text=تنزيل ملف Excel')
    dl2.value.save_as('/tmp/e2e-export-all.xlsx'); x2 = openpyxl.load_workbook('/tmp/e2e-export-all.xlsx'); assert x2['المعلنون'].max_row - 1 == 5; ok('تصدير شامل لغير المعتمد: 5 معلنين')

    # ---- تصدير للموقع (CSV بصيغة استيراد موقع دليل المعلنين)
    with pg.expect_download() as dl3: pg.click('button:has-text("تنزيل CSV للموقع")')
    dl3.value.save_as('/tmp/e2e-site.csv'); expect(pg.locator('.msg.ok', has_text='تم إنشاء الملف:')).to_be_visible()
    raw = open('/tmp/e2e-site.csv', encoding='utf-8-sig').read()
    import csv as _csv
    rows = list(_csv.reader(io.StringIO(raw))); assert rows[0] == ['الاسم الكامل', 'اسم المستخدم', 'المنطقة', 'المدينة', 'الحي', 'المنصة', 'المتابعون', 'رابط الحساب', 'رقم التواصل', 'سعر الحضور', 'سعر المنزل'], rows[0]
    assert dl3.value.suggested_filename.startswith('معلنين_') and dl3.value.suggested_filename.endswith('.csv'), dl3.value.suggested_filename
    nora = [r for r in rows[1:] if r[0] == 'نورة']; assert len(nora) == 1, rows
    assert nora[0][2] == 'riyadh' and nora[0][5] == 'Snapchat' and nora[0][7] == 'https://www.snapchat.com/add/noura_ad' and nora[0][10] == '1700', nora
    assert len(rows) == 2; ok('تصدير للموقع: ملف CSV بأعمدة الموقع، المعتمد فقط (نورة: منطقة riyadh، حساب سناب، سعر منزلي 1700)')
    pg.select_option('#site-mode', 'all')
    with pg.expect_download() as dl4: pg.click('button:has-text("تنزيل CSV للموقع")')
    dl4.value.save_as('/tmp/e2e-site-all.csv'); expect(pg.locator('.msg.warn', has_text='لم يُصدَّروا لأنهم بلا منطقة')).to_be_visible()
    rows2 = list(_csv.reader(io.StringIO(open('/tmp/e2e-site-all.csv', encoding='utf-8-sig').read()))); assert [r[0] for r in rows2[1:]] == ['نورة'], rows2
    ok('غير المصنّفين لا يُصدَّرون (الموقع يتخطاهم) ويظهر تنبيه بهم')

    # ---- دمج المكرَّرين (الواجهة؛ منطق الدمج الحقيقي مُختبر داخل Postgres)
    pg.click('nav >> text=التكرارات'); expect(pg.locator('h1')).to_have_text('التكرارات')
    pg.click('role=tab[name*="أُبقيت منفصلة"]'); pg.click('button:has-text("إعادة للقرار")')
    wait_for(lambda: db('duplicate_candidates')[0]['decision'] == 'pending', 'إعادة للقرار')
    pg.click('role=tab[name*="بانتظار القرار"]'); expect(pg.locator('tbody tr')).to_have_count(1)
    pg.click('button:has-text("تعليم للدمج")'); wait_for(lambda: db('duplicate_candidates')[0]['decision'] == 'merge', 'تعليم للدمج')
    pg.click('role=tab[name*="معلّقة للدمج"]'); expect(pg.locator('.msg.warn')).to_contain_text('لم تُدمج بعد'); expect(pg.locator('tbody tr')).to_have_count(1)
    ok('الزوج المعلَّم للدمج يظهر في تبويب «معلّقة للدمج» (بدل أن يختفي)')
    before = len([a for a in db('advertisers') if not a.get('merged_into_id')])
    pg.click('button:has-text("دمج الآن")'); expect(pg.locator('dialog')).to_contain_text('سيُدمج'); pg.screenshot(path='/tmp/e2e-merge.png'); pg.click('dialog button.pri')
    wait_for(lambda: len([a for a in db('advertisers') if not a.get('merged_into_id')]) == before - 1, 'الدمج')
    logs = db('merge_log'); assert len(logs) == 1 and not logs[0]['undone_at']; ok('دمج الآن: معلن واحد صار مدموجًا في الآخر وسُجّل في merge_log')
    pg.click('nav >> text=المعلنون'); expect(pg.locator('h1')).to_contain_text(f'المعلنون ({before - 1})'); ok('المعلن المدموج اختفى من قائمة المعلنين')
    pg.click('nav >> text=التكرارات'); pg.click('role=tab[name*="تم دمجها"]'); expect(pg.locator('tbody tr')).to_have_count(1)
    pg.click('button:has-text("تراجع")'); wait_for(lambda: db('merge_log')[0]['undone_at'] and len([a for a in db('advertisers') if not a.get('merged_into_id')]) == before, 'التراجع'); ok('التراجع عن الدمج أعاد المعلن')

    # ---- اعتماد الكل
    pg.click('nav >> text=المراجعة'); expect(pg.locator('h1')).to_have_text('المراجعة')
    pend0 = len([r for r in db('extraction_records') if r['status'] in ('pending', 'conflict')]); assert pend0 > 5, pend0
    expect(pg.locator('button.pri', has_text='اعتماد الكل')).to_be_enabled(); pg.click('button.pri:has-text("اعتماد الكل")')
    expect(pg.locator('dialog')).to_contain_text('اعتماد'); pg.click('dialog button.pri')
    expect(pg.locator('.msg.ok', has_text='اعتُمد')).to_be_visible(timeout=60000)
    pend1 = len([r for r in db('extraction_records') if r['status'] in ('pending', 'conflict')])
    assert pend1 < pend0 and pend1 > 0, (pend0, pend1)
    expect(pg.locator('.msg.warn', has_text='بقي معلّقًا')).to_be_visible()
    approved_advs = [a for a in db('advertisers') if a['status'] == 'approved']; assert len(approved_advs) >= 2, approved_advs
    ok(f'اعتماد الكل: من {pend0} معلّقًا صار {pend1} (الباقي يحتاج قرارك مع السبب)، ومعلنون معتمدون تلقائيًا: {len(approved_advs)}')
    assert not any(p['slot'] == 'home' and p['verification'] == 'approved' and [x for x in db('advertiser_prices') if x['advertiser_id'] == p['advertiser_id'] and x['slot'] == 'home' and x['verification'] == 'approved' and x['id'] != p['id']] for p in db('advertiser_prices')); ok('لم يتكرر سعر معتمد في خانة واحدة')

    # ---- إرسال مباشر إلى موقع دليل المعلنين
    pg.click('nav >> text=الإعدادات'); card = pg.locator('.card', has_text='ربط موقع دليل المعلنين')
    pg.fill('#site-url', SITE); pg.fill('#site-key', 'test-publishable-key-0123456789'); card.locator('button.pri').click(); expect(pg.locator('.toast')).to_contain_text('حُفظ ربط الموقع')
    pg.fill('#site-key', 'service_role_secret_key_0123456789'); card.locator('button.pri').click(); expect(pg.locator('.toast')).to_contain_text('غير صالح'); ok('مفتاح service_role يُرفض عند ربط الموقع')
    pg.fill('#site-key', 'test-publishable-key-0123456789'); card.locator('button.pri').click()
    pg.click('nav >> text=التصدير'); pg.click('button:has-text("معاينة الإرسال")'); expect(pg.locator('dialog')).to_contain_text('الدخول إلى الموقع')
    pg.fill('dialog input[type=email]', 'site@test'); pg.fill('dialog input[type=password]', 'غلط'); pg.click('dialog button.pri')
    expect(pg.locator('.msg.bad', has_text='غير صحيحة')).to_be_visible(); ok('كلمة مرور الموقع الخاطئة: رسالة واضحة')
    pg.click('button:has-text("معاينة الإرسال")'); pg.fill('dialog input[type=email]', 'site@test'); pg.fill('dialog input[type=password]', 'spw'); pg.click('dialog button.pri')
    expect(pg.locator('.msg.ok', has_text='المعاينة (لم يُكتب شيء بعد)')).to_be_visible(timeout=20000); pg.screenshot(path='/tmp/e2e-push-preview.png')
    assert len(dbs('advertisers')) == 1, 'المعاينة لا تكتب'
    expect(pg.locator('.msg.warn', has_text='قيمهم مختلفة عن الموقع')).to_contain_text('نورة'); ok('المعاينة: لا كتابة، وتعارض سعر نورة (999 بالموقع) معروض')
    pg.click('button:has-text("إرسال الآن")'); expect(pg.locator('.msg.ok', has_text='تم:')).to_be_visible(timeout=20000)
    S = dbs('advertisers'); nora = [a for a in S if a['id'] == 'S-nora'][0]
    assert nora['price_home'] == 999, 'السعر الموجود لم يُستبدل'; assert nora['price_attendance'] == 1800 and nora.get('snapchat_url') == 'https://www.snapchat.com/add/noura_ad', nora
    assert len([a for a in S if a['full_name'] == 'نورة']) == 1, 'لا تكرار لنورة'; ok('الإرسال: نورة الموجودة أُكملت خاناتها الفارغة ولم يُستبدل سعرها ولم تتكرر')
    new_rows = [a for a in S if a['id'] != 'S-nora']; print('  أُضيف للموقع:', [(a['full_name'], a['region_slug'], a.get('platform')) for a in new_rows])
    mona_site = [a for a in S if a['full_name'] == 'منى']; assert mona_site and mona_site[0]['city'] == 'أخرى' and mona_site[0]['region_slug'] == 'riyadh', mona_site; assert nora['city'] is None, 'الموجود عند الموقع لا يُملأ بأخرى'
    ok('منى (الرياض بلا جهة فرعية) دخلت «أخرى» في الموقع، ونورة الموجودة لم تُمَسّ')
    assert new_rows, 'لم يُضف شيء جديد'; assert all(a['region_slug'] in {r['slug'] for r in dbs('regions')} for a in S)
    n_before = len(S); pg.click('button:has-text("معاينة الإرسال")'); pg.fill('dialog input[type=email]', 'site@test'); pg.fill('dialog input[type=password]', 'spw'); pg.click('dialog button.pri')
    expect(pg.locator('.msg.ok', has_text='المعاينة')).to_contain_text('سيُضاف 0', timeout=20000); assert len(dbs('advertisers')) == n_before; ok('إرسال ثانٍ: لا شيء جديد (idempotent)')
    pg.click('button:has-text("إلغاء")')

    # ---- لقطات
    pg.click('nav >> text=المراجعة'); pg.wait_for_timeout(300); pg.screenshot(path='/tmp/e2e-review.png')
    pg.set_viewport_size({'width': 390, 'height': 800}); pg.click('nav >> text=الرئيسية'); pg.wait_for_timeout(300); pg.screenshot(path='/tmp/e2e-mobile.png')
    sw = pg.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'); assert sw, 'تمرير أفقي في الجوال'; ok('الجوال 390px: لا تمرير أفقي في الصفحة')

    # ---- حساب غير مفعّل
    pg.click('text=خروج'); pg.fill('#email', 'new@test'); pg.fill('#pw', 'pw'); pg.click('button[type=submit]')
    expect(pg.locator('h1')).to_have_text('حسابك بانتظار التفعيل'); ok('حساب بلا ملف شخصي: شاشة انتظار، بلا وصول للبيانات')

    # ---- التثبيت (PWA)
    m = pg.evaluate("fetch('manifest.webmanifest').then(r => r.json())")
    assert m['display'] == 'standalone' and m['lang'] == 'ar' and m['dir'] == 'rtl' and m['start_url'] and any(i['purpose'] == 'maskable' for i in m['icons']); ok('manifest: عربي RTL وملء الشاشة وأيقونة قابلة للقص')
    for i in m['icons']:
        r = pg.evaluate("u => fetch(u).then(r => [r.status, r.headers.get('content-type')])", i['src']); assert r == [200, 'image/png'], (i, r)
    ok('الأيقونات تُخدم كـ PNG')
    pg.evaluate("navigator.serviceWorker.ready.then(() => true)")
    pg.reload(); pg.wait_for_function("navigator.serviceWorker.controller !== null", timeout=10000); ok('العامل الخلفي سُجّل ويتحكم بالصفحة')
    cdp = ctx.new_cdp_session(pg); ie = cdp.send('Page.getInstallabilityErrors')['installabilityErrors']
    assert not ie, ie; ok('Chrome لا يرى عوائق أمام التثبيت (installability errors = 0)')
    pg.wait_for_timeout(800)
    ctx.set_offline(True); pg.reload()
    expect(pg.locator('#app')).to_contain_text('خطأ في الاتصال', timeout=8000); assert pg.evaluate('document.documentElement.dir') == 'rtl'; ok('بلا إنترنت: يفتح هيكل التطبيق برسالة اتصال واضحة (لا صفحة خطأ المتصفح)')
    keys = pg.evaluate("caches.keys()"); assert keys == ['advassist-shell-v1'], keys
    urls = pg.evaluate("caches.open('advassist-shell-v1').then(c => c.keys()).then(ks => ks.map(k => new URL(k.url).pathname))")
    assert not any('/rest/v1' in u or '/auth/v1' in u or u.startswith('/__db') for u in urls), urls; ok('الكاش يحوي الهيكل فقط ولا طلبات قاعدة البيانات (' + str(len(urls)) + ' ملفًا)')
    ctx.set_offline(False)

    assert not errors, errors; ok('لا أخطاء في وحدة التحكم')
    b.close()
