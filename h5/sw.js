/* 星轨：新家园 — Service Worker
   策略：缓存优先 + 运行时填充。
   首次访问边玩边缓存，第二次起完全离线可用。
   不做预缓存清单，因为 h5/ 与 dist/ 两套布局的资源路径不同。 */

const CACHE = 'star-home-v1';

self.addEventListener('install', function(e){
  self.skipWaiting();
});

self.addEventListener('activate', function(e){
  e.waitUntil(
    caches.keys().then(function(keys){
      return Promise.all(keys.filter(function(k){ return k !== CACHE; })
        .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function(e){
  var req = e.request;
  if (req.method !== 'GET') return;

  e.respondWith(
    caches.match(req).then(function(hit){
      if (hit) return hit;
      return fetch(req).then(function(res){
        // 只缓存同源、状态正常的响应
        if (res && res.status === 200 && res.type === 'basic'){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return res;
      }).catch(function(){
        // 离线且未缓存：导航请求回退到首页
        if (req.mode === 'navigate') return caches.match('./index.html');
      });
    })
  );
});
