// Envoie les notifications du planning familial.
//  - appelée toutes les 5 minutes par le planificateur (en-tête x-cron-secret) ;
//  - ou depuis l'appli, avec la session de la personne, pour le bouton « Envoyer un test ».
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';


// ===== Moteur du planning (identique à celui de la page) =====
/* Moteur du planning : dates, récurrences, absences, occurrences, résumé.
   Ce fichier est partagé : la page l'inclut telle quelle, et la fonction de
   notifications du serveur en reçoit une copie (avec "export" en plus).
   Aucune dépendance au navigateur. */
function createEngine(env){
  'use strict';
  var SLOTS=['matin','journee','soir'];
  var STEP={monthly:1,quarterly:3,semiannual:6,yearly:12,biennial:24};

  function S(){ return env.getState(); }
  function pad(n){return String(n).padStart(2,'0');}
  function ds(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
  function parse(s){var p=s.split('-').map(Number);return new Date(p[0],p[1]-1,p[2]);}
  function today(){return env.today?env.today():ds(new Date());}
  function addDays(s,n){var d=parse(s);d.setDate(d.getDate()+n);return ds(d);}
  function diff(a,b){return Math.round((parse(a)-parse(b))/864e5);}
  function daysIn(y,m){return new Date(y,m+1,0).getDate();}
  function addMonths(s,k){var d=parse(s),day=d.getDate();d.setDate(1);d.setMonth(d.getMonth()+k);d.setDate(Math.min(day,daysIn(d.getFullYear(),d.getMonth())));return ds(d);}
  function mondayOf(s){return addDays(s,-((parse(s).getDay()+6)%7));}

  function isPriv(id){return String(id).indexOf('pv_')===0;}
  function me(){ var m=env.getMe?env.getMe():''; return S().members[m]?m:''; }
  function members(){
    var st=S();
    return Object.keys(st.members).map(function(id){var m=st.members[id];return Object.assign({id:id},m);})
      .sort(function(a,b){return (a.order||0)-(b.order||0)||String(a.name).localeCompare(String(b.name));});
  }
  function tasksList(){var st=S();return Object.keys(st.tasks).map(function(id){return Object.assign({id:id},st.tasks[id]);});}
  function listsArr(){var st=S();return Object.keys(st.lists).map(function(id){return Object.assign({id:id},st.lists[id]);});}

  /* récurrences */
  function occurs(t,d){
    var r=t.recur||'days';
    if(r==='once') return t.date===d;
    if(t.from && d<t.from) return false;
    if(r==='days') return (t.days||[]).indexOf(parse(d).getDay())>=0;
    var a=t.date||t.from; if(!a||d<a) return false;
    if(r==='biweekly'){
      if((t.days||[]).indexOf(parse(d).getDay())<0) return false;
      return Math.floor(diff(mondayOf(d),mondayOf(a))/7)%2===0;
    }
    var step=STEP[r]; if(!step) return false;
    var pd=parse(d), pa=parse(a);
    var md=(pd.getFullYear()-pa.getFullYear())*12+pd.getMonth()-pa.getMonth();
    if(md<0||md%step!==0) return false;
    return pd.getDate()===Math.min(pa.getDate(),daysIn(pd.getFullYear(),pd.getMonth()));
  }

  /* vacances */
  function absentOn(mid,d){
    var st=S(), ks=Object.keys(st.trips);
    for(var i=0;i<ks.length;i++){
      var t=st.trips[ks[i]];
      if(t.start&&t.end&&t.start<=d&&d<=t.end&&(t.members||[]).indexOf(mid)>=0) return true;
    }
    return false;
  }
  function allAway(d){var ms=members();return ms.length>0&&ms.every(function(m){return absentOn(m.id,d);});}
  function tripsArr(){
    var st=S();
    return Object.keys(st.trips).map(function(id){return Object.assign({id:id},st.trips[id]);})
      .sort(function(a,b){return String(a.start).localeCompare(String(b.start));});
  }
  function bagOf(tid,mid){
    var st=S();
    return Object.keys(st.bag).map(function(id){return Object.assign({id:id},st.bag[id]);})
      .filter(function(x){return x.tripId===tid&&(mid==null||x.memberId===mid);}).sort(function(a,b){return (a.order||0)-(b.order||0);});
  }
  function essentialsOf(mid){
    var st=S();
    return Object.keys(st.essentials).map(function(id){return Object.assign({id:id},st.essentials[id]);})
      .filter(function(x){return x.memberId===mid;}).sort(function(a,b){return (a.order||0)-(b.order||0);});
  }
  function bagProgress(trip){
    var n=0,d=0; (trip.members||[]).forEach(function(mid){ bagOf(trip.id,mid).forEach(function(x){n++; if(x.done)d++;}); });
    return {n:n,d:d};
  }

  /* occurrences de tâches */
  function dayKey(t,d,part){return part?t.id+'~'+part.id+'_'+d:t.id+'_'+d;}
  function titleOf(o){return o.part?o.t.title+' · '+o.part.label:o.t.title;}
  function validMember(a){return a&&S().members[a]?a:'';}
  function effAssignee(t,d,part){
    var x=S().days[dayKey(t,d,part)];
    if(x&&typeof x.assignee==='string') return validMember(x.assignee);
    if(part) return validMember(part.assignee);
    var n=parse(d).getDay();
    if(t.byDay&&typeof t.byDay[n]==='string') return validMember(t.byDay[n]);
    return validMember(t.assignee);
  }
  function isDone(t,d,part){var x=S().days[dayKey(t,d,part)]; return !!(x&&x.done);}
  function stepsDoneOf(o){var x=S().days[dayKey(o.t,o.date,o.part)]; return (x&&x.stepsDone)||[];}
  function onCall(mid,d){return !!S().astreintes[mid+'_'+d];}
  function sortOcc(list){
    return list.sort(function(a,b){
      return SLOTS.indexOf(a.t.slot||'journee')-SLOTS.indexOf(b.t.slot||'journee')
        ||String(a.t.time||'99:99').localeCompare(String(b.t.time||'99:99'))
        ||String(a.t.title).localeCompare(String(b.t.title))
        ||String(a.part?a.part.label:'').localeCompare(String(b.part?b.part.label:''));
    });
  }
  function occRaw(d,priv){
    var list=[], m0=me();
    tasksList().forEach(function(t){
      if(isPriv(t.id)!==!!priv) return;
      if(!occurs(t,d)) return;
      var ps=(!priv&&t.parts&&t.parts.length)?t.parts:[null];
      ps.forEach(function(p){
        var a=priv?m0:effAssignee(t,d,p);
        var rec=(t.recur||'days')!=='once';
        var paused=rec&&(allAway(d)||(!!a&&absentOn(a,d)));
        list.push({t:t,part:p,date:d,assignee:a,done:isDone(t,d,p),paused:paused,priv:!!priv});
      });
    });
    return sortOcc(list);
  }
  function occ(d){return occRaw(d,false).filter(function(o){return !o.paused;});}
  function pausedOcc(d){return occRaw(d,false).filter(function(o){return o.paused;});}
  function privOcc(d){return occRaw(d,true).filter(function(o){return !o.paused;});}

  /* événements */
  function nextOcc(e){
    if(!e.yearly) return e.date;
    var d=parse(e.date), t=parse(today()), y=t.getFullYear(), c=new Date(y,d.getMonth(),d.getDate());
    if(ds(c)<today()) c=new Date(y+1,d.getMonth(),d.getDate());
    return ds(c);
  }
  function nextOccOn(e,d){
    if(e.yearly){var a=parse(e.date),b=parse(d);return a.getMonth()===b.getMonth()&&a.getDate()===b.getDate();}
    return e.date===d;
  }

  /* courses à confirmer (aujourd'hui ou demain) pour la personne m */
  function courseRemindersFor(m,t){
    return listsArr().filter(function(l){
      if(l.status!=='prep'||!l.date) return false;
      var du=diff(l.date,t); if(du<0||du>1) return false;
      if(isPriv(l.id)) return true;
      return validMember(l.manager)?l.manager===m:true;
    }).sort(function(a,b){return String(a.date).localeCompare(String(b.date));});
  }

  /* résumé de la journée pour la personne m (utilisé par la page et par les notifications) */
  function summaryLines(m,t,withCourses){
    var tm=addDays(t,1), lines=[];
    var mineT=occ(t).concat(privOcc(t)).filter(function(o){return o.assignee===m&&!o.done;});
    if(absentOn(m,t)) lines.push('Tu es en déplacement : tes tâches récurrentes sont en pause.');
    else if(mineT.length){
      var timed=mineT.filter(function(o){return o.t.time;})[0];
      lines.push(mineT.length+' tâche'+(mineT.length>1?'s':'')+' pour toi aujourd’hui'+(timed?', la première à '+timed.t.time+' ('+titleOf(timed)+')':'')+'.');
    } else lines.push('Rien pour toi aujourd’hui.');
    if(onCall(m,t)) lines.push('Tu es d’astreinte aujourd’hui.');
    var prep=occ(tm).concat(privOcc(tm)).filter(function(o){return o.assignee===m;}).slice(0,3);
    if(prep.length) lines.push('À préparer ce soir pour demain : '+prep.map(titleOf).join(', ')+'.');
    var ev=S().events;
    Object.keys(ev).forEach(function(id){
      var e=ev[id], du=diff(nextOcc(e),t);
      if(du>=0&&du<=3) lines.push(e.title+(du===0?' aujourd’hui':du===1?' demain':' dans '+du+' jours')+'.');
    });
    if(withCourses){
      var cr=courseRemindersFor(m,t);
      if(cr.length) lines.push('Courses : confirme « '+cr[0].title+' »'+(cr.length>1?' et '+(cr.length-1)+' autre'+(cr.length>2?'s':''):'')+'.');
    }
    return lines;
  }

  return {
    SLOTS:SLOTS, STEP:STEP,
    pad:pad, ds:ds, parse:parse, today:today, addDays:addDays, diff:diff, daysIn:daysIn, addMonths:addMonths, mondayOf:mondayOf,
    isPriv:isPriv, me:me, members:members, tasksList:tasksList, listsArr:listsArr,
    occurs:occurs, absentOn:absentOn, allAway:allAway, tripsArr:tripsArr, bagOf:bagOf, essentialsOf:essentialsOf, bagProgress:bagProgress,
    dayKey:dayKey, titleOf:titleOf, validMember:validMember, effAssignee:effAssignee, isDone:isDone, stepsDoneOf:stepsDoneOf, onCall:onCall,
    sortOcc:sortOcc, occRaw:occRaw, occ:occ, pausedOcc:pausedOcc, privOcc:privOcc, nextOcc:nextOcc, nextOccOn:nextOccOn,
    courseRemindersFor:courseRemindersFor, summaryLines:summaryLines
  };
}

// ===== Choix des notifications =====
// Choisit les notifications à envoyer à une personne, à un instant donné.
// Aucune entrée/sortie ici : la fonction (index.ts) lit la base et envoie.

const ZERO = '00000000-0000-0000-0000-000000000000';
const COLS = ['members','tasks','days','events','astreintes','steps','trips','bag','essentials','lists','items','favs'];
const PCOLS = ['tasks','days','lists','items'];

/** Date et heure locales d'un fuseau : { date:'2026-12-16', minutes:455 } */
function localNow(tz, at) {
  const d = at || new Date();
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  } catch (e) {
    parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  }
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: g('year') + '-' + g('month') + '-' + g('day'), minutes: Number(g('hour')) * 60 + Number(g('minute')) };
}

/** rows : lignes de fam_docs du foyer ({path,id,owner,data}) ; uid : la personne. */
function buildState(rows, uid) {
  const state = {};
  COLS.forEach((c) => { state[c] = {}; });
  let prefs = {};
  rows.forEach((r) => {
    if (r.owner === ZERO) {
      if (state[r.path]) state[r.path][r.id] = r.data;
    } else if (r.owner === uid && r.path === 'private') {
      if (r.id === 'prefs') { prefs = r.data || {}; return; }
      const i = r.id.indexOf('~');
      if (i < 1) return;
      const col = r.id.slice(0, i), pid = r.id.slice(i + 1);
      if (PCOLS.includes(col)) state[col][pid] = r.data;
    }
  });
  return { state, prefs };
}

function toMin(hm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || ''));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Renvoie [{ key, title, body, url, tag }] ; la clé sert à ne pas envoyer deux fois la même. */
function notificationsFor({ state, prefs }, now) {
  const m = prefs.memberId;
  if (!m || !state.members[m]) return [];
  const eng = createEngine({ getState: () => state, getMe: () => m, today: () => now.date });
  const out = [];
  const name = state.members[m].name || '';

  // Résumé du matin
  if (prefs.morning !== false) {
    const t0 = toMin(prefs.morningTime || '07:30');
    if (t0 !== null && now.minutes >= t0 && now.minutes < t0 + 120) {
      const lines = eng.summaryLines(m, now.date, prefs.shopping !== false);
      const onlyNothing = lines.length === 1 && lines[0].indexOf('Rien pour toi') === 0;
      if (!onlyNothing) out.push({ key: 'm:' + now.date, title: 'Bonjour ' + name, body: lines.join('\n'), url: './#aujourdhui', tag: 'matin' });
    }
  }

  // Tâches à heure précise
  if (prefs.timed !== false) {
    eng.occ(now.date).concat(eng.privOcc(now.date)).forEach((o) => {
      if (!o.t.time || o.assignee !== m || o.done) return;
      const t = toMin(o.t.time);
      if (t === null || now.minutes < t || now.minutes >= t + 45) return;
      out.push({ key: 't:' + (o.priv ? 'p' : 's') + o.t.id + (o.part ? o.part.id : '') + ':' + now.date, title: eng.titleOf(o), body: 'Prévu à ' + o.t.time + '.', url: './#aujourdhui', tag: 'tache-' + o.t.id });
    });
  }

  // Courses à confirmer, la veille en fin de journée
  if (prefs.shopping !== false && now.minutes >= 18 * 60 && now.minutes < 21 * 60) {
    eng.courseRemindersFor(m, now.date).forEach((l) => {
      if (eng.diff(l.date, now.date) !== 1) return;
      const noMgr = !eng.isPriv(l.id) && !eng.validMember(l.manager);
      out.push({ key: 'c:' + l.id + ':' + l.date, title: 'Courses demain : ' + l.title, body: noMgr ? 'Personne ne gère cette liste. Ouvre l’appli et appuie sur « Je gère », puis confirme la liste.' : 'Confirme la liste avant demain.', url: './#courses', tag: 'courses-' + l.id });
    });
  }
  return out;
}

// ===== Envoi =====
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Si la clé injectée par défaut ne marche plus (anciennes clés désactivées), crée une clé secrète
// dans Supabase > Settings > API Keys et donne-la à la fonction sous le nom FAM_SECRET_KEY.
const SERVICE_KEY = Deno.env.get('FAM_SECRET_KEY') ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:contact@example.com';

const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
if (VAPID_PUBLIC && VAPID_PRIVATE) webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function allRows(household: string) {
  const rows: any[] = [];
  for (let from = 0; ; from += 1000) {
    const r = await admin.from('fam_docs').select('path,id,owner,data').eq('household', household).range(from, from + 999);
    if (r.error) throw r.error;
    rows.push(...(r.data ?? []));
    if (!r.data || r.data.length < 1000) break;
  }
  return rows;
}

async function send(sub: any, payload: unknown) {
  try {
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload),
      { TTL: 3600, urgency: 'normal' },
    );
    return true;
  } catch (e: any) {
    if (e?.statusCode === 404 || e?.statusCode === 410) {
      await admin.from('fam_push_subs').delete().eq('endpoint', sub.endpoint);   // abonnement expiré
    } else {
      console.error('envoi refusé', e?.statusCode, String(e?.body ?? e?.message ?? e).slice(0, 200));
    }
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: 'Clés VAPID manquantes côté fonction.' }, 500);

  let onlyUser: string | null = null;
  const cron = req.headers.get('x-cron-secret');
  if (CRON_SECRET && cron === CRON_SECRET) {
    // appel du planificateur
  } else {
    const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!token) return json({ error: 'unauthorized' }, 401);
    const u = await admin.auth.getUser(token);
    if (u.error || !u.data.user) return json({ error: 'unauthorized' }, 401);
    const body = await req.json().catch(() => ({}));
    if (!body?.test) return json({ error: 'unauthorized' }, 401);
    onlyUser = u.data.user.id;
  }

  const q = admin.from('fam_push_subs').select('*');
  const subsRes = onlyUser ? await q.eq('user_id', onlyUser) : await q;
  if (subsRes.error) return json({ error: subsRes.error.message }, 500);
  const subs = subsRes.data ?? [];
  if (!subs.length) return json({ sent: 0, reason: 'no_subscription' });

  if (onlyUser) {
    let n = 0;
    for (const s of subs) if (await send(s, { title: 'Planning familial', body: 'Les notifications fonctionnent sur cet appareil.', url: './', tag: 'test' })) n++;
    return json({ sent: n });
  }

  const byHousehold = new Map<string, any[]>();
  subs.forEach((s) => byHousehold.set(s.household, [...(byHousehold.get(s.household) ?? []), s]));

  let sent = 0;
  for (const [household, hs] of byHousehold) {
    const rows = await allRows(household);
    const byUser = new Map<string, any[]>();
    hs.forEach((s) => byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]));
    for (const [uid, us] of byUser) {
      const now = localNow(us[0].tz || 'Europe/Paris');
      const todo = notificationsFor(buildState(rows, uid), now);
      for (const n of todo) {
        const ins = await admin.from('fam_push_log').insert({ user_id: uid, key: n.key });
        if (ins.error) continue;                       // déjà envoyée (clé déjà enregistrée)
        let ok = false;
        for (const s of us) if (await send(s, { title: n.title, body: n.body, url: n.url, tag: n.tag })) ok = true;
        if (ok) sent++; else await admin.from('fam_push_log').delete().eq('user_id', uid).eq('key', n.key);   // pas partie : on retentera
      }
    }
  }
  await admin.from('fam_push_log').delete().lt('sent_at', new Date(Date.now() - 14 * 864e5).toISOString());
  return json({ sent });
});
