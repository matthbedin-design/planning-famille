/* Service worker : ouverture hors connexion et notifications. */
var CACHE='planning-familial-v1';
var SHELL=['./','index.html','style.css','config.js','engine.js','db.js','auth.js','push.js','app.js','vendor/supabase.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png'];

self.addEventListener('install',function(e){
  e.waitUntil(caches.open(CACHE).then(function(c){ return Promise.all(SHELL.map(function(u){ return c.add(u).catch(function(){}); })); }).then(function(){ return self.skipWaiting(); }));
});
self.addEventListener('activate',function(e){
  e.waitUntil(caches.keys().then(function(ks){ return Promise.all(ks.filter(function(k){return k!==CACHE;}).map(function(k){return caches.delete(k);})); }).then(function(){ return self.clients.claim(); }));
});
/* réseau d'abord pour les fichiers de l'appli, copie en secours ; jamais pour l'API */
self.addEventListener('fetch',function(e){
  var req=e.request;
  if(req.method!=='GET') return;
  var url=new URL(req.url);
  if(url.origin!==location.origin) return;
  e.respondWith(
    fetch(req).then(function(res){
      if(res&&res.ok){ var copy=res.clone(); caches.open(CACHE).then(function(c){ c.put(req,copy); }); }
      return res;
    }).catch(function(){
      return caches.match(req).then(function(m){ return m||caches.match('index.html'); });
    })
  );
});

self.addEventListener('push',function(e){
  var d={}; try{ d=e.data?e.data.json():{}; }catch(x){ d={title:'Planning familial',body:e.data?e.data.text():''}; }
  var title=d.title||'Planning familial';
  e.waitUntil(self.registration.showNotification(title,{
    body:d.body||'', tag:d.tag||undefined, icon:'icons/icon-192.png', badge:'icons/badge.png',
    data:{url:d.url||'./'}, renotify:!!d.tag
  }));
});
self.addEventListener('notificationclick',function(e){
  e.notification.close();
  var target=new URL((e.notification.data&&e.notification.data.url)||'./',self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(function(list){
    for(var i=0;i<list.length;i++){
      var c=list[i];
      if(c.url.indexOf(self.registration.scope)===0&&'focus' in c){ try{ c.navigate(target); }catch(x){} return c.focus(); }
    }
    return self.clients.openWindow(target);
  }));
});
