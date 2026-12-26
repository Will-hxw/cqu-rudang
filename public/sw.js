/* global caches, self */

const cacheName = 'eqb-public-1'
const assetCacheName = 'eqb-assets-2'
const avatarCacheName = 'eqb-avatars-1'
const maxImmutableAssets = 24
const maxAvatarAssets = 200
const manifest = '/bank/manifest.json'
const shard = /^\/bank\/pages\/[a-f0-9]{64}\.json$/
const searchAsset = /^\/bank\/search\/[a-f0-9]{64}\.json$/
const immutableAsset = /^\/ui-images\/[^/]+\.[a-f0-9]{8,}\.webp$/
const chatAvatarAsset = /^\/chat-avatars\/\d+\.webp$/
const offline = '/offline.html'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.add(offline)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (
        (key.startsWith('eqb-public-') && key !== cacheName) ||
        (key.startsWith('eqb-assets-') && key !== assetCacheName) ||
        (key.startsWith('eqb-avatars-') && key !== avatarCacheName) ||
        key.startsWith('cquccp-')
      ) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api/')) return
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => (await caches.match(offline).catch(() => undefined))
        ?? new Response('离线中，请稍后重试。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })),
    )
    return
  }
  if (!url.search && immutableAsset.test(url.pathname)) {
    event.respondWith(cacheFirstAsset(request, assetCacheName, maxImmutableAssets))
    return
  }
  if (!url.search && chatAvatarAsset.test(url.pathname)) {
    event.respondWith(cacheFirstAsset(request, avatarCacheName, maxAvatarAssets))
    return
  }
  if (url.search || request.credentials !== 'omit' || (url.pathname !== manifest && !shard.test(url.pathname) && !searchAsset.test(url.pathname))) return
  event.respondWith(publicContent(request, url.pathname))
})

async function cacheFirstAsset(request, targetCache, maxEntries) {
  let cache = null
  try {
    cache = await caches.open(targetCache)
    const saved = await cache.match(request)
    if (saved) return saved
  } catch {
    cache = null
  }
  const response = await fetch(request)
  if (cache && response.ok) {
    try {
      await cache.put(request, response.clone())
      const keys = await cache.keys()
      for (const key of keys.slice(0, -maxEntries)) await cache.delete(key)
    } catch { /* Ignore quota or CacheStorage errors; the network response is already ready. */ }
  }
  return response
}

async function publicContent(request, path) {
  let cache = null
  try {
    cache = await caches.open(cacheName)
    if (path !== manifest) {
      const saved = await cache.match(request)
      if (saved) return saved
    }
  } catch {
    cache = null
  }
  try {
    const response = await fetch(request)
    if (!cache || !response.ok || !response.headers.get('content-type')?.includes('application/json')) return response
    if (path === manifest) {
      const payload = await response.clone().json().catch(() => null)
      if (payload && typeof payload === 'object' && payload.groups && typeof payload.groups === 'object') {
        const active = new Set(Object.values(payload.groups).flatMap(group => Array.isArray(group?.pages) ? group.pages : []))
        if (typeof payload.catalog === 'string') active.add(payload.catalog)
        for (const key of await cache.keys()) {
          const page = new URL(key.url).pathname
          if ((shard.test(page) || searchAsset.test(page)) && !active.has(page)) await cache.delete(key)
        }
      }
    }
    await cache.put(request, response.clone()).catch(() => {})
    const pages = (await cache.keys()).filter(key => shard.test(new URL(key.url).pathname))
    for (const key of pages.slice(0, -48)) await cache.delete(key)
    return response
  } catch {
    const saved = cache ? await cache.match(request).catch(() => undefined) : undefined
    if (saved) return saved
    return new Response('{}', { status: 503, headers: { 'Content-Type': 'application/json' } })
  }
}
