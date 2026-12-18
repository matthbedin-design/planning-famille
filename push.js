/* Notifications sur l'appareil (Web Push). */
(function(){
'use strict';
function b64ToU8(s){
  var p='='.repeat((4-s.length%4)%4), b=(s+p).replace(/-/g,'+').replace(/_/g,'/'), raw=atob(b), out=new Uint8Array(raw.length);
  for(var i=0;i<raw.length;i++) out[i]=raw.charCodeAt(i); return out;
}
function u8ToB64(buf){
  var a=new Uint8Array(buf), s=''; for(var i=0;i<a.length;i++) s+=String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function isIos(){ return /iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1); }
function standalone(){ try{ return (window.matchMedia&&matchMedia('(display-mode: standalone)').matches)||navigator.standalone===true; }catch(e){ return false; } }
function supported(){ return 'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window; }
function tz(){ try{ return Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/Paris'; }catch(e){ return 'Europe/Paris'; } }

async function current(){
  if(!supported()) return null;
  var reg=await navigator.serviceWorker.getRegistration();
  if(!reg) return null;
  return reg.pushManager.getSubscription();
}
/* 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on' */
async function status(){
  if(!supported()) return isIos()&&!standalone()?'needs-install':'unsupported';
  if(isIos()&&!standalone()) return 'needs-install';
  if(Notification.permission==='denied') return 'denied';
  var s=await current();
  return s&&Notification.permission==='granted'?'on':'off';
}
async function save(ctx,sub){
  var j=sub.toJSON(), k=j.keys||{};
  var r=await ctx.sb.from('fam_push_subs').upsert({endpoint:j.endpoint,user_id:ctx.uid,household:ctx.household,p256dh:k.p256dh,auth:k.auth,tz:tz(),updated_at:new Date().toISOString()},{onConflict:'endpoint'});
  if(r.error) throw r.error;
}
async function enable(ctx,vapid){
  if(!vapid) throw new Error('La clé de notification (VAPID_PUBLIC_KEY) manque dans config.js.');
  var perm=await Notification.requestPermission();
  if(perm!=='granted') throw new Error('Autorisation refusée.');
  var reg=await navigator.serviceWorker.ready;
  var sub=await reg.pushManager.getSubscription();
  if(sub){
    // une ancienne abonnement avec une autre clé serveur doit être refait
    var cur=sub.options&&sub.options.applicationServerKey;
    if(cur&&u8ToB64(cur)!==vapid){ await sub.unsubscribe(); sub=null; }
  }
  if(!sub) sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64ToU8(vapid)});
  await save(ctx,sub);
}
async function disable(ctx){
  var s=await current();
  if(s){ var ep=s.endpoint; try{ await s.unsubscribe(); }catch(e){} try{ await ctx.sb.from('fam_push_subs').delete().eq('endpoint',ep); }catch(e){} }
}
/* au démarrage : garde la ligne du serveur à jour (fuseau horaire, nouvelle adresse d'abonnement) */
async function sync(ctx){
  try{
    if(!supported()||Notification.permission!=='granted') return;
    var s=await current(); if(s) await save(ctx,s);
  }catch(e){}
}
async function test(ctx){
  var r=await ctx.sb.functions.invoke('fam-push',{body:{test:true}});
  if(r.error) throw r.error;
  return r.data;
}
window.FamPush={supported:supported,standalone:standalone,isIos:isIos,status:status,enable:enable,disable:disable,sync:sync,test:test};
})();
