/* Couche de données : fait parler la page avec Supabase.
   Elle expose la même petite interface que la page utilisait déjà :
   db.collection(chemin).onSnapshot(cb, errCb) / .doc(id).set(data) / .doc(id).delete()
   Les données partagées sont visibles par tout le foyer ; les données privées
   (chemin "data/users/<id>") ne sont lisibles que par leur auteur (règles RLS côté serveur). */
(function(){
'use strict';
var ZERO='00000000-0000-0000-0000-000000000000';
var PAGE=1000;

function create(sb, household, uid){
  var caches={};        // chemin interne -> { id: data }
  var listeners={};     // chemin interne -> [ {cb, err} ]
  var pending={};       // "chemin|id" -> nombre d'écritures en cours
  var loaded=false, fromCache=true, closed=false;
  var storeKey='pf-cache-'+household+'-'+uid, saveTimer=null;

  function internal(coll){
    var m=/^data\/users\/(.+)$/.exec(coll);
    if(m){ if(m[1]!==uid) return null; return {path:'private',owner:uid}; }
    return {path:coll,owner:ZERO};
  }
  function bucket(path){ return caches[path]||(caches[path]={}); }

  function readCache(){
    try{
      var raw=localStorage.getItem(storeKey); if(!raw) return false;
      var o=JSON.parse(raw); if(!o||typeof o!=='object') return false;
      caches=o; return true;
    }catch(e){ return false; }
  }
  function saveCacheSoon(){
    if(saveTimer) return;
    saveTimer=setTimeout(function(){
      saveTimer=null;
      try{ localStorage.setItem(storeKey,JSON.stringify(caches)); }catch(e){}
    },600);
  }
  function snapFor(path){
    var b=bucket(path);
    return {
      docs:Object.keys(b).map(function(id){ var d=b[id]; return {id:id,exists:true,data:function(){return d;}}; }),
      metadata:{fromCache:fromCache}
    };
  }
  function notify(path){
    (listeners[path]||[]).slice().forEach(function(l){ try{ l.cb(snapFor(path)); }catch(e){ if(window.console) console.error(e); } });
  }
  function notifyAll(){
    var seen={};
    Object.keys(listeners).forEach(function(p){seen[p]=1;});
    Object.keys(seen).forEach(notify);
  }
  function failAll(err){
    Object.keys(listeners).forEach(function(p){ listeners[p].slice().forEach(function(l){ if(l.err) try{l.err(err);}catch(e){} }); });
  }

  /* chargement complet du foyer (au démarrage, à la reconnexion, au retour dans l'appli) */
  var loading=null;
  function loadAll(){
    if(loading) return loading;
    loading=(async function(){
      var rows=[], from=0;
      for(;;){
        var r=await sb.from('fam_docs').select('path,id,owner,data').eq('household',household).range(from,from+PAGE-1);
        if(r.error) throw r.error;
        rows=rows.concat(r.data||[]);
        if(!r.data||r.data.length<PAGE) break;
        from+=PAGE;
      }
      var next={};
      rows.forEach(function(x){ (next[x.path]||(next[x.path]={}))[x.id]=x.data; });
      // garder ce qui est en cours d'écriture localement
      Object.keys(pending).forEach(function(k){
        if(pending[k]<=0) return;
        var i=k.indexOf('|'), p=k.slice(0,i), id=k.slice(i+1);
        var cur=caches[p]&&caches[p][id];
        if(cur!==undefined){ (next[p]||(next[p]={}))[id]=cur; } else if(next[p]) delete next[p][id];
      });
      caches=next; loaded=true; fromCache=false;
      saveCacheSoon(); notifyAll();
    })().then(function(){ loading=null; },function(e){ loading=null; throw e; });
    return loading;
  }

  /* temps réel */
  var channel=null, everSubscribed=false;
  function onChange(p){
    if(closed) return;
    var row=p.new&&p.new.path?p.new:p.old;
    if(!row||row.household!==household) return;
    var ph=row.path;
    if(row.owner!==ZERO&&row.owner!==uid) return;
    var key=ph+'|'+row.id;
    if(pending[key]>0) return;
    var b=bucket(ph);
    if(p.eventType==='DELETE') delete b[row.id]; else b[row.id]=p.new.data;
    saveCacheSoon(); notify(ph);
  }
  function subscribe(){
    channel=sb.channel('fam-'+household)
      .on('postgres_changes',{event:'*',schema:'public',table:'fam_docs',filter:'household=eq.'+household},onChange)
      .subscribe(function(status){
        if(status==='SUBSCRIBED'){
          if(everSubscribed) loadAll().catch(function(){});   // on a pu rater des changements pendant la coupure
          everSubscribed=true;
        }
      });
  }
  function onVisible(){ if(document.visibilityState==='visible'&&loaded) loadAll().catch(function(){}); }
  function onOnline(){ loadAll().catch(function(){}); }
  document.addEventListener('visibilitychange',onVisible);
  window.addEventListener('online',onOnline);

  /* écritures */
  function mapError(e){
    var code=e&&(e.code||'');
    var err=new Error((e&&e.message)||'Écriture impossible');
    err.code=(code==='42501'||code==='PGRST301'||/row-level security/i.test(err.message))?'invalid_argument':'unavailable';
    return err;
  }
  function begin(key){ pending[key]=(pending[key]||0)+1; }
  function end(key){ pending[key]=Math.max(0,(pending[key]||1)-1); }
  async function write(path,owner,id,data,del){
    var key=path+'|'+id, b=bucket(path);
    if(del) delete b[id]; else b[id]=data;
    begin(key); saveCacheSoon(); notify(path);
    try{
      var r=del
        ? await sb.from('fam_docs').delete().eq('household',household).eq('path',path).eq('id',id).eq('owner',owner)
        : await sb.from('fam_docs').upsert({household:household,path:path,id:id,owner:owner,data:data},{onConflict:'household,path,id,owner'});
      if(r.error) throw r.error;
    }catch(e){
      end(key);
      loadAll().catch(function(){});   // revient à l'état du serveur
      throw mapError(e);
    }
    end(key);
  }

  function collection(coll){
    var it=internal(coll);
    return {
      doc:function(id){
        return {
          set:function(data){
            if(!it) return Promise.reject(mapError({code:'42501'}));
            return write(it.path,it.owner,id,JSON.parse(JSON.stringify(data)),false);
          },
          delete:function(){
            if(!it) return Promise.reject(mapError({code:'42501'}));
            return write(it.path,it.owner,id,null,true);
          }
        };
      },
      onSnapshot:function(cb,err){
        if(!it) return function(){};
        var l={cb:cb,err:err};
        (listeners[it.path]||(listeners[it.path]=[])).push(l);
        if(loaded||fromCacheReady) setTimeout(function(){ if(!closed) try{ cb(snapFor(it.path)); }catch(e){} },0);
        return function(){ var a=listeners[it.path]||[]; var i=a.indexOf(l); if(i>=0) a.splice(i,1); };
      }
    };
  }

  var fromCacheReady=readCache();
  var api={
    collection:collection,
    start:function(){
      subscribe();
      return loadAll().catch(function(e){ failAll(e); throw e; });
    },
    reload:loadAll,
    close:function(){
      closed=true; document.removeEventListener('visibilitychange',onVisible); window.removeEventListener('online',onOnline);
      try{ if(channel) sb.removeChannel(channel); }catch(e){}
    },
    clearLocal:function(){ try{ localStorage.removeItem(storeKey); }catch(e){} },
    /* import d'une sauvegarde : { collections: { nom: { id: data } } } , partagé uniquement */
    importShared:async function(collections){
      var rows=[];
      Object.keys(collections||{}).forEach(function(c){
        var docs=collections[c]; if(!docs||typeof docs!=='object') return;
        Object.keys(docs).forEach(function(id){
          rows.push({household:household,path:c,id:id,owner:ZERO,data:docs[id]});
        });
      });
      for(var i=0;i<rows.length;i+=200){
        var r=await sb.from('fam_docs').upsert(rows.slice(i,i+200),{onConflict:'household,path,id,owner'});
        if(r.error) throw mapError(r.error);
      }
      await loadAll();
      return rows.length;
    },
    exportShared:function(names){
      var o={};
      names.forEach(function(n){ o[n]=JSON.parse(JSON.stringify(bucket(n))); });
      return o;
    }
  };
  return api;
}
window.FamDb={create:create,ZERO:ZERO};
})();
