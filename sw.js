/* Cache first. Bump VERSION whenever a file changes (and APP_VERSION in app.js to the same number), so the iPad picks up the new version and old caches are removed. */
var VERSION='timeboxing-v16';
var FILES=[
  './',
  'index.html',
  'styles.css',
  'app.js',
  'manifest.webmanifest',
  'fonts/caveat-600.woff2',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/apple-touch-icon.png'
];
self.addEventListener('install',function(e){
  e.waitUntil(caches.open(VERSION).then(function(c){return c.addAll(FILES.map(function(f){return new Request(f,{cache:'reload'});}));}).then(function(){return self.skipWaiting();}));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(keys){
    return Promise.all(keys.filter(function(k){return k!==VERSION;}).map(function(k){return caches.delete(k);}));
  }).then(function(){return self.clients.claim();}));
});
self.addEventListener('fetch',function(e){
  var req=e.request;
  if(req.method!=='GET')return;
  var url=new URL(req.url);
  if(url.origin!==location.origin)return;
  e.respondWith(
    caches.match(req,{ignoreSearch:true}).then(function(hit){
      if(hit)return hit;
      return fetch(req).then(function(res){
        if(res&&res.ok){var copy=res.clone();caches.open(VERSION).then(function(c){c.put(req,copy);});}
        return res;
      }).catch(function(){
        if(req.mode==='navigate')return caches.match('index.html');
        return Response.error();
      });
    })
  );
});
