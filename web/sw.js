// عامل خلفي بسيط: يخزّن «هيكل التطبيق» (HTML/CSS/JS/المحرك/المكتبات) ليفتح التطبيق بسرعة وبلا صفحة خطأ المتصفح عند انقطاع الإنترنت.
// الاستراتيجية: الشبكة أولًا، والنسخة المخزّنة احتياطًا. فالتحديث بعد كل نشر يصل فورًا عند الاتصال، ولا تبقى نسخة قديمة عالقة.
// لا يخزّن أي طلب إلى Supabase (طلبات من نطاق آخر) ولا أي طلب غير GET: البيانات لا تُخزَّن على الجهاز عبر هذا الملف.
const CACHE = 'advassist-shell-v1';

self.addEventListener('install', (e) => { self.skipWaiting(); });

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request; const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname.includes('/vendor/ocr/')) return;                              // ~13MB تُحمَّل عند الحاجة فقط ولا تُخزَّن       // Supabase وغيره: مباشرة للشبكة
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') cache.put(req, res.clone());           // لا نخزّن الأخطاء ولا الاستجابات الغريبة
      return res;
    } catch {
      const hit = await cache.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') { const shell = await cache.match(new URL('index.html', self.registration.scope).href); if (shell) return shell; }
      return new Response('غير متصل بالإنترنت', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  })());
});
