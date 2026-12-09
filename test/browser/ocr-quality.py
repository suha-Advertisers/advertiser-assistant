# حدود جودة القراءة من الصور (OCR حقيقي في Chromium). يثبّت ما نعرف أنه يعمل ويوثّق ما لا يعمل.
import sys
from playwright.sync_api import sync_playwright
url = sys.argv[1]
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(url + '/test/browser/ocr-harness.html'); pg.wait_for_function('window.__ready')
    def read(f): return ' | '.join(l['text'] for l in pg.evaluate('f => window.__ocr(f)', url + f)['lines'])
    clean = read('/test/fixtures/chat-shot.png')
    for must in ['سعر الإعلان حضوري 1800 ومنزلي 1500', 'جوالي 0551234567', 'ساكنة في الرياض حي الملقا', 'هلا فيك']: assert must in clean, (must, clean)
    print('✓ لقطة نظيفة: كل الأسطر صحيحة حرفيًا')
    dark = read('/test/fixtures/chat-shot-dark-western.jpg')
    for must in ['منزلي 900', '1200', '0509876543', 'حي الروضة']: assert must in dark, (must, dark)
    print('✓ لقطة داكنة مضغوطة 720px بأرقام غربية: السعران والجوال والحي صحيحة')
    indic = read('/test/fixtures/chat-shot-dark.jpg')
    print('ℹ لقطة داكنة بأرقام هندية (حد معروف):', 'جوال صحيح' if '٠٥٠٩٨٧٦٥٤٣' in indic else 'الجوال غير صحيح، تلزم مراجعة اليد')
    assert not errs, errs; b.close()
