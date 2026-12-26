const CACHE='courier-radar-v87-console';
const STATIC=['/','/styles.css','/app.js','/scanner.js','/lib-shift.js','/lib-uber.js','/lib-parser.js','/map.js','/dark-map.js','/terminal.html','/lib-network.js','/lib-dispatch.js','/lib-screen.js','/lib-posterior.js','/nexus/nexus.css','/nexus/main.js','/nexus/data.js','/nexus/model.js','/nexus/layers.js','/nexus/format.js','/nexus/map.js','/nexus/dom.js','/nexus/charts.js','/nexus/matrices.js','/nexus/matrix-view.js','/nexus/registry.js','/nexus/panels.js','/nexus/neural.js','/nexus/console.js','/lib-net.js','/ui.css','/theme.css','/fx.css','/pixel.css','/fonts/departure-mono.woff2','/fx.js','/live.js','/sound.js','/manifest.webmanifest','/icon.svg'];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(STATIC)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin||new URL(event.request.url).pathname.startsWith('/api/')) return;
  event.respondWith(
    fetch(event.request)
      .then(response=>{
        if(!response.ok)return response;const copy=response.clone();
        caches.open(CACHE).then(cache=>cache.put(event.request,copy));
        return response;
      })
      .catch(()=>caches.match(event.request))
  );
});
