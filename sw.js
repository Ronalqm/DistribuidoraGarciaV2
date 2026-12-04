const CACHE_NAME = 'distribuidora-garcia-v3.2.8';

// Toda la app se guarda al instalar: así ninguna pantalla depende de la señal.
// Si se agrega un archivo nuevo a la app, hay que sumarlo aquí.
const ARCHIVOS_APP = [
  './',
  './index.html',
  './pos.html',
  './productos.html',
  './dashboard.html',
  './reportes.html',
  './historial.html',
  './garantias.html',
  './prestamos.html',
  './compras.html',
  './nota.html',
  './manifest.json',
  './image/logo-256.png',
  './css/tema.css',
  './css/garantias.css',
  './css/nota.css',
  './css/prestamos.css',
  './css/compras.css',
  './css/reporte_mensual.css',
  './js/tema.js',
  './js/cabecera.js',
  './js/supabase-config.js',
  './js/data.js',
  './js/index.js',
  './js/pos.js',
  './js/productos.js',
  './js/pdf.js',
  './js/dashboard.js',
  './js/reportes.js',
  './js/historial.js',
  './js/garantias.js',
  './js/prestamos.js',
  './js/compras.js',
  './js/nota.js'
];

// Librerías con versión fija: su contenido nunca cambia, así que se reutilizan
// entre versiones de la app en lugar de volver a descargarlas.
const LIBRERIAS = [
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.7/dist/css/bootstrap.min.css',
  'https://cdn.jsdelivr.net/npm/bootstrap@5.3.7/dist/js/bootstrap.bundle.min.js',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.13.1/font/bootstrap-icons.css',
  'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.13.1/font/bootstrap-icons.min.css',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
];

const HOSTS_INMUTABLES = ['cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // Los archivos propios son imprescindibles: si alguno falla, la versión
    // nueva no se instala y se sigue usando la anterior completa.
    await cache.addAll(ARCHIVOS_APP);

    // Las librerías se toman de la versión anterior si ya estaban guardadas.
    await Promise.allSettled(LIBRERIAS.map(async (url) => {
      const previa = await caches.match(url);
      if (previa) return cache.put(url, previa);
      return cache.add(url);
    }));
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;

  // Solo se cachean archivos estáticos (GET). Las llamadas a Supabase (datos y
  // autenticación) NUNCA pasan por la caché: siempre deben ser datos frescos.
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname.endsWith('.supabase.co') || url.hostname.endsWith('.supabase.in')) return;
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Librerías y fuentes con versión fija: primero la caché, sin volver a
  // pedirlas a internet en cada apertura.
  if (HOSTS_INMUTABLES.includes(url.hostname)) {
    e.respondWith(
      caches.match(req).then((guardada) => guardada || fetch(req).then((respuesta) => {
        if (respuesta.ok) {
          const copia = respuesta.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copia));
        }
        return respuesta;
      }))
    );
    return;
  }

  // Archivos de la app: se responde al instante con lo guardado y se
  // actualiza en segundo plano para la próxima vez.
  e.respondWith(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.match(req).then((cachedResponse) => {
        const fetchPromise = fetch(req).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            cache.put(req, networkResponse.clone());
          }
          return networkResponse;
        }).catch((err) => {
          if (cachedResponse) return cachedResponse;
          throw err;
        });
        return cachedResponse || fetchPromise;
      });
    })
  );
});

// La versión anterior se borra recién cuando la nueva ya tiene todo guardado.
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      );
    })
  );
});
