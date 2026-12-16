/* La aplicacion abre sin internet. Los datos viajan por /api y nunca se guardan aca: los maneja IndexedDB. */
const CACHE = 'remarca-v1'
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const r = await fetch('/', { cache: 'reload' })
    const html = await r.clone().text()
    await cache.put('/', r)
    const archivos = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1])
    await cache.addAll([...new Set(archivos)])
    for (const css of archivos.filter((x) => x.endsWith('.css'))) {
      const texto = await (await cache.match(css)).text()
      await cache.addAll([...new Set([...texto.matchAll(/url\((\/[^)]+)\)/g)].map((m) => m[1]))])
    }
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request, { signal: AbortSignal.timeout(4000) })
        if (r.ok) (await caches.open(CACHE)).put('/', r.clone())
        return r
      } catch { return (await caches.match('/')) ?? Response.error() }
    })())
    return
  }
  e.respondWith((async () => {
    const guardado = await caches.match(e.request)
    if (guardado) return guardado
    const r = await fetch(e.request)
    if (r.ok && r.type === 'basic') (await caches.open(CACHE)).put(e.request, r.clone())
    return r
  })())
})