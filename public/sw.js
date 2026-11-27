const CACHE_NAME = 'aura-pwa-shell-v2';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/avatar-2d.js',
  '/avatar-aura.js',
  '/lipsync.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/assets/aistudio/Avatar_Aura_34e2ab6c.jpg',
  '/assets/aistudio/file_00000000b5ac820ebd1e47b0a769c27b_546d1598.png',
  '/assets/aistudio/file_000000006998820e9081010d095b0c20_640acf28.png',
  '/assets/aistudio/file_000000004cb0820eaa1fcefae5aceca6_b70cb2d6.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    /\.(mp4|webm|wav|mp3|ogg|glb|gltf)$/i.test(url.pathname)
  ) {
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      return (
        cached ||
        fetch(req).then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkRes;
        })
      );
    })
  );
});
