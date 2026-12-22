(function(){
'use strict';

/* ---------- constantes ---------- */
var COLS=['members','tasks','days','events','astreintes','steps','trips','bag','essentials','lists','items','favs'];
var PCOLS=['tasks','days','lists','items'];
var shared={}, mine={}, state={};
COLS.forEach(function(c){shared[c]={};state[c]={};});
PCOLS.forEach(function(c){mine[c]={};});
var db=null, dl=null, mode='loading', slow=false, fresh={}, myUid=null;
var PALETTE=['#1D6C88','#B5446E','#6B5BB5','#2F8F5B','#B8741A','#3D5A80','#8A4F2B','#5B6B2E'];
var DAYS=['dim.','lun.','mar.','mer.','jeu.','ven.','sam.'];
var DAYS_ORDER=[1,2,3,4,5,6,0];
var SLOTS=['matin','journee','soir'];
var SLOT_LABEL={matin:'Matin',journee:'Journée',soir:'Soir'};
var filter='all', weekOffset=0, lastDay='', openTrip=null, courseOpen=null, lastOrg='organiser';
try{ filter=localStorage.getItem('pf-filter')||'all'; }catch(e){}

/* ---------- moteur partagé (engine.js) ---------- */
var E=createEngine({getState:function(){return state;},getMe:function(){return prefs.memberId;}});
var pad=E.pad;
var ds=E.ds;
var parse=E.parse;
var today=E.today;
var addDays=E.addDays;
var diff=E.diff;
var daysIn=E.daysIn;
var addMonths=E.addMonths;
var mondayOf=E.mondayOf;
var isPriv=E.isPriv;
var members=E.members;
var tasksList=E.tasksList;
var occurs=E.occurs;
var absentOn=E.absentOn;
var allAway=E.allAway;
var tripsArr=E.tripsArr;
var bagOf=E.bagOf;
var essentialsOf=E.essentialsOf;
var bagProgress=E.bagProgress;
var dayKey=E.dayKey;
var titleOf=E.titleOf;
var validMember=E.validMember;
var effAssignee=E.effAssignee;
var isDone=E.isDone;
var stepsDoneOf=E.stepsDoneOf;
var onCall=E.onCall;
var sortOcc=E.sortOcc;
var occRaw=E.occRaw;
var occ=E.occ;
var pausedOcc=E.pausedOcc;
var privOcc=E.privOcc;
var nextOcc=E.nextOcc;
var nextOccOn=E.nextOccOn;
var isSkipped=E.isSkipped;

/* ---------- préférences (propres à chaque personne) ---------- */
function defaultPrefs(){return {memberId:'',morning:true,morningTime:'07:30',timed:true,shopping:true};}
var prefs=defaultPrefs();
try{ var sp=JSON.parse(localStorage.getItem('pf-prefs')||'null'); if(sp&&typeof sp==='object') prefs=Object.assign(defaultPrefs(),sp); }catch(e){}

/* ---------- dates ---------- */
var fLong=new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long'});
var fShort=new Intl.DateTimeFormat('fr-FR',{day:'numeric',month:'short'});
var fMonth=new Intl.DateTimeFormat('fr-FR',{month:'short'});
function cap(s){return s.charAt(0).toUpperCase()+s.slice(1);}
function dayLabel(s){
  var n=diff(s,today());
  if(n===0)return 'Aujourd’hui'; if(n===1)return 'Demain'; if(n===-1)return 'Hier';
  return cap(DAYS[parse(s).getDay()])+' '+parse(s).getDate();
}
function whenText(s){
  if(!s) return 'Sans date';
  var n=diff(s,today()), d=parse(s), base=cap(DAYS[d.getDay()])+' '+fShort.format(d);
  if(n===0) return 'Aujourd’hui · '+fShort.format(d);
  if(n===1) return 'Demain · '+fShort.format(d);
  return base;
}

/* ---------- aide DOM ---------- */
function el(tag,props){
  var n=document.createElement(tag);
  if(props){ Object.keys(props).forEach(function(k){
    var v=props[k]; if(v==null||v===false) return;
    if(k==='class') n.className=v;
    else if(k==='text') n.textContent=v;
    else if(k==='value') n.value=v;
    else if(k.slice(0,2)==='on') n.addEventListener(k.slice(2),v);
    else n.setAttribute(k, v===true?'':v);
  });}
  for(var i=2;i<arguments.length;i++){
    var kids=[].concat(arguments[i]);
    for(var j=0;j<kids.length;j++){ var k=kids[j]; if(k==null||k===false) continue; n.append(k.nodeType?k:document.createTextNode(String(k))); }
  }
  return n;
}
function colorOf(m){ return m && /^#[0-9a-fA-F]{6}$/.test(m.color||'') ? m.color : '#586775'; }
function avatar(m,big){
  var a=el('span',{class:'av'+(big?' lg':''),'aria-hidden':'true',text:m&&m.name?m.name.trim().charAt(0).toUpperCase():'?'});
  a.style.background=colorOf(m); return a;
}
function toast(msg,undo){
  var old=document.getElementById('toast'); if(old) old.remove();
  var t=el('div',{class:'toast',id:'toast',role:'status'},el('span',{text:msg})); document.body.append(t);
  if(undo) t.append(el('button',{class:'tu',type:'button',text:'Défaire',onclick:function(){ t.remove(); undo(); }}));
  setTimeout(function(){t.remove();},undo?7000:3500);
}

/* ---------- accès aux données ---------- */
function rebuild(col){ state[col]=Object.assign({},shared[col],mine[col]||{}); }
function uid(p){return p+Date.now().toString(36)+Math.random().toString(36).slice(2,5);}
var chain={};
function queue(key,fn){ chain[key]=(chain[key]||Promise.resolve()).then(fn,fn); return chain[key]; }
function failed(e){
  toast(e&&e.code==='invalid_argument'?'Ton compte n’a pas le droit de modifier ce planning.':'Enregistrement impossible pour le moment. Réessaie dans un instant.');
}
function ref(col,id){
  if(isPriv(id)) return db.collection('data/users/'+myUid).doc(col+'~'+id);
  return db.collection(col).doc(id);
}
function srcMap(col,id){ return isPriv(id)?mine[col]:shared[col]; }
function put(col,id,data){
  if(isPriv(id)&&!(db&&myUid)){ toast('Les éléments privés demandent d’ouvrir la page avec ton compte.'); return Promise.resolve(); }
  srcMap(col,id)[id]=data; rebuild(col); render();
  if(!db) return Promise.resolve();
  return queue(col+'/'+id,function(){return ref(col,id).set(data);}).catch(failed);
}
function remove(col,id){
  var m=srcMap(col,id); if(m) delete m[id]; rebuild(col); render();
  if(!db) return Promise.resolve();
  if(isPriv(id)&&!myUid) return Promise.resolve();
  return queue(col+'/'+id,function(){return ref(col,id).delete();}).catch(failed);
}
function canPrivate(){return !!(db&&myUid);}
function me(){ return state.members[prefs.memberId]?prefs.memberId:''; }
function savePrefs(patch){
  prefs=Object.assign({},prefs,patch);
  try{ localStorage.setItem('pf-prefs',JSON.stringify(prefs)); }catch(e){}
  render();
  if(db&&myUid) queue('prefs',function(){return db.collection('data/users/'+myUid).doc('prefs').set(prefs);}).catch(failed);
}


/* ---------- récurrences ---------- */
var RECURS=[['days','Chaque semaine'],['biweekly','Une semaine sur 2'],['monthly','Chaque mois'],['quarterly','Chaque trimestre'],['semiannual','2 fois par an'],['yearly','Chaque année'],['biennial','Tous les 2 ans'],['once','Une seule fois']];
var STEP={monthly:1,quarterly:3,semiannual:6,yearly:12,biennial:24};
function isWeekly(r){return r==='days'||r==='biweekly';}
function daysText(t){
  var d=(t.days||[]).slice().sort(function(a,b){return a-b;}), k=d.join(',');
  if(d.length===7) return 'Tous les jours';
  if(k==='1,2,3,4,5') return 'En semaine';
  if(k==='0,6') return 'Le week-end';
  return DAYS_ORDER.filter(function(x){return d.indexOf(x)>=0;}).map(function(x){return DAYS[x];}).join(' · ');
}
function recurText(t){
  var r=t.recur||'days';
  if(r==='once') return 'Le '+fShort.format(parse(t.date));
  if(r==='days') return daysText(t);
  if(r==='biweekly') return '1 semaine sur 2 · '+daysText(t);
  var a=t.date?parse(t.date):new Date();
  var jour=a.getDate()===1?'le 1er':'le '+a.getDate();
  if(r==='monthly') return 'Chaque mois, '+jour;
  if(r==='quarterly') return 'Chaque trimestre, '+jour;
  if(r==='semiannual') return '2 fois par an, '+jour;
  if(r==='yearly') return 'Chaque année, le '+fShort.format(a);
  if(r==='biennial') return 'Tous les 2 ans, le '+fShort.format(a);
  return '';
}

/* ---------- vacances : qui est absent quand ---------- */

/* ---------- occurrences de tâches ---------- */

function toggleDone(o){
  var t=o.t, d=o.date, part=o.part, id=dayKey(t,d,part), cur=state.days[id], done=!(cur&&cur.done), keep=cur&&typeof cur.assignee==='string';
  var steps=t.steps||[], sd=done?steps.map(function(s){return s.id;}):[];
  if(!done&&!keep){ remove('days',id); return; }
  var x={taskId:t.id,date:d,done:done}; if(part) x.partId=part.id; if(keep) x.assignee=cur.assignee; if(steps.length) x.stepsDone=sd;
  put('days',id,x);
}
function toggleTaskStep(o,sid){
  var id=dayKey(o.t,o.date,o.part), cur=state.days[id]||{}, sd=(cur.stepsDone||[]).slice(), i=sd.indexOf(sid);
  if(i>=0) sd.splice(i,1); else sd.push(sid);
  var done=sd.length>=(o.t.steps||[]).length, keep=typeof cur.assignee==='string';
  if(!sd.length&&!keep){ remove('days',id); return; }
  var x={taskId:o.t.id,date:o.date,done:done,stepsDone:sd}; if(o.part) x.partId=o.part.id; if(keep) x.assignee=cur.assignee;
  put('days',id,x);
}
function assignOcc(o,mid){
  var id=dayKey(o.t,o.date,o.part), cur=state.days[id];
  var x={taskId:o.t.id,date:o.date,done:!!(cur&&cur.done),assignee:mid}; if(o.part) x.partId=o.part.id; if(cur&&cur.stepsDone) x.stepsDone=cur.stepsDone;
  put('days',id,x);
}
function claim(o){
  var m=me();
  if(!m){ openWho(function(){claim(o);}); return; }
  assignOcc(o,m); toast('Noté : tu t’en occupes.');
}
/* annuler une fois / reporter */
function skipOcc(o){
  var id=dayKey(o.t,o.date,o.part), prev=state.days[id];
  var x={taskId:o.t.id,date:o.date,skipped:true}; if(o.part) x.partId=o.part.id;
  put('days',id,x);
  toast('Tâche annulée pour ce jour.',function(){ if(prev) put('days',id,prev); else remove('days',id); });
}
function postponeOcc(o,target){
  var t=o.t, key=dayKey(t,o.date,o.part), cur=state.days[key];
  if(!target||target<=o.date&&target<=today()){ toast('Choisis une date à venir.'); return; }
  if((t.recur||'days')==='once'&&!o.part){
    var before=Object.assign({},state.tasks[t.id]);
    put('tasks',t.id,Object.assign({},before,{date:target}));
    var nk=dayKey(t,target,null);
    if(cur){ put('days',nk,Object.assign({},cur,{date:target})); remove('days',key); }
    toast('Reportée au '+fShort.format(parse(target))+'.',function(){
      put('tasks',t.id,before); if(cur){ put('days',key,cur); remove('days',nk); }
    });
    return;
  }
  var data={title:titleOf(o),recur:'once',days:[],date:target,slot:t.slot||'journee',assignee:o.priv?'':(o.assignee||''),from:today()};
  if(t.time) data.time=t.time;
  if(t.steps&&t.steps.length) data.steps=t.steps.map(function(s){return {id:s.id,label:s.label};});
  var nid=uid(o.priv?'pv_t':'t'), x={taskId:t.id,date:o.date,skipped:true}; if(o.part) x.partId=o.part.id;
  put('tasks',nid,data); put('days',key,x);
  toast('Reportée au '+fShort.format(parse(target))+'.',function(){
    remove('tasks',nid); if(cur) put('days',key,cur); else remove('days',key);
  });
}
function toggleCall(mid,d){
  var id=mid+'_'+d; if(state.astreintes[id]) remove('astreintes',id); else put('astreintes',id,{memberId:mid,date:d});
}

/* ---------- événements et leurs étapes ---------- */
function stepsOf(eid){
  return Object.keys(state.steps).map(function(id){return Object.assign({id:id},state.steps[id]);})
    .filter(function(x){return x.eventId===eid;}).sort(function(a,b){return (a.order||0)-(b.order||0);});
}
function stepsInfo(eid){
  var st=stepsOf(eid); if(!st.length) return '';
  var left=st.filter(function(x){return !x.done;}).length;
  return left?' · '+left+' étape'+(left>1?'s':'')+' à faire':' · étapes terminées';
}
function toggleStep(sid){ var cur=state.steps[sid]; put('steps',sid,Object.assign({},cur,{done:!(cur&&cur.done)})); }
function claimStep(sid){
  var m=me();
  if(!m){ openWho(function(){claimStep(sid);}); return; }
  put('steps',sid,Object.assign({},state.steps[sid],{assignee:m})); toast('Noté : tu t’en occupes.');
}

/* ---------- export calendrier (alarmes sur le téléphone) ---------- */
function icsEsc(s){return String(s).replace(/\\/g,'\\\\').replace(/\r?\n/g,'\\n').replace(/,/g,'\\,').replace(/;/g,'\\;');}
function icsFold(line){var out=[],s=line;while(s.length>60){out.push(s.slice(0,60));s=' '+s.slice(60);}out.push(s);return out.join('\r\n');}
function icsStamp(){return new Date().toISOString().replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');}
function icsDT(d,hm){return d.replace(/-/g,'')+'T'+hm.replace(':','')+'00';}
function addMin(hm,n){var p=hm.split(':').map(Number),t=p[0]*60+p[1]+n;return pad(Math.floor(t/60)%24)+':'+pad(t%60);}
function buildIcs(){
  var L=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Planning familial//FR','CALSCALE:GREGORIAN'], st=icsStamp(), n=0, m0=me();
  function ev(key,date,hm,title,desc,rrule){
    var end=addMin(hm,15); if(end<hm) end='23:59';
    L.push('BEGIN:VEVENT','UID:pf-'+key.replace(/[^A-Za-z0-9_-]/g,'')+'@planning-familial','DTSTAMP:'+st,
      'DTSTART:'+icsDT(date,hm),'DTEND:'+icsDT(date,end),'SUMMARY:'+icsEsc(title));
    if(desc) L.push('DESCRIPTION:'+icsEsc(desc));
    if(rrule) L.push('RRULE:'+rrule);
    L.push('BEGIN:VALARM','ACTION:DISPLAY','DESCRIPTION:'+icsEsc(title),'TRIGGER:PT0M','END:VALARM','END:VEVENT'); n++;
  }
  if(prefs.morning) ev('matin',today(),prefs.morningTime||'07:30','Planning familial : ta journée','Ouvre le planning pour voir tes tâches du jour.','FREQ=DAILY');
  if(prefs.timed&&m0){
    for(var i=0;i<14;i++){
      var d=addDays(today(),i);
      occ(d).concat(privOcc(d)).forEach(function(o){
        if(o.t.time&&o.assignee===m0&&!o.done) ev((o.priv?'p':'s')+o.t.id+(o.part?o.part.id:'')+d,d,o.t.time,titleOf(o),'Planning familial',null);
      });
    }
  }
  L.push('END:VCALENDAR');
  return {text:L.map(icsFold).join('\r\n')+'\r\n',count:n};
}


/* ---------- composants ---------- */
var drafts={};
function draftInput(id,placeholder,label){
  var i=el('input',{type:'text',id:id,autocomplete:'off',placeholder:placeholder,'aria-label':label,value:drafts[id]||''});
  i.addEventListener('input',function(){drafts[id]=i.value;});
  return i;
}
function addRowForm(id,placeholder,label,btnText,onadd){
  var inp=draftInput(id,placeholder,label);
  var f=el('form',{class:'addrow'},inp,el('button',{class:'btn small primary',type:'submit',text:btnText}));
  f.addEventListener('submit',function(e){
    e.preventDefault(); var v=inp.value.trim(); if(!v) return;
    drafts[id]=''; inp.value=''; onadd(v);
  });
  return f;
}
function chip(aid,onclick){
  var m=state.members[aid];
  if(!m) return el('button',{class:'chip empty',type:'button',onclick:onclick,'aria-label':'Attribuer à quelqu’un'},el('span',{class:'n',text:'À définir'}));
  return el('button',{class:'chip',type:'button',onclick:onclick,'aria-label':'Responsable : '+m.name+'. Modifier'},avatar(m),el('span',{class:'n',text:m.name}));
}
function sectH(title,sub){return el('div',{class:'sect-h'},el('h2',{text:title}),sub?el('span',{class:'sub',text:sub}):null);}
function emptyMembers(){
  return el('div',{class:'empty'},el('b',{text:'Commence par la famille'}),
    el('span',{text:'Ajoute les personnes qui partagent les tâches : parents, enfants. Tu pourras ensuite leur attribuer ce qu’il y a à faire.'}),
    el('button',{class:'btn primary',type:'button',onclick:function(){openMemberForm();}},'Ajouter une personne'));
}
function taskRow(o,opts){
  opts=opts||{};
  var t=o.t, call=!o.done&&o.assignee&&onCall(o.assignee,o.date), steps=t.steps||[], sd=stepsDoneOf(o);
  var main=el('div',{class:'main'},
    el('div',{class:'ttl',text:t.title}),
    o.part?el('div',{class:'part',text:o.part.label}):null,
    el('div',{class:'meta'},
      opts.dateLabel?el('span',{class:'tag bad',text:opts.dateLabel}):null,
      t.time?el('span',{class:'tag time',text:t.time}):null,
      el('span',{text:SLOT_LABEL[t.slot||'journee']}),
      steps.length?el('span',{text:sd.length+'/'+steps.length+' étapes'}):null,
      call?el('span',{class:'tag warn',text:'Astreinte'}):null,
      o.priv?el('span',{class:'tag lock',text:'Privé'}):null));
  if(opts.actions&&!o.done) main.append(el('div',{class:'rowact'},el('button',{class:'link',type:'button',onclick:function(){openOccActions(o);},text:'Reporter ou annuler'})));
  if(steps.length){
    var sl=el('div',{class:'tsteps'});
    steps.forEach(function(s){
      var on=sd.indexOf(s.id)>=0;
      sl.append(el('div',{class:'tstep'+(on?' is-done':'')},
        el('button',{class:'chk',type:'button','aria-pressed':on?'true':'false','aria-label':(on?'Remettre à faire : ':'Marquer comme fait : ')+s.label,onclick:function(){toggleTaskStep(o,s.id);}},el('i')),
        el('span',{class:'ttl',text:s.label})));
    });
    main.append(sl);
  }
  var right;
  if(o.priv) right=el('span');
  else if(!o.assignee&&!o.done) right=el('div',{class:'claim'},
    el('button',{class:'btn claimbtn',type:'button',onclick:function(){claim(o);},text:'Je prends'}),
    el('button',{class:'link',type:'button',onclick:function(){openReassign(t,o.date,o.part);},text:'Attribuer à…'}));
  else right=chip(o.assignee,function(){openReassign(t,o.date,o.part);});
  return el('div',{class:'row'+(o.done?' is-done':'')},
    el('button',{class:'chk',type:'button','aria-pressed':o.done?'true':'false','aria-label':(o.done?'Remettre à faire : ':'Marquer comme fait : ')+titleOf(o),onclick:function(){toggleDone(o);}},el('i')),
    main,right);
}

/* ---------- Aujourd'hui ---------- */
function whoCard(){
  if(me()) return null;
  return el('section',{class:'sum'},el('h2',{text:'Qui es-tu ?'}),
    el('p',{class:'sub2',text:'Choisis ton prénom pour utiliser « Je prends » et recevoir ton résumé du matin.'}),
    el('div',{class:'chips'},members().map(function(m){
      return el('button',{class:'chip',type:'button',onclick:function(){savePrefs({memberId:m.id});}},avatar(m),el('span',{class:'n',text:m.name}));
    })));
}
function morningCard(){
  var m=me(); if(!prefs.morning||!m||new Date().getHours()>=12) return null;
  try{ if(localStorage.getItem('pf-hide-morning')===today()) return null; }catch(e){}
  var t=today(), mm=state.members[m], lines=E.summaryLines(m,t,!!prefs.shopping);
  return el('section',{class:'sum'},el('h2',{text:'Qui es-tu ?'}),
    el('p',{class:'sub2',text:'Choisis ton prénom pour utiliser « Je prends » et recevoir ton résumé du matin.'}),
    el('div',{class:'chips'},members().map(function(m){
      return el('button',{class:'chip',type:'button',onclick:function(){savePrefs({memberId:m.id});}},avatar(m),el('span',{class:'n',text:m.name}));
    })));
}
function morningCard(){
  var m=me(); if(!prefs.morning||!m||new Date().getHours()>=12) return null;
  try{ if(localStorage.getItem('pf-hide-morning')===today()) return null; }catch(e){}
  var t=today(), tm=addDays(t,1), mm=state.members[m], lines=[];
  var mineT=occ(t).concat(privOcc(t)).filter(function(o){return o.assignee===m&&!o.done;});
  if(absentOn(m,t)) lines.push('Tu es en déplacement : tes tâches récurrentes sont en pause.');
  else if(mineT.length){
    var timed=mineT.filter(function(o){return o.t.time;})[0];
    lines.push(mineT.length+' tâche'+(mineT.length>1?'s':'')+' pour toi aujourd’hui'+(timed?', la première à '+timed.t.time+' ('+titleOf(timed)+')':'')+'.');
  } else lines.push('Rien pour toi aujourd’hui.');
  if(onCall(m,t)) lines.push('Tu es d’astreinte aujourd’hui.');
  var prep=occ(tm).concat(privOcc(tm)).filter(function(o){return o.assignee===m;}).slice(0,3);
  if(prep.length) lines.push('À préparer ce soir pour demain : '+prep.map(titleOf).join(', ')+'.');
  Object.keys(state.events).forEach(function(id){
    var e=state.events[id], du=diff(nextOcc(e),t);
    if(du>=0&&du<=3) lines.push(e.title+(du===0?' aujourd’hui':du===1?' demain':' dans '+du+' jours')+'.');
  });
  var cr=courseReminders();
  if(cr.length) lines.push('Courses : confirme « '+cr[0].title+' »'+(cr.length>1?' et '+(cr.length-1)+' autre'+(cr.length>2?'s':''):'')+'.');
  return el('section',{class:'sum'},
    el('h2',null,el('span',{text:'Bonjour '+(mm?mm.name:'')}),
      el('button',{class:'x',type:'button',text:'Masquer',onclick:function(){ try{localStorage.setItem('pf-hide-morning',today());}catch(e){} render(); }})),
    el('ul',null,lines.map(function(l){return el('li',{text:l});})));
}
function tripCard(){
  var t=today(), arr=tripsArr().filter(function(x){return x.end>=t&&diff(x.start,t)<=7;});
  if(!arr.length) return null;
  return el('section',null,sectH('Départs','Tâches en pause pendant l’absence'),el('div',{class:'card'},arr.map(function(x){
    var pr=bagProgress(x), names=(x.members||[]).map(function(id){return state.members[id]?state.members[id].name:'';}).filter(Boolean).join(', ');
    var now=x.start<=t;
    return el('div',{class:'row',style:'grid-template-columns:minmax(0,1fr) auto'},
      el('div',{class:'main'},el('div',{class:'ttl',text:(x.title||'Départ')+' · '+names}),
        el('div',{class:'meta',text:(now?'En cours, retour le ':'Du ')+(now?fShort.format(parse(x.end)):fShort.format(parse(x.start))+' au '+fShort.format(parse(x.end)))+' · valise '+pr.d+'/'+pr.n})),
      el('button',{class:'btn small',type:'button',onclick:function(){openTrip=x.id;location.hash='organiser-valise';},text:'Valise'}));
  })));
}
function viewToday(){
  var out=[], t=today(), tm=addDays(t,1), ms=members();
  if(!ms.length) return [emptyMembers()];
  var c;
  if((c=whoCard())) out.push(c);
  if((c=morningCard())) out.push(c);
  if((c=coursesCard())) out.push(c);
  if((c=tripCard())) out.push(c);
  var fl=filter!=='all'&&!state.members[filter]?'all':filter;
  var pass=function(o){return fl==='all'||o.assignee===fl;};
  var list=occ(t).filter(pass), done=list.filter(function(o){return o.done;}).length;
  var pct=list.length?Math.round(done/list.length*100):0;

  out.push(el('div',{class:'filter',role:'group','aria-label':'Filtrer par personne'},
    [{id:'all',name:'Tout le monde'}].concat(ms).map(function(m){
      return el('button',{type:'button','aria-pressed':fl===m.id?'true':'false',text:m.name,onclick:function(){
        filter=m.id; try{localStorage.setItem('pf-filter',filter);}catch(e){} render();}});
    })));
  out.push(el('div',{class:'progress'},
    el('div',{class:'t'},el('span',null,el('b',{text:done+' sur '+list.length}),' faites aujourd’hui'),el('span',{text:pct+' %'})),
    el('div',{class:'bar'},el('span',{style:'width:'+pct+'%'}))));

  var late=[];
  for(var k=1;k<=3;k++){ occ(addDays(t,-k)).filter(pass).forEach(function(o){ if(!o.done) late.push(o); }); }
  if(late.length){
    out.push(el('section',null,sectH('En retard','3 derniers jours'),
      el('div',{class:'card'},late.map(function(o){return taskRow(o,{dateLabel:dayLabel(o.date),actions:true});}))));
  }

  var sec=el('section',null,sectH('Aujourd’hui'));
  if(!list.length){
    sec.append(el('div',{class:'empty'},el('b',{text:'Rien de prévu'}),el('span',{text:'Aucune tâche pour '+(fl==='all'?'aujourd’hui':'cette personne aujourd’hui')+'.'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openTaskForm();}},'Ajouter une tâche')));
  } else {
    var card=el('div',{class:'card'});
    SLOTS.forEach(function(s){
      var g=list.filter(function(o){return (o.t.slot||'journee')===s;});
      if(g.length){ card.append(el('div',{class:'group'},el('h3',{text:SLOT_LABEL[s]}),g.map(function(o){return taskRow(o,{actions:true});}))); }
    });
    sec.append(card);
    sec.append(el('div',{class:'actions',style:'margin-top:10px'},el('button',{class:'btn small',type:'button',onclick:function(){openTaskForm();}},'Ajouter une tâche')));
  }
  out.push(sec);

  var pz=pausedOcc(t).filter(pass);
  if(pz.length){
    out.push(el('details',{class:'pausebox'},el('summary',{text:'En pause aujourd’hui ('+pz.length+')'}),el('div',{class:'card'},pz.map(function(o){
      var m=state.members[o.assignee];
      return el('div',{class:'row',style:'grid-template-columns:minmax(0,1fr) auto'},
        el('div',{class:'main'},el('div',{class:'ttl muted',text:titleOf(o)})),
        el('span',{class:'tag warn',text:m&&!allAway(t)?m.name+' absent':'Famille absente'}));
    }))));
  }

  var pl=privOcc(t), plLate=[];
  for(var kp=1;kp<=3;kp++){ privOcc(addDays(t,-kp)).forEach(function(o){ if(!o.done) plLate.push(o); }); }
  if((pl.length||plLate.length)&&me()){
    out.push(el('section',null,sectH('Mes tâches privées','Visibles par toi seul, hors répartition'),
      el('div',{class:'card'},plLate.map(function(o){return taskRow(o,{dateLabel:dayLabel(o.date),actions:true});}).concat(pl.map(function(o){return taskRow(o,{actions:true});})))));
  }

  var soon=[];
  Object.keys(state.events).forEach(function(id){
    var e=state.events[id], n=nextOcc(e), du=diff(n,t);
    if(du>=0&&du<=(typeof e.remind==='number'?e.remind:7)) soon.push({id:id,e:e,du:du,n:n});
  });
  soon.sort(function(a,b){return a.du-b.du;});
  if(soon.length){
    out.push(el('section',null,sectH('À venir'),el('div',{class:'card'},soon.map(function(s){
      return el('div',{class:'row',style:'grid-template-columns:minmax(0,1fr) auto'},
        el('div',{class:'main'},el('div',{class:'ttl',text:s.e.title}),el('div',{class:'meta',text:cap(fLong.format(parse(s.n)))+stepsInfo(s.id)})),
        el('span',{class:'tag warn',text:s.du===0?'Aujourd’hui':s.du===1?'Demain':'Dans '+s.du+' j'}));
    }))));
  }

  var tmList=occ(tm).filter(pass);
  if(tmList.length){
    out.push(el('section',null,sectH('À préparer pour demain','Pense-y ce soir'),el('div',{class:'card'},tmList.map(function(o){
      return el('div',{class:'row',style:'grid-template-columns:minmax(0,1fr) auto'},
        el('div',{class:'main'},el('div',{class:'ttl',text:titleOf(o)}),el('div',{class:'meta',text:(o.t.time?o.t.time+' · ':'')+SLOT_LABEL[o.t.slot||'journee']})),
        chip(o.assignee,function(){openReassign(o.t,tm,o.part);}));
    }))));
  }

  var adults=ms.filter(function(m){return m.role!=='enfant';});
  if(adults.length){
    out.push(el('section',null,sectH('Astreintes','Les tâches du jour sont signalées'),el('div',{class:'card'},adults.map(function(m){
      return el('div',{class:'call'},
        el('div',{class:'who'},avatar(m),el('span',{text:m.name})),
        el('div',{class:'toggles'},[t,tm].map(function(d,i){
          return el('button',{type:'button','aria-pressed':onCall(m.id,d)?'true':'false',text:i===0?'Aujourd’hui':'Demain',onclick:function(){toggleCall(m.id,d);}});
        })));
    }))));
  }
  return out;
}

/* ---------- Semaine ---------- */
function viewWeek(){
  var ms=members(); if(!ms.length) return [emptyMembers()];
  var t=today(), dow=(parse(t).getDay()+6)%7, start=addDays(t,-dow+7*weekOffset), out=[];
  out.push(el('div',{class:'weeknav'},
    el('button',{class:'btn small',type:'button',onclick:function(){weekOffset--;render();},'aria-label':'Semaine précédente',text:'‹ Précédente'}),
    el('strong',{text:weekOffset===0?'Cette semaine':'Du '+fShort.format(parse(start))}),
    el('button',{class:'btn small',type:'button',onclick:function(){weekOffset++;render();},'aria-label':'Semaine suivante',text:'Suivante ›'})));
  var card=el('div',{class:'card'});
  for(var i=0;i<7;i++){
    var d=addDays(start,i), list=occ(d), n=list.filter(function(o){return o.done;}).length;
    var evs=Object.keys(state.events).map(function(id){return state.events[id];}).filter(function(e){return nextOccOn(e,d);});
    var away=ms.filter(function(m){return absentOn(m.id,d);});
    var day=el('div',{class:'day'+(d===t?' today':'')},
      el('h3',null,el('span',{text:cap(DAYS[parse(d).getDay()])+' '+parse(d).getDate()}),el('small',{text:list.length?n+'/'+list.length+' faites':'Rien'})));
    if(away.length) day.append(el('div',{class:'mini'},el('span'),el('span',{class:'l'},el('span',{class:'tag warn',text:allAway(d)?'Famille absente':'Absent'}),el('span',{class:'muted',text:allAway(d)?'':away.map(function(m){return m.name;}).join(', ')}))));
    evs.forEach(function(e){day.append(el('div',{class:'mini'},el('span'),el('span',{class:'l'},el('span',{class:'ev',text:'Événement'}),el('span',{class:'ttl',text:e.title}))));});
    list.concat(privOcc(d)).forEach(function(o){
      var m=state.members[o.assignee];
      day.append(el('div',{class:'mini'},
        el('button',{class:'chk',type:'button','aria-pressed':o.done?'true':'false','aria-label':(o.done?'Remettre à faire : ':'Marquer comme fait : ')+titleOf(o),onclick:function(){toggleDone(o);}},el('i')),
        el('span',{class:'l'+(o.done?' is-done':'')},
          m?avatar(m):el('span',{class:'av',style:'background:transparent;border:1px dashed var(--warn);color:var(--warn)',text:'?','aria-hidden':'true'}),
          o.t.time?el('span',{class:'tag time',text:o.t.time}):null,
          el('span',{class:'ttl',text:titleOf(o)}),
          o.priv?el('span',{class:'tag lock',text:'Privé'}):null)));
    });
    card.append(day);
  }
  out.push(card);
  return out;
}

/* ---------- Bilan ---------- */
function viewBilan(){
  var ms=members(); if(!ms.length) return [emptyMembers()];
  var t=today(), per={}, planned=0, done=0, late=[], i, d;
  for(i=6;i>=0;i--){
    d=addDays(t,-i);
    occ(d).forEach(function(o){
      var k=o.assignee; per[k]=per[k]||{p:0,d:0}; per[k].p++; planned++;
      if(o.done){per[k].d++;done++;} else if(o.date<t){late.push(o);}
    });
  }
  var out=[], pct=planned?Math.round(done/planned*100):0;
  out.push(el('section',null,sectH('7 derniers jours','Hors tâches privées et pauses'),el('div',{class:'card pad'},
    el('div',{class:'stat'},el('b',{text:pct+' %'}),el('span',{text:done+' tâches faites sur '+planned+' prévues'})),
    el('div',{class:'bar',style:'margin-top:12px'},el('span',{style:'width:'+pct+'%'})))));

  var rows=ms.map(function(m){return {m:m,v:per[m.id]||{p:0,d:0}};});
  if(per['']) rows.push({m:null,v:per['']});
  out.push(el('section',null,sectH('Faites, par personne'),el('div',{class:'card'},rows.map(function(r){
    var p=r.v.p?Math.round(r.v.d/r.v.p*100):0, bar=el('div',{class:'bar'},el('span',{style:'width:'+p+'%;background:'+(r.m?colorOf(r.m):'var(--warn)')}));
    return el('div',{class:'mrow'},r.m?avatar(r.m,true):el('span',{class:'av lg',style:'background:transparent;border:1px dashed var(--warn);color:var(--warn)',text:'?'}),
      el('div',null,el('div',{class:'nm',text:r.m?r.m.name:'Sans responsable'}),bar),
      el('span',{class:'num',text:r.v.d+' / '+r.v.p}));
  }))));

  var load={}, total=0;
  for(i=0;i<7;i++){ occ(addDays(t,i)).forEach(function(o){ load[o.assignee]=(load[o.assignee]||0)+1; total++; }); }
  var segs=ms.map(function(m){return {m:m,n:load[m.id]||0};}); if(load['']) segs.push({m:null,n:load['']});
  var sec=el('section',null,sectH('Qui porte quoi','7 prochains jours'));
  if(!total){ sec.append(el('div',{class:'empty'},el('span',{text:'Aucune tâche prévue sur les 7 prochains jours.'}))); }
  else{
    var stack=el('div',{class:'bar',role:'img','aria-label':'Répartition des tâches des 7 prochains jours'});
    segs.forEach(function(s){ if(s.n){ stack.append(el('span',{style:'flex:'+s.n+' 1 0;min-width:4px;background:'+(s.m?colorOf(s.m):'var(--warn)')})); } });
    sec.append(el('div',{class:'card pad'},stack,el('div',{class:'legend'},segs.map(function(s){
      var i2=el('i'); i2.style.background=s.m?colorOf(s.m):'var(--warn)';
      return el('span',null,i2,(s.m?s.m.name:'Sans responsable')+' : '+s.n+' ('+Math.round(s.n/total*100)+' %)');
    }))));
  }
  out.push(sec);

  var seen={}, un=[];
  for(i=0;i<7;i++){ occ(addDays(t,i)).forEach(function(o){ if(!o.assignee&&!seen[o.t.id]){seen[o.t.id]=1;un.push(o);} }); }
  if(un.length){
    out.push(el('section',null,sectH('Sans responsable','À attribuer'),el('div',{class:'card'},un.map(function(o){
      return el('div',{class:'row',style:'grid-template-columns:minmax(0,1fr) auto'},
        el('div',{class:'main'},el('div',{class:'ttl',text:titleOf(o)}),el('div',{class:'meta',text:recurText(o.t)})),
        el('div',{class:'actions',style:'gap:6px'},
          el('button',{class:'btn small primary',type:'button',onclick:function(){claim(o);},text:'Je prends'}),
          el('button',{class:'btn small',type:'button',onclick:function(){openTaskForm(o.t);},text:'Modifier'})));
    }))));
  }
  if(late.length){
    late.sort(function(a,b){return a.date<b.date?1:-1;});
    out.push(el('section',null,sectH('Oubliées cette semaine'),el('div',{class:'card'},late.slice(0,10).map(function(o){return taskRow(o,{dateLabel:dayLabel(o.date)});}))));
  }
  return out;
}

/* ---------- Organiser ---------- */
function viewOrganiser(sub){
  var tabs=[['organiser','Planifier'],['organiser-agenda','Agenda'],['organiser-valise','Valise']];
  var cur=sub==='agenda'?'organiser-agenda':sub==='valise'?'organiser-valise':'organiser';
  var seg=el('div',{class:'seg',role:'group','aria-label':'Rubriques'},tabs.map(function(x){
    return el('button',{type:'button','aria-current':x[0]===cur?'page':null,text:x[1],onclick:function(){location.hash=x[0];}});
  }));
  var body=sub==='agenda'?viewAgenda():sub==='valise'?viewValise():viewTasks();
  return [seg].concat(body);
}

function membersOf(t){
  var o={};
  if(t.parts&&t.parts.length) t.parts.forEach(function(p){o[validMember(p.assignee)]=1;});
  else if(t.byDay&&Object.keys(t.byDay).length) Object.keys(t.byDay).forEach(function(k){ if((t.days||[]).indexOf(Number(k))>=0) o[validMember(t.byDay[k])]=1; });
  else o[validMember(t.assignee)]=1;
  return Object.keys(o);
}
function detailFor(t,mid){
  var tm=t.time?' · '+t.time:'';
  if(t.parts&&t.parts.length){
    var l=t.parts.filter(function(p){return validMember(p.assignee)===mid;}).map(function(p){return p.label;}).join(' · ');
    return recurText(t)+(l?' · '+l:'')+tm;
  }
  if(t.byDay&&Object.keys(t.byDay).length){
    var ds2=DAYS_ORDER.filter(function(n){return (t.days||[]).indexOf(n)>=0&&validMember(t.byDay[n])===mid;}).map(function(n){return DAYS[n];});
    return ds2.join(' · ')+tm;
  }
  return recurText(t)+tm;
}
function finishedOnce(tk){
  if((tk.recur||'days')!=='once') return false;
  var ps=(tk.parts&&tk.parts.length&&!isPriv(tk.id))?tk.parts:[null], allSkipped=true, allDone=true;
  ps.forEach(function(p){
    var sk=isSkipped(tk,tk.date,p), dn=isDone(tk,tk.date,p);
    if(!sk) allSkipped=false;
    if(!sk&&!dn) allDone=false;
  });
  return allSkipped||(allDone&&tk.date<today());
}
function viewTasks(){
  var ms=members(), out=[];
  var chips=el('div',{class:'chips'},ms.map(function(m){
    return el('button',{class:'chip',type:'button',onclick:function(){openMemberForm(m.id);},'aria-label':'Modifier '+m.name},avatar(m),el('span',{class:'n',text:m.name}));
  }),el('button',{class:'chip',type:'button',onclick:function(){openMemberForm();}},el('span',{class:'n',style:'padding-left:6px',text:'+ Ajouter'})));
  out.push(el('section',null,sectH('Famille'),chips));
  if(!ms.length) return out;
  var all=tasksList().filter(function(x){return !finishedOnce(x);}), tl=all.filter(function(x){return !isPriv(x.id);}).sort(function(a,b){return String(a.title).localeCompare(String(b.title));});
  var groups=ms.map(function(m){return {m:m,items:tl.filter(function(x){return membersOf(x).indexOf(m.id)>=0;})};});
  var none=tl.filter(function(x){return membersOf(x).indexOf('')>=0;});
  if(none.length) groups.push({m:null,items:none});
  var sec=el('section',null,sectH('Toutes les tâches',tl.length+' au total'));
  if(!tl.length){
    sec.append(el('div',{class:'empty'},el('b',{text:'Pas encore de tâche'}),el('span',{text:'Crée une première tâche récurrente, par exemple le goûter du matin ou la gamelle du chien.'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openTaskForm();}},'Ajouter une tâche')));
  } else {
    groups.forEach(function(g){
      if(!g.items.length) return;
      sec.append(el('div',{class:'card',style:'margin-bottom:12px'},
        el('div',{class:'call',style:'border-top:0'},el('div',{class:'who'},g.m?avatar(g.m):el('span',{class:'tag warn',text:'?'}),el('strong',{text:g.m?g.m.name:'Sans responsable'})),el('span',{class:'muted',text:g.items.length+' tâche'+(g.items.length>1?'s':'')})),
        g.items.map(function(tk){
          return el('button',{class:'trow',type:'button',onclick:function(){openTaskForm(tk);}},
            el('span',null,el('div',{class:'ttl',text:tk.title}),el('div',{class:'s',text:detailFor(tk,g.m?g.m.id:'')+' · '+SLOT_LABEL[tk.slot||'journee']+((tk.steps&&tk.steps.length)?' · '+tk.steps.length+' étapes':'')})),
            el('span',{class:'muted','aria-hidden':'true',text:'›'}));
        })));
    });
  }
  sec.append(el('div',{class:'actions'},el('button',{class:'btn primary',type:'button',onclick:function(){openTaskForm();}},'Ajouter une tâche')));
  out.push(sec);
  var pt=all.filter(function(x){return isPriv(x.id);}).sort(function(a,b){return String(a.title).localeCompare(String(b.title));});
  if(pt.length){
    out.push(el('section',null,sectH('Mes tâches privées','Visibles par toi seul'),el('div',{class:'card'},pt.map(function(tk){
      return el('button',{class:'trow',type:'button',onclick:function(){openTaskForm(tk);}},
        el('span',null,el('div',{class:'ttl',text:tk.title}),el('div',{class:'s',text:recurText(tk)+(tk.time?' · '+tk.time:'')})),
        el('span',{class:'muted','aria-hidden':'true',text:'›'}));
    }))));
  }
  return out;
}

function viewAgenda(){
  var t=today(), list=Object.keys(state.events).map(function(id){
    var e=state.events[id], n=nextOcc(e); return {id:id,e:e,n:n,du:diff(n,t)};
  }).filter(function(x){return x.du>=0;}).sort(function(a,b){return a.du-b.du;});
  var sec=el('section',null,sectH('Événements','Anniversaires, démarches, sorties'));
  if(!list.length){
    sec.append(el('div',{class:'empty'},el('b',{text:'Aucun événement à venir'}),
      el('span',{text:'Ajoute un anniversaire, une démarche ou une sortie, avec ses étapes à cocher et un responsable par étape.'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openEventForm();}},'Ajouter un événement')));
    return [sec];
  }
  var card=el('div',{class:'card'});
  list.forEach(function(x){
    var box=el('div',{class:'evcard'},
      el('div',{class:'evrow'},
        el('div',{class:'dbox'},el('b',{text:String(parse(x.n).getDate())}),el('span',{text:fMonth.format(parse(x.n)).replace('.','')})),
        el('div',null,el('div',{class:'ttl',text:x.e.title}),
          el('div',{class:'sub',text:(x.du===0?'Aujourd’hui':x.du===1?'Demain':'Dans '+x.du+' jours')+(x.e.yearly?' · chaque année':'')+stepsInfo(x.id)}),
          x.e.notes?el('div',{class:'sub',text:x.e.notes}):null),
        el('button',{class:'btn small',type:'button',onclick:function(){openEventForm(x.id);},text:'Modifier'})));
    var sl=el('div',{class:'steps'});
    stepsOf(x.id).forEach(function(st){
      sl.append(el('div',{class:'row'+(st.done?' is-done':'')},
        el('button',{class:'chk',type:'button','aria-pressed':st.done?'true':'false','aria-label':(st.done?'Remettre à faire : ':'Marquer comme fait : ')+st.title,onclick:function(){toggleStep(st.id);}},el('i')),
        el('div',{class:'main'},el('div',{class:'ttl',text:st.title}),
          el('div',{style:'margin-top:4px'},
            validMember(st.assignee)?chip(st.assignee,function(){openStepForm(x.id,st.id);}):
              el('span',{class:'claim',style:'flex-direction:row;gap:10px;align-items:center'},
                el('button',{class:'btn claimbtn',type:'button',onclick:function(){claimStep(st.id);},text:'Je prends'}),
                el('button',{class:'link',type:'button',onclick:function(){openStepForm(x.id,st.id);},text:'Attribuer à…'}))))));
    });
    sl.append(el('div',null,el('button',{class:'link',type:'button',onclick:function(){openStepForm(x.id);},text:'+ Ajouter une étape'})));
    box.append(sl); card.append(box);
  });
  sec.append(card);
  sec.append(el('div',{class:'actions',style:'margin-top:10px'},el('button',{class:'btn primary',type:'button',onclick:function(){openEventForm();},text:'Ajouter un événement'})));
  return [sec];
}

/* ---------- Valise et vacances ---------- */
function tripBlock(x){
  var t=today(), d=diff(x.start,t), open=openTrip===x.id, pr=bagProgress(x);
  var status=(x.start<=t&&t<=x.end)?'En cours':d>0?'Dans '+d+' j':'Terminé';
  var box=el('div',{class:'trip'},
    el('div',{class:'trip-h'},
      el('div',null,el('div',{class:'ttl',text:x.title||'Départ'}),
        el('div',{class:'sub',text:fShort.format(parse(x.start))+' → '+fShort.format(parse(x.end))+' · '+pr.d+'/'+pr.n+' affaires prêtes'})),
      el('span',{class:'tag warn',text:status})),
    el('div',{class:'faces'},(x.members||[]).map(function(mid){
      var m=state.members[mid]; if(!m) return null;
      return el('span',{class:'chip',style:'cursor:default'},avatar(m),el('span',{class:'n',text:m.name}));
    })),
    el('div',{class:'actions'},
      el('button',{class:'btn small'+(open?'':' primary'),type:'button',text:open?'Replier la valise':'Ouvrir la valise',onclick:function(){openTrip=open?null:x.id;render();}}),
      el('button',{class:'btn small',type:'button',text:'Modifier',onclick:function(){openTripForm(x.id);}})));
  if(open){
    (x.members||[]).forEach(function(mid){
      var m=state.members[mid]; if(!m) return;
      var items=bagOf(x.id,mid), d0=items.filter(function(i){return i.done;}).length;
      var blk=el('div',{class:'bagm'},el('h4',null,el('span',{style:'display:flex;gap:8px;align-items:center'},avatar(m),m.name),el('span',{class:'c',text:d0+'/'+items.length})));
      items.forEach(function(it){
        blk.append(el('div',{class:'bagrow'+(it.done?' is-done':'')},
          el('button',{class:'chk',type:'button','aria-pressed':it.done?'true':'false','aria-label':(it.done?'Remettre à faire : ':'Dans la valise : ')+it.label,onclick:function(){put('bag',it.id,Object.assign({},state.bag[it.id],{done:!it.done}));}},el('i')),
          el('span',{class:'ttl',style:'font-weight:400',text:it.label}),
          el('button',{class:'ibtn',type:'button','aria-label':'Retirer '+it.label,onclick:function(){remove('bag',it.id);},text:'×'})));
      });
      blk.append(addRowForm('bag-'+x.id+'-'+mid,'Ajouter une affaire','Ajouter une affaire pour '+m.name,'Ajouter',function(v){
        put('bag',uid('b'),{tripId:x.id,memberId:mid,label:v,done:false,order:Date.now()});
      }));
      box.append(blk);
    });
  }
  return box;
}
function viewValise(){
  var ms=members(); if(!ms.length) return [emptyMembers()];
  var t=today(), all=tripsArr(), up=all.filter(function(x){return x.end>=t;}), past=all.filter(function(x){return x.end<t;}).reverse(), out=[];
  var sec=el('section',null,sectH('Départs','Les tâches des absents sont mises en pause'));
  if(!up.length){
    sec.append(el('div',{class:'empty'},el('b',{text:'Aucun départ prévu'}),
      el('span',{text:'Crée un départ avec ses dates et les personnes qui partent. Leurs tâches récurrentes se mettent en pause, et une valise se prépare pour chacun.'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openTripForm();}},'Nouveau départ')));
  } else {
    sec.append(el('div',{class:'card'},up.map(tripBlock)));
    sec.append(el('div',{class:'actions',style:'margin-top:10px'},el('button',{class:'btn primary',type:'button',onclick:function(){openTripForm();},text:'Nouveau départ'})));
  }
  out.push(sec);
  if(past.length){
    out.push(el('details',{class:'pausebox'},el('summary',{text:'Départs terminés ('+past.length+')'}),el('div',{class:'card'},past.slice(0,10).map(tripBlock))));
  }
  var ess=el('div',{class:'card'},ms.map(function(m){
    var arr=essentialsOf(m.id);
    return el('div',{class:'ecard'},
      el('h4',null,avatar(m),m.name),
      arr.length?el('div',{class:'tags'},arr.map(function(e){
        return el('span',{class:'etag'},e.label,el('button',{class:'ibtn',type:'button','aria-label':'Retirer '+e.label,onclick:function(){remove('essentials',e.id);},text:'×'}));
      })):el('p',{class:'sub2',style:'margin:6px 0',text:'Aucun essentiel pour l’instant.'}),
      addRowForm('ess-'+m.id,'Ex. Chargeur, brosse à dents','Ajouter un essentiel pour '+m.name,'Ajouter',function(v){
        put('essentials',uid('e'),{memberId:m.id,label:v,order:Date.now()});
      }));
  }));
  out.push(el('section',null,sectH('Les essentiels de chacun','Copiés dans chaque nouvelle valise'),ess));
  return out;
}

/* ---------- feuilles et formulaires ---------- */
var closeSheet=function(){};
function openSheet(title,build){
  closeSheet();
  var prev=document.activeElement;
  var scrim=el('div',{class:'scrim'});
  var sheet=el('div',{class:'sheet',role:'dialog','aria-modal':'true','aria-label':title,tabindex:'-1'});
  function onKey(e){ if(e.key==='Escape') close(); }
  function close(){ scrim.remove(); sheet.remove(); document.removeEventListener('keydown',onKey); closeSheet=function(){}; if(prev&&prev.focus) prev.focus(); }
  scrim.addEventListener('click',close);
  document.addEventListener('keydown',onKey);
  sheet.append(el('div',{class:'sheet-h'},el('h2',{text:title}),el('button',{class:'x',type:'button',onclick:close,text:'Fermer'})));
  sheet.append(build(close));
  document.body.append(scrim,sheet); closeSheet=close; sheet.focus();
}
function field(label,id,control){return el('div',{class:'field'},el('label',{for:id,text:label}),control);}
function memberSelect(id,value,withNone){
  var s=el('select',{id:id});
  if(withNone) s.append(el('option',{value:'',text:'À définir'}));
  members().forEach(function(m){s.append(el('option',{value:m.id,text:m.name}));});
  s.value=value||''; return s;
}
function confirmDelete(label,fn){
  var armed=false, b=el('button',{class:'btn danger',type:'button',text:label,onclick:function(){
    if(!armed){armed=true;b.textContent='Confirmer la suppression';return;} fn();}});
  return b;
}

function openTaskForm(task,defaults){
  var cur=task?Object.assign({},task):Object.assign({title:'',assignee:'',recur:'days',days:[0,1,2,3,4,5,6],date:today(),slot:'soir'},defaults||{});
  var priv0=task?isPriv(task.id):false;
  openSheet(task?'Modifier la tâche':'Nouvelle tâche',function(close){
    var days=(cur.days||[]).slice();
    var mode0=(cur.parts&&cur.parts.length)?'parts':((cur.byDay&&Object.keys(cur.byDay).length)?'byday':'one');
    var title=el('input',{type:'text',id:'f-title',autocomplete:'off',value:cur.title,placeholder:'Ex. Goûter d’Esteban prêt'});
    var who=memberSelect('f-who',validMember(cur.assignee),true);
    var recur=el('select',{id:'f-recur'},RECURS.map(function(r){return el('option',{value:r[0],text:r[1]});}));
    recur.value=cur.recur||'days'; if(!recur.value) recur.value='days';
    var slot=el('select',{id:'f-slot'},SLOTS.map(function(s){return el('option',{value:s,text:SLOT_LABEL[s]});}));
    slot.value=cur.slot||'soir';
    var time=el('input',{type:'time',id:'f-time',value:cur.time||''});
    var date=el('input',{type:'date',id:'f-date',value:cur.date||today()});
    var dateLab=el('label',{for:'f-date',text:'Date'}), dateF=el('div',{class:'field'},dateLab,date);
    var modeSel=el('select',{id:'f-mode'},el('option',{value:'one',text:'Une seule personne'}),el('option',{value:'byday',text:'Différent selon les jours'}),el('option',{value:'parts',text:'Réparti en parts'}));
    modeSel.value=mode0;
    var priv=el('input',{type:'checkbox',id:'f-priv'}); priv.checked=priv0; if(task) priv.disabled=true;
    var privF=(!task&&canPrivate())||priv0?el('label',{class:'check'},priv,'Tâche privée : visible par moi seul, hors répartition du foyer'):null;

    var daysBox=el('div',{class:'days',role:'group','aria-label':'Jours'});
    DAYS_ORDER.forEach(function(n){
      var b=el('button',{type:'button','aria-pressed':days.indexOf(n)>=0?'true':'false',text:DAYS[n].replace('.',''),onclick:function(){
        var i=days.indexOf(n); if(i>=0) days.splice(i,1); else days.push(n); b.setAttribute('aria-pressed',i>=0?'false':'true');}});
      daysBox.append(b);
    });
    var daysF=el('div',{class:'field'},el('span',{class:'lab',text:'Jours'}),daysBox);
    var modeF=field('Qui s’en occupe ?','f-mode',modeSel);
    var whoF=field('Responsable','f-who',who);

    var byTouched=mode0==='byday', bySel={};
    var byBox=el('div',{class:'stack',style:'gap:8px'});
    DAYS_ORDER.forEach(function(n){
      var sel=el('select',{id:'f-by'+n,'aria-label':'Responsable le '+DAYS[n]});
      sel.append(el('option',{value:'__none',text:'Pas ce jour'}),el('option',{value:'',text:'À définir'}));
      members().forEach(function(m){sel.append(el('option',{value:m.id,text:m.name}));});
      var v='__none';
      if(days.indexOf(n)>=0) v=(cur.byDay&&typeof cur.byDay[n]==='string')?cur.byDay[n]:(cur.assignee||'');
      sel.value=v; if(sel.value!==v) sel.value='';
      sel.addEventListener('change',function(){byTouched=true;});
      bySel[n]=sel;
      byBox.append(el('div',{class:'dayrow'},el('label',{for:'f-by'+n,text:cap(DAYS[n]).replace('.','')}),sel));
    });
    var byF=el('div',{class:'field'},el('span',{class:'lab',text:'Responsable par jour'}),byBox);

    var partRows=[], partsBox=el('div',{class:'stack',style:'gap:10px'});
    function addPart(p){
      var pid=(p&&p.id)?p.id:uid('p');
      var inp=el('input',{type:'text',autocomplete:'off',placeholder:'Ex. Le bas et la salle de bain','aria-label':'Part de la tâche',value:p?p.label:''});
      var sel=memberSelect(null,p?validMember(p.assignee):'',true); sel.setAttribute('aria-label','Responsable de cette part');
      var row=el('div',{class:'srow'},inp,sel,el('button',{class:'btn small',type:'button',text:'Retirer',onclick:function(){
        row.remove(); partRows=partRows.filter(function(r){return r.row!==row;});}}));
      partRows.push({id:pid,inp:inp,sel:sel,row:row}); partsBox.append(row);
    }
    (cur.parts&&cur.parts.length?cur.parts:[null,null]).forEach(function(p){addPart(p);});
    var partsF=el('div',{class:'field'},el('span',{class:'lab',text:'Parts, chacune avec son responsable'}),partsBox,
      el('div',null,el('button',{class:'link',type:'button',text:'+ Ajouter une part',onclick:function(){addPart(null);}})));

    var realSel=el('select',{id:'f-real'},el('option',{value:'one',text:'En une fois'}),el('option',{value:'steps',text:'En plusieurs étapes'}));
    realSel.value=(cur.steps&&cur.steps.length)?'steps':'one';
    var stepRows=[], stepsBox=el('div',{class:'stack',style:'gap:10px'});
    function addStep(s){
      var inp=el('input',{type:'text',autocomplete:'off',placeholder:'Ex. Prendre rendez-vous','aria-label':'Étape',value:s?s.label:''});
      var row=el('div',{class:'addrow',style:'margin-top:0'},inp,el('button',{class:'btn small',type:'button',text:'Retirer',onclick:function(){
        row.remove(); stepRows=stepRows.filter(function(r){return r.row!==row;});}}));
      stepRows.push({id:(s&&s.id)||uid('s'),inp:inp,row:row}); stepsBox.append(row);
    }
    (cur.steps&&cur.steps.length?cur.steps:[null,null]).forEach(function(s){addStep(s);});
    var stepsF=el('div',{class:'field'},el('span',{class:'lab',text:'Étapes, dans l’ordre'}),stepsBox,
      el('div',null,el('button',{class:'link',type:'button',text:'+ Ajouter une étape',onclick:function(){addStep(null);}})));

    function sync(){
      var r=recur.value, once=r==='once', weekly=isWeekly(r), p=priv.checked&&!!privF, m=modeSel.value;
      modeSel.options[1].disabled=!weekly;
      if(!weekly&&modeSel.value==='byday'){modeSel.value='one';m='one';}
      daysF.hidden=!weekly||m==='byday'||(p&&false);
      dateF.hidden=(r==='days');
      dateLab.textContent=once?'Date':'Première date';
      modeF.hidden=p; whoF.hidden=p||m!=='one'; byF.hidden=p||!weekly||m!=='byday'; partsF.hidden=p||m!=='parts';
      stepsF.hidden=realSel.value!=='steps';
    }
    recur.addEventListener('change',sync); priv.addEventListener('change',sync); realSel.addEventListener('change',sync);
    modeSel.addEventListener('change',function(){
      if(modeSel.value==='byday'&&!byTouched){
        DAYS_ORDER.forEach(function(n){ bySel[n].value=days.indexOf(n)>=0?who.value:'__none'; });
      }
      sync();
    });
    sync();

    var err=el('div',{class:'err',role:'alert'});
    var form=el('form',{class:'f'},field('Tâche','f-title',title),privF,field('Quand ?','f-recur',recur),daysF,dateF,
      field('Heure précise (facultatif)','f-time',time),field('Moment de la journée','f-slot',slot),
      field('Réalisation','f-real',realSel),stepsF,modeF,whoF,byF,partsF,err,
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
        task?confirmDelete('Supprimer',function(){
          Object.keys(state.days).forEach(function(k){ if(state.days[k].taskId===task.id) remove('days',k); });
          remove('tasks',task.id); close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var name=title.value.trim();
      if(!name){err.textContent='Donne un nom à la tâche.';title.focus();return;}
      var r=recur.value, weekly=isWeekly(r), m=modeSel.value, isP=task?priv0:(!!privF&&priv.checked);
      var data={title:name,recur:r,days:[],date:'',slot:slot.value,assignee:'',from:(task&&task.from)||today()};
      if(time.value) data.time=time.value;
      if(r!=='days'){ if(!date.value){err.textContent='Choisis une date.';return;} data.date=date.value; }
      if(weekly){
        if(m==='byday'&&!isP){
          var by={}, dd=[];
          DAYS_ORDER.forEach(function(n){ var v=bySel[n].value; if(v!=='__none'){dd.push(n);by[n]=v;} });
          if(!dd.length){err.textContent='Choisis au moins un jour.';return;}
          data.days=dd.sort(function(a,b){return a-b;}); data.byDay=by;
        } else {
          if(!days.length){err.textContent='Choisis au moins un jour.';return;}
          data.days=days.slice().sort(function(a,b){return a-b;});
        }
      }
      if(!isP){
        if(m==='parts'){
          var parts=partRows.map(function(x){return {id:x.id,label:x.inp.value.trim(),assignee:x.sel.value};}).filter(function(p){return p.label;});
          if(!parts.length){err.textContent='Ajoute au moins une part avec un libellé.';return;}
          data.parts=parts;
        } else if(m==='one'){ data.assignee=who.value; }
      }
      if(realSel.value==='steps'){
        var steps=stepRows.map(function(x){return {id:x.id,label:x.inp.value.trim()};}).filter(function(s){return s.label;});
        if(!steps.length){err.textContent='Ajoute au moins une étape, ou choisis « En une fois ».';return;}
        data.steps=steps;
      }
      if(task&&task.eventId) data.eventId=task.eventId;
      put('tasks',task?task.id:uid(isP?'pv_t':'t'),data); close();
    });
    return form;
  });
}

function openMemberForm(id){
  var cur=id?state.members[id]:null, color=cur?cur.color:PALETTE[members().length%PALETTE.length];
  openSheet(cur?'Modifier la personne':'Nouvelle personne',function(close){
    var name=el('input',{type:'text',id:'m-name',autocomplete:'off',value:cur?cur.name:'',placeholder:'Prénom'});
    var role=el('select',{id:'m-role'},el('option',{value:'adulte',text:'Adulte'}),el('option',{value:'enfant',text:'Enfant'}));
    role.value=cur&&cur.role==='enfant'?'enfant':'adulte';
    var sw=el('div',{class:'sw',role:'group','aria-label':'Couleur'});
    PALETTE.forEach(function(c){
      var b=el('button',{type:'button','aria-label':'Couleur '+c,'aria-pressed':c===color?'true':'false',onclick:function(){
        color=c; sw.querySelectorAll('button').forEach(function(x){x.setAttribute('aria-pressed','false');}); b.setAttribute('aria-pressed','true');}});
      b.style.background=c; sw.append(b);
    });
    var err=el('div',{class:'err',role:'alert'});
    var form=el('form',{class:'f'},field('Prénom','m-name',name),field('Rôle','m-role',role),el('div',{class:'field'},el('span',{class:'lab',text:'Couleur'}),sw),err,
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
        cur?confirmDelete('Supprimer',function(){
          tasksList().forEach(function(tk){ if(tk.assignee===id&&!isPriv(tk.id)){ var c=Object.assign({},state.tasks[tk.id]); c.assignee=''; put('tasks',tk.id,c);} });
          remove('members',id); close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var n=name.value.trim(); if(!n){err.textContent='Saisis un prénom.';name.focus();return;}
      put('members',id||uid('m'),{name:n,role:role.value,color:color,order:cur?(cur.order||0):Date.now()}); close();
    });
    return form;
  });
}

function openStepForm(eventId,stepId){
  var cur=stepId?state.steps[stepId]:null;
  openSheet(cur?'Modifier l’étape':'Nouvelle étape',function(close){
    var title=el('input',{type:'text',id:'s-title',autocomplete:'off',value:cur?cur.title:'',placeholder:'Ex. Prendre rendez-vous chez le médecin'});
    var who=memberSelect('s-who',cur?validMember(cur.assignee):'',true);
    var err=el('div',{class:'err',role:'alert'});
    var form=el('form',{class:'f'},field('Étape','s-title',title),field('Qui s’en occupe ?','s-who',who),err,
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
        cur?confirmDelete('Supprimer',function(){remove('steps',stepId);close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var n=title.value.trim(); if(!n){err.textContent='Donne un nom à l’étape.';title.focus();return;}
      put('steps',stepId||uid('s'),{eventId:eventId,title:n,assignee:who.value,done:cur?!!cur.done:false,order:cur?(cur.order||0):Date.now()});
      close();
    });
    return form;
  });
}

function openEventForm(id){
  var cur=id?state.events[id]:null;
  openSheet(cur?'Modifier l’événement':'Nouvel événement',function(close){
    var title=el('input',{type:'text',id:'e-title',autocomplete:'off',value:cur?cur.title:'',placeholder:'Ex. Anniversaire de Justine'});
    var date=el('input',{type:'date',id:'e-date',value:cur?cur.date:today()});
    var yearly=el('input',{type:'checkbox',id:'e-year'}); yearly.checked=cur?!!cur.yearly:false;
    var remind=el('input',{type:'number',id:'e-rem',min:'0',max:'60',inputmode:'numeric',value:String(cur&&typeof cur.remind==='number'?cur.remind:7)});
    var notes=el('input',{type:'text',id:'e-notes',autocomplete:'off',value:cur?(cur.notes||''):'',placeholder:'Optionnel'});
    var err=el('div',{class:'err',role:'alert'});
    var kids=[field('Titre','e-title',title),field('Date','e-date',date),
      el('label',{class:'check'},yearly,'Chaque année (anniversaire)'),
      field('Me le rappeler combien de jours avant ?','e-rem',remind),field('Note','e-notes',notes)];
    var rows=[];
    if(!cur){
      var rowsBox=el('div',{class:'stack',style:'gap:10px'});
      var addRow=function(){
        var inp=el('input',{type:'text',autocomplete:'off','aria-label':'Étape',placeholder:'Ex. Prendre rendez-vous chez le médecin'});
        var sel=memberSelect(null,'',true); sel.setAttribute('aria-label','Responsable de cette étape');
        var row=el('div',{class:'srow'},inp,sel,el('button',{class:'btn small',type:'button',text:'Retirer',onclick:function(){
          row.remove(); rows=rows.filter(function(r){return r.row!==row;});}}));
        rows.push({inp:inp,sel:sel,row:row}); rowsBox.append(row);
      };
      addRow(); addRow();
      kids.push(el('div',{class:'field'},el('span',{class:'lab',text:'Étapes à cocher, chacune avec son responsable'}),rowsBox,
        el('div',null,el('button',{class:'link',type:'button',text:'+ Ajouter une étape',onclick:function(){addRow();}}))));
    } else {
      kids.push(el('p',{class:'sub2',text:'Les étapes se gèrent directement dans l’agenda, sous l’événement.'}));
    }
    var form=el('form',{class:'f'},kids,err,el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
      cur?confirmDelete('Supprimer',function(){
        stepsOf(id).forEach(function(st){ remove('steps',st.id); });
        remove('events',id); close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var n=title.value.trim(); if(!n){err.textContent='Donne un titre à l’événement.';title.focus();return;}
      if(!date.value){err.textContent='Choisis une date.';return;}
      var eid=id||uid('e');
      put('events',eid,{title:n,date:date.value,yearly:yearly.checked,remind:Math.max(0,parseInt(remind.value,10)||0),notes:notes.value.trim()});
      if(!cur){
        var k=0;
        rows.forEach(function(r){
          var line=r.inp.value.trim(); if(!line) return;
          put('steps',uid('s'),{eventId:eid,title:line,assignee:r.sel.value,done:false,order:Date.now()+k}); k++;
        });
      }
      close();
    });
    return form;
  });
}

function openOccActions(o){
  openSheet('Reporter ou annuler',function(close){
    var t0=today(), date=el('input',{type:'date',id:'o-date',min:addDays(t0,1),value:addDays(t0,7)});
    var rec=(o.t.recur||'days')!=='once';
    function pick(label,n){ return el('button',{class:'btn',type:'button',text:label,onclick:function(){ close(); postponeOcc(o,addDays(t0,n)); }}); }
    var wk=((8-parse(t0).getDay())%7)||7;
    return el('div',{class:'f'},
      el('div',null,el('div',{class:'ttl',text:o.t.title}),o.part?el('div',{class:'part',text:o.part.label}):null,
        el('div',{class:'sub2',text:cap(dayLabel(o.date).toLowerCase())})),
      el('div',{class:'field'},el('span',{class:'lab',text:'Reporter à'}),
        el('div',{class:'opt-grid'},pick('Demain',1),pick('Dans 2 jours',2),pick('Lundi prochain',wk))),
      el('div',{class:'field'},el('label',{for:'o-date',text:'Ou à une autre date'}),date,
        el('div',{class:'actions'},el('button',{class:'btn small',type:'button',text:'Reporter à cette date',onclick:function(){ if(!date.value){ toast('Choisis une date.'); return; } close(); postponeOcc(o,date.value); }}))),
      el('div',{class:'field'},el('span',{class:'lab',text:'Annuler'}),
        el('p',{class:'sub2',text:rec?'La tâche disparaît pour ce jour seulement. Elle revient normalement ensuite.':'La tâche disparaît du planning.'}),
        el('div',{class:'actions'},el('button',{class:'btn danger',type:'button',text:rec?'Annuler cette fois':'Annuler cette tâche',onclick:function(){ close(); skipOcc(o); }}))));
  });
}
function openReassign(task,date,part){
  openSheet('Qui s’en occupe ?',function(close){
    var who=memberSelect('r-who',effAssignee(task,date,part),true);
    var scope='day';
    function radio(val,label,checked){
      var r=el('input',{type:'radio',name:'r-scope',id:'r-'+val,value:val,onchange:function(){scope=val;}}); r.checked=checked;
      return el('label',{class:'radio',for:'r-'+val},r,label);
    }
    var allLabel=task.byDay&&!part?'tous les '+DAYS[parse(date).getDay()].replace('.','')+'s suivants':'toutes les prochaines fois';
    var form=el('form',{class:'f'},
      el('div',null,el('div',{class:'ttl',text:task.title}),part?el('div',{class:'part',text:part.label}):null),
      field('Responsable','r-who',who),
      el('div',{class:'field'},el('span',{class:'lab',text:'Pour'}),radio('day',dayLabel(date).toLowerCase()+' seulement',true),radio('all',allLabel,false)),
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'})));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var id=dayKey(task,date,part), cur=state.days[id];
      if(scope==='day'){
        var x={taskId:task.id,date:date,done:!!(cur&&cur.done),assignee:who.value}; if(part) x.partId=part.id; if(cur&&cur.stepsDone) x.stepsDone=cur.stepsDone;
        put('days',id,x);
      } else {
        var c=Object.assign({},state.tasks[task.id]);
        if(part){ c.parts=(c.parts||[]).map(function(p){return p.id===part.id?Object.assign({},p,{assignee:who.value}):p;}); }
        else if(c.byDay){ c.byDay=Object.assign({},c.byDay); c.byDay[parse(date).getDay()]=who.value; }
        else { c.assignee=who.value; }
        put('tasks',task.id,c);
        if(cur&&typeof cur.assignee==='string'){
          if(cur.done){ var y={taskId:task.id,date:date,done:true}; if(part) y.partId=part.id; if(cur.stepsDone) y.stepsDone=cur.stepsDone; put('days',id,y); }
          else remove('days',id);
        }
      }
      close();
    });
    return form;
  });
}

function openTripForm(id){
  var cur=id?state.trips[id]:null, sel=(cur?(cur.members||[]):members().map(function(m){return m.id;})).slice();
  openSheet(cur?'Modifier le départ':'Nouveau départ',function(close){
    var title=el('input',{type:'text',id:'v-title',autocomplete:'off',value:cur?cur.title:'',placeholder:'Ex. Vacances de Noël'});
    var start=el('input',{type:'date',id:'v-start',value:cur?cur.start:today()});
    var end=el('input',{type:'date',id:'v-end',value:cur?cur.end:addDays(today(),7)});
    var box=el('div',{class:'days',role:'group','aria-label':'Qui part ?'});
    members().forEach(function(m){
      var b=el('button',{type:'button','aria-pressed':sel.indexOf(m.id)>=0?'true':'false',text:m.name,onclick:function(){
        var i=sel.indexOf(m.id); if(i>=0) sel.splice(i,1); else sel.push(m.id); b.setAttribute('aria-pressed',i>=0?'false':'true');}});
      box.append(b);
    });
    var reuse=el('input',{type:'checkbox',id:'v-reuse'}); reuse.checked=true;
    var err=el('div',{class:'err',role:'alert'});
    var form=el('form',{class:'f'},field('Nom du départ','v-title',title),field('Départ le','v-start',start),field('Retour le','v-end',end),
      el('div',{class:'field'},el('span',{class:'lab',text:'Qui part ?'}),box),
      cur?null:el('label',{class:'check'},reuse,'Préparer la valise avec les essentiels de chacun'),
      el('p',{class:'sub2',text:'Pendant ces dates, les tâches récurrentes des personnes absentes sont mises en pause. Si toute la famille part, toutes les tâches récurrentes le sont.'}),
      err,
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
        cur?confirmDelete('Supprimer',function(){
          bagOf(id).forEach(function(b){remove('bag',b.id);}); remove('trips',id); if(openTrip===id) openTrip=null; close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      if(!start.value||!end.value){err.textContent='Choisis les dates de départ et de retour.';return;}
      if(end.value<start.value){err.textContent='Le retour doit être après le départ.';return;}
      if(!sel.length){err.textContent='Choisis au moins une personne qui part.';return;}
      var tid=id||uid('v');
      put('trips',tid,{title:title.value.trim()||'Vacances',start:start.value,end:end.value,members:sel.slice()});
      if(!cur&&reuse.checked){
        var k=0;
        sel.forEach(function(mid){ essentialsOf(mid).forEach(function(es){
          put('bag',uid('b')+(k++),{tripId:tid,memberId:mid,label:es.label,done:false,order:Date.now()+k});
        }); });
      }
      if(!cur) openTrip=tid;
      close();
    });
    return form;
  });
}


/* ---------- Courses ---------- */
var LSTAT={prep:'À préparer',ready:'Prête',going:'En cours',done:'Faite'};
var LCOLOR={prep:'var(--muted)',ready:'var(--accent)',going:'var(--warn)',done:'var(--ok)'};
var REPEATS=[['','Pas de répétition'],['weekly','Chaque semaine'],['biweekly','Toutes les 2 semaines'],['monthly','Chaque mois']];
var editFavs=false;

function listsArr(){return Object.keys(state.lists).map(function(id){return Object.assign({id:id},state.lists[id]);});}
function itemsOf(lid){
  return Object.keys(state.items).map(function(id){return Object.assign({id:id},state.items[id]);})
    .filter(function(x){return x.listId===lid;}).sort(function(a,b){return (a.order||0)-(b.order||0);});
}
function listProgress(l){var it=itemsOf(l.id);return {n:it.length,d:it.filter(function(x){return x.done;}).length};}
function pill(status){return el('span',{class:'pill s-'+status,text:LSTAT[status]||status});}
function repeatText(r){var f=REPEATS.filter(function(x){return x[0]===r;})[0];return f&&r?f[1]:'';}
function nextListDate(l){
  var n=l.date||today(), t=today(), g=0;
  do{ n=l.repeat==='monthly'?addMonths(n,1):addDays(n,l.repeat==='biweekly'?14:7); g++; }while(n<=t&&g<400);
  return n;
}
function setStatus(l,status,extra){ put('lists',l.id,Object.assign({},state.lists[l.id],{status:status},extra||{})); }
function confirmList(l){ if(l.status==='prep'){ setStatus(l,'ready',{confirmedAt:Date.now()}); toast('Liste confirmée.'); } }
function manageList(l){
  var m=me();
  if(!m){ openWho(function(){manageList(l);}); return; }
  put('lists',l.id,Object.assign({},state.lists[l.id],{manager:m})); toast('Noté : tu gères cette liste.');
}
function finishList(l){
  var now=Date.now(); setStatus(l,'done',{doneAt:now});
  if(l.repeat){
    var nd=nextListDate(l), priv=isPriv(l.id), base=l.id.replace(/^pv_/,''), nid=(priv?'pv_':'')+'a_'+base+'_'+nd;
    if(!state.lists[nid]){
      put('lists',nid,{title:l.title,date:nd,status:'prep',manager:l.manager||'',repeat:l.repeat,createdAt:now});
      itemsOf(l.id).forEach(function(it,i){
        put('items',(priv?'pv_':'')+'i_'+base+'_'+nd+'_'+i,{listId:nid,label:it.label,done:false,order:i});
      });
      toast('Prochaine liste créée pour le '+fShort.format(parse(nd))+'.');
    }
  }
}
function reopenList(l){
  itemsOf(l.id).forEach(function(it){ if(it.done) put('items',it.id,Object.assign({},state.items[it.id],{done:false})); });
  setStatus(l,'prep',{doneAt:null});
}
function toggleItem(it,l){
  put('items',it.id,Object.assign({},state.items[it.id],{done:!it.done}));
  if(l.status==='ready'&&!it.done) setStatus(l,'going');
}
function addItem(l,label){
  var low=label.toLowerCase();
  if(itemsOf(l.id).some(function(x){return !x.done&&String(x.label).toLowerCase()===low;})){ toast('Déjà dans la liste.'); return; }
  put('items',uid(isPriv(l.id)?'pv_i':'i'),{listId:l.id,label:label,done:false,order:Date.now()});
}
function favsArr(){
  return Object.keys(state.favs).map(function(id){return Object.assign({id:id},state.favs[id]);})
    .sort(function(a,b){return String(a.label).localeCompare(String(b.label));});
}
function favOf(label){var low=label.toLowerCase();return favsArr().filter(function(f){return String(f.label).toLowerCase()===low;})[0]||null;}
function toggleFav(label){
  var f=favOf(label);
  if(f) remove('favs',f.id); else put('favs',uid('f'),{label:label,order:Date.now()});
}

/* partage de la liste */
function listText(l){
  var it=itemsOf(l.id);
  return 'Courses : '+l.title+(l.date?' ('+whenText(l.date)+')':'')+'\n'+it.map(function(x){return (x.done?'[x] ':'[ ] ')+x.label;}).join('\n');
}
function showCopy(text){
  openSheet('Copier la liste',function(){
    var ta=el('textarea',{id:'copy-ta',readonly:true,'aria-label':'Liste à copier'}); ta.value=text; ta.style.minHeight='180px';
    setTimeout(function(){ try{ta.focus();ta.select();}catch(e){} },50);
    return el('div',{class:'f'},ta,el('p',{class:'sub2',text:'Sélectionne le texte, puis copie-le.'}));
  });
}
function copyText(text){
  try{
    if(navigator.clipboard&&navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(function(){toast('Liste copiée.');},function(){showCopy(text);});
      return;
    }
  }catch(e){}
  showCopy(text);
}
function safeName(s){return (String(s).replace(/[^\p{L}\p{N} _.-]/gu,'').trim()||'liste de courses');}
function saveList(l){
  if(!dl){ toast('L’enregistrement de fichier n’est pas disponible ici.'); return; }
  dl.save({filename:'Courses '+safeName(l.title)+'.txt',data:listText(l)}).then(function(){toast('Fichier enregistré.');},function(e){
    if(!e||e.code!=='declined') toast('Enregistrement impossible ici.');
  });
}

/* rappel la veille */
function courseReminders(){
  if(!prefs.shopping) return [];
  return E.courseRemindersFor(me(),today());
}
function coursesCard(){
  var cr=courseReminders(); if(!cr.length) return null;
  return el('section',null,sectH('Courses à confirmer','Avant le jour prévu'),el('div',{class:'card'},cr.map(function(l){
    var noMgr=!isPriv(l.id)&&!validMember(l.manager);
    return el('div',{class:'lcard'},
      el('div',null,el('div',{class:'ttl',text:l.title}),
        el('div',{class:'meta'},el('span',{class:'tag warn',text:diff(l.date,today())===0?'Courses aujourd’hui':'Courses demain'}),noMgr?el('span',{text:'Personne ne gère cette liste'}):null)),
      el('div',{class:'actions',style:'gap:6px'},
        noMgr?el('button',{class:'btn small',type:'button',onclick:function(){manageList(l);},text:'Je gère'}):null,
        el('button',{class:'btn small primary',type:'button',onclick:function(){confirmList(l);},text:'Confirmer la liste'}),
        el('button',{class:'btn small',type:'button',onclick:function(){courseOpen=l.id;location.hash='courses';render();},text:'Ouvrir'})));
  })));
}

/* écran : toutes les listes */
function listCard(l){
  var pr=listProgress(l), priv=isPriv(l.id), over=l.date&&l.date<today()&&l.status!=='done', pct=pr.n?Math.round(pr.d/pr.n*100):0;
  var bar=el('div',{class:'bar'},el('span',{style:'width:'+pct+'%;background:'+LCOLOR[l.status||'prep']}));
  var mgr;
  if(priv) mgr=el('span',{class:'tag lock',text:'Privée'});
  else if(validMember(l.manager)) mgr=el('span',{class:'lmgr'},chip(l.manager,function(){openManagerPick(l);}),el('span',{class:'muted',style:'font-size:13px',text:'gère'}));
  else mgr=el('span',{class:'claim',style:'flex-direction:row;gap:10px;align-items:center'},
    el('button',{class:'btn claimbtn',type:'button',onclick:function(){manageList(l);},text:'Je gère'}),
    el('button',{class:'link',type:'button',onclick:function(){openManagerPick(l);},text:'Attribuer à…'}));
  return el('div',{class:'lcard'},
    el('button',{class:'lmain',type:'button','aria-label':'Ouvrir la liste '+l.title,onclick:function(){courseOpen=l.id;render();}},
      el('div',{class:'t1'},el('b',{text:l.title}),pill(l.status||'prep')),
      el('div',{class:'t2'},el('span',{text:whenText(l.date)}),over?el('span',{class:'tag bad',text:'En retard'}):null,
        l.repeat?el('span',{text:repeatText(l.repeat)}):null,el('span',{text:pr.d+'/'+pr.n+' articles'})),bar),
    el('div',{class:'lmgr'},mgr));
}
function viewCourses(){
  if(courseOpen){
    var l0=state.lists[courseOpen];
    if(l0) return viewListDetail(Object.assign({id:courseOpen},l0));
    courseOpen=null;
  }
  var arr=listsArr(), out=[];
  var active=arr.filter(function(l){return l.status!=='done';}).sort(function(a,b){
    return String(a.date||'9999').localeCompare(String(b.date||'9999'))||String(a.title).localeCompare(String(b.title));});
  var done=arr.filter(function(l){return l.status==='done';}).sort(function(a,b){return (b.doneAt||0)-(a.doneAt||0);});
  var sec=el('section',null,sectH('Listes de courses','Partagées en temps réel'));
  if(!arr.length){
    sec.append(el('div',{class:'empty'},el('b',{text:'Aucune liste pour l’instant'}),
      el('span',{text:'Crée une liste par magasin, avec le jour prévu. Chacun ajoute ses articles, et celui qui fait les courses clique sur « Je gère ».'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openListForm();},text:'Nouvelle liste'})));
  } else if(!active.length){
    sec.append(el('div',{class:'empty'},el('span',{text:'Toutes les listes sont terminées.'}),
      el('button',{class:'btn primary',type:'button',onclick:function(){openListForm();},text:'Nouvelle liste'})));
  } else {
    sec.append(el('div',{class:'card'},active.map(listCard)));
    sec.append(el('div',{class:'actions',style:'margin-top:10px'},el('button',{class:'btn primary',type:'button',onclick:function(){openListForm();},text:'Nouvelle liste'})));
  }
  out.push(sec);
  if(done.length) out.push(el('details',{class:'pausebox'},el('summary',{text:'Courses terminées ('+done.length+')'}),el('div',{class:'card'},done.slice(0,10).map(listCard))));
  return out;
}

/* écran : une liste */
function viewListDetail(l){
  var out=[], priv=isPriv(l.id), items=itemsOf(l.id), st=l.status||'prep';
  out.push(el('div',null,el('button',{class:'link',type:'button',onclick:function(){courseOpen=null;render();},text:'‹ Toutes les listes'})));
  out.push(el('div',{class:'ltitle'},
    el('div',null,el('h2',{text:l.title}),
      el('div',{class:'meta',style:'align-items:center;margin-top:6px'},pill(st),el('span',{text:whenText(l.date)}),
        l.repeat?el('span',{text:repeatText(l.repeat)}):null,priv?el('span',{class:'tag lock',text:'Privée'}):null)),
    el('button',{class:'btn small',type:'button',onclick:function(){openListForm(l);},text:'Modifier'})));

  if(!priv){
    out.push(validMember(l.manager)
      ?el('div',{class:'lmgr'},chip(l.manager,function(){openManagerPick(l);}),el('span',{class:'muted',text:'gère cette liste'}))
      :el('div',{class:'note'},el('div',{text:'Personne ne gère cette liste pour l’instant.'}),
        el('div',{class:'actions',style:'margin-top:8px'},
          el('button',{class:'btn claimbtn',type:'button',onclick:function(){manageList(l);},text:'Je gère'}),
          el('button',{class:'link',type:'button',onclick:function(){openManagerPick(l);},text:'Attribuer à…'}))));
  }

  var act;
  if(st==='prep') act=el('div',{class:'stack',style:'gap:6px'},el('div',{class:'actions'},el('button',{class:'btn primary',type:'button',onclick:function(){confirmList(l);},text:'Confirmer la liste'})),
    el('p',{class:'sub2',text:'Confirme la liste quand elle est complète. Si elle ne l’est pas la veille des courses, un rappel s’affiche.'}));
  else if(st==='ready') act=el('div',{class:'actions'},el('button',{class:'btn primary',type:'button',onclick:function(){setStatus(l,'going');},text:'Je pars faire les courses'}));
  else if(st==='going') act=el('div',{class:'actions'},el('button',{class:'btn primary',type:'button',onclick:function(){finishList(l);},text:'Courses terminées'}));
  else act=el('div',{class:'actions'},
    el('button',{class:'btn primary',type:'button',onclick:function(){openListForm(null,{copyFrom:l});},text:'Réutiliser cette liste'}),
    el('button',{class:'btn',type:'button',onclick:function(){reopenList(l);},text:'Rouvrir'}));
  out.push(act);

  var sec=el('section',null,sectH('Articles',items.filter(function(x){return x.done;}).length+'/'+items.length));
  sec.append(addRowForm('item-'+l.id,'Ajouter un article','Ajouter un article à la liste','Ajouter',function(v){addItem(l,v);}));
  var fv=favsArr();
  var fbox=el('div',{style:'margin-top:12px'});
  fbox.append(el('div',{class:'sect-h',style:'margin-bottom:4px'},el('span',{class:'sub',text:'Favoris'}),
    fv.length?el('button',{class:'link',type:'button',onclick:function(){editFavs=!editFavs;render();},text:editFavs?'Terminer':'Modifier'}):null));
  if(fv.length){
    fbox.append(el('div',{class:'favs'},fv.map(function(f){
      if(editFavs) return el('span',{class:'etag'},f.label,el('button',{class:'ibtn',type:'button','aria-label':'Retirer des favoris : '+f.label,onclick:function(){remove('favs',f.id);},text:'×'}));
      var has=items.some(function(x){return !x.done&&String(x.label).toLowerCase()===String(f.label).toLowerCase();});
      return el('button',{class:'fav',type:'button','aria-disabled':has?'true':null,'aria-label':'Ajouter '+f.label,onclick:function(){addItem(l,f.label);},text:'+ '+f.label});
    })));
  } else fbox.append(el('p',{class:'sub2',text:'Aucun favori. Touche l’étoile à côté d’un article pour l’ajouter ici.'}));
  sec.append(fbox);

  if(!items.length){
    sec.append(el('div',{class:'empty',style:'margin-top:12px'},el('span',{text:'La liste est vide. Ajoute un article ci-dessus ou touche un favori.'})));
  } else {
    var ordered=items.filter(function(x){return !x.done;}).concat(items.filter(function(x){return x.done;}));
    sec.append(el('div',{class:'card items',style:'margin-top:12px'},ordered.map(function(it){
      var fav=!!favOf(it.label);
      return el('div',{class:'row'+(it.done?' is-done':'')},
        el('button',{class:'chk',type:'button','aria-pressed':it.done?'true':'false','aria-label':(it.done?'Remettre dans la liste : ':'Trouvé : ')+it.label,onclick:function(){toggleItem(it,l);}},el('i')),
        el('span',{class:'ttl',text:it.label}),
        el('button',{class:'ibtn',type:'button','aria-pressed':fav?'true':'false','aria-label':(fav?'Retirer des favoris : ':'Ajouter aux favoris : ')+it.label,style:fav?'color:var(--warn)':null,onclick:function(){toggleFav(it.label);},text:fav?'★':'☆'}),
        el('button',{class:'ibtn',type:'button','aria-label':'Retirer '+it.label,onclick:function(){remove('items',it.id);},text:'×'}));
    })));
  }
  out.push(sec);

  var mail='mailto:?subject='+encodeURIComponent('Liste de courses : '+l.title)+'&body='+encodeURIComponent(listText(l));
  out.push(el('section',null,sectH('Partager la liste'),el('div',{class:'shareb'},
    el('button',{class:'btn small',type:'button',onclick:function(){copyText(listText(l));},text:'Copier la liste'}),
    dl?el('button',{class:'btn small',type:'button',onclick:function(){saveList(l);},text:'Enregistrer en .txt'}):null,
    el('a',{class:'link',href:mail,target:'_blank',rel:'noopener',text:'Ouvrir dans ma messagerie'})),
    el('p',{class:'sub2',style:'margin-top:6px',text:'L’impression directe n’est pas possible depuis la page : copie la liste ou enregistre-la, puis imprime-la depuis une autre appli.'})));
  return out;
}

function openManagerPick(l){
  openSheet('Qui gère cette liste ?',function(close){
    var who=memberSelect('l-mgr',validMember(l.manager),true);
    var form=el('form',{class:'f'},el('div',{class:'ttl',text:l.title}),field('Responsable des courses','l-mgr',who),
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'})));
    form.addEventListener('submit',function(e){
      e.preventDefault(); put('lists',l.id,Object.assign({},state.lists[l.id],{manager:who.value})); close();
    });
    return form;
  });
}

function openListForm(l,opts){
  opts=opts||{}; var src=opts.copyFrom||null;
  var cur=l?Object.assign({},l):{title:src?src.title:'',date:src?nextListDate(src):addDays(today(),3),repeat:src?(src.repeat||''):''};
  openSheet(l?'Modifier la liste':(src?'Réutiliser la liste':'Nouvelle liste'),function(close){
    var title=el('input',{type:'text',id:'l-title',autocomplete:'off',value:cur.title,placeholder:'Ex. Supermarché du samedi'});
    var date=el('input',{type:'date',id:'l-date',value:cur.date||''});
    var rep=el('select',{id:'l-rep'},REPEATS.map(function(r){return el('option',{value:r[0],text:r[1]});}));
    rep.value=cur.repeat||'';
    var priv=el('input',{type:'checkbox',id:'l-priv'});
    var privF=(!l&&canPrivate())?el('label',{class:'check'},priv,'Liste privée : visible par moi seul'):null;
    var err=el('div',{class:'err',role:'alert'});
    var form=el('form',{class:'f'},field('Magasin ou nom de la liste','l-title',title),field('Jour des courses prévu','l-date',date),
      field('Répétition','l-rep',rep),
      el('p',{class:'sub2',text:'Avec une répétition, la liste suivante est créée avec les mêmes articles dès que les courses sont terminées.'}),
      privF,err,
      el('div',{class:'actions'},el('button',{class:'btn primary',type:'submit',text:'Enregistrer'}),
        l?confirmDelete('Supprimer',function(){
          itemsOf(l.id).forEach(function(it){remove('items',it.id);}); remove('lists',l.id); courseOpen=null; close();}):null));
    form.addEventListener('submit',function(e){
      e.preventDefault();
      var n=title.value.trim(); if(!n){err.textContent='Donne un nom à la liste.';title.focus();return;}
      if(l){
        put('lists',l.id,Object.assign({},state.lists[l.id],{title:n,date:date.value,repeat:rep.value}));
      } else {
        var isP=!!privF&&priv.checked, id=uid(isP?'pv_l':'l');
        put('lists',id,{title:n,date:date.value,repeat:rep.value,status:'prep',manager:'',createdAt:Date.now()});
        if(src) itemsOf(src.id).forEach(function(it,i){
          put('items',uid(isP?'pv_i':'i')+i,{listId:id,label:it.label,done:false,order:Date.now()+i});
        });
        courseOpen=id;
      }
      close();
    });
    return form;
  });
}


/* ---------- qui es-tu, réglages ---------- */
function openWho(cb){
  openSheet('Qui es-tu ?',function(close){
    var ms=members();
    if(!ms.length) return el('div',{class:'f'},el('p',{class:'sub2',text:'Ajoute d’abord les membres de la famille dans Organiser, rubrique Planifier.'}));
    return el('div',{class:'f'},
      el('p',{class:'sub2',text:'Ce choix reste propre à toi. Il sert pour « Je prends », ton résumé du matin et tes rappels.'}),
      el('div',{class:'chips'},ms.map(function(m){
        return el('button',{class:'chip',type:'button',onclick:function(){ savePrefs({memberId:m.id}); close(); if(cb) cb(); }},avatar(m),el('span',{class:'n',text:m.name}));
      })));
  });
}
function exportIcs(){
  if(!dl){ toast('L’export de fichier n’est pas disponible ici.'); return; }
  var r=buildIcs();
  if(!r.count){ toast('Rien à exporter : active le résumé du matin, ou ajoute une heure à tes tâches.'); return; }
  dl.save({filename:'planning-familial.ics',data:r.text}).then(function(){
    toast('Fichier enregistré. Ouvre-le pour l’ajouter à ton calendrier.');
  },function(e){ if(!e||e.code!=='declined') toast('Enregistrement impossible ici.'); });
}

/* ---------- navigation et affichage ---------- */
var TABS=[['aujourdhui','Aujourd’hui'],['semaine','Semaine'],['bilan','Bilan'],['organiser','Organiser'],['courses','Courses']];
var ROUTES={aujourdhui:1,semaine:1,bilan:1,organiser:1,'organiser-agenda':1,'organiser-valise':1,courses:1};
function route(){
  var h=(location.hash||'').slice(1);
  if(h==='agenda') h='organiser-agenda'; if(h==='taches') h='organiser';
  return ROUTES[h]?h:'aujourdhui';
}
var tabsEl=document.getElementById('tabs'), viewEl=document.getElementById('view'), bannerEl=document.getElementById('banner'), dateEl=document.getElementById('today-label');
TABS.forEach(function(v){
  tabsEl.append(el('button',{type:'button','data-v':v[0],text:v[1],onclick:function(){
    if(v[0]==='courses'){ courseOpen=null; }
    var target=v[0]==='organiser'?lastOrg:v[0];
    if(location.hash.slice(1)===target) render(); else location.hash=target;
  }}));
});
document.getElementById('settings-btn').addEventListener('click',openSettings);
var rq=0;
function render(){ if(rq) return; rq=requestAnimationFrame(function(){rq=0;draw();}); }
function draw(){
  var r=route(); if(r.indexOf('organiser')===0) lastOrg=r;
  var curTab=r.indexOf('organiser')===0?'organiser':r;
  tabsEl.querySelectorAll('button').forEach(function(b){ if(b.getAttribute('data-v')===curTab) b.setAttribute('aria-current','page'); else b.removeAttribute('aria-current'); });
  dateEl.textContent=cap(fLong.format(new Date()));
  var nodes;
  try{
    if(mode==='loading') nodes=[el('div',{class:'empty'},el('span',{text:'Chargement du planning…'}))];
    else if(r==='aujourdhui') nodes=viewToday();
    else if(r==='semaine') nodes=viewWeek();
    else if(r==='bilan') nodes=viewBilan();
    else if(r==='courses') nodes=viewCourses();
    else nodes=viewOrganiser(r.slice(10));
  }catch(e){
    if(window.console&&console.error) console.error(e);
    nodes=[el('div',{class:'empty'},el('b',{text:'Affichage impossible'}),el('span',{text:'Une erreur est survenue en affichant cet écran. Recharge la page.'}))];
  }
  var ae=document.activeElement, keep=null;
  if(ae&&ae.id&&viewEl.contains(ae)&&(ae.tagName==='INPUT'||ae.tagName==='TEXTAREA')) keep={id:ae.id,v:ae.value,s:ae.selectionStart,e:ae.selectionEnd};
  viewEl.replaceChildren.apply(viewEl,nodes);
  if(keep){
    var n=document.getElementById(keep.id);
    if(n){ n.value=keep.v; try{ n.focus(); n.setSelectionRange(keep.s,keep.e); }catch(e2){} }
  }
  var msg='';
  if(mode==='local') msg='Mode local : rien n’est partagé ni conservé. Ouvre la page avec ton compte pour synchroniser le planning avec la famille.';
  else if(slow) msg='Les données tardent à arriver. Ce que tu vois peut ne pas être à jour.';
  bannerEl.textContent=msg; bannerEl.hidden=!msg;
}
window.addEventListener('hashchange',function(){ window.scrollTo(0,0); render(); });


/* ---------- réglages ---------- */
var session=null;
function browserDownloads(){
  return {save:function(o){
    return new Promise(function(res,rej){
      try{
        var b=new Blob([o.data],{type:o.type||'text/plain;charset=utf-8'}), a=document.createElement('a');
        a.href=URL.createObjectURL(b); a.download=o.filename; document.body.append(a); a.click();
        setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); },1500); res();
      }catch(e){ rej(e); }
    });
  }};
}
function pushSection(){
  var box=el('div',{class:'field'}), vapid=(window.FAM_CONFIG&&window.FAM_CONFIG.VAPID_PUBLIC_KEY)||'';
  function fill(){
    box.replaceChildren(el('span',{class:'lab',text:'Notifications sur cet appareil'}),el('p',{class:'sub2',text:'Vérification…'}));
    window.FamPush.status().then(function(st){
      var kids=[el('span',{class:'lab',text:'Notifications sur cet appareil'})];
      function act(label,fn,primary){
        var b=el('button',{class:'btn small'+(primary?' primary':''),type:'button',text:label});
        b.addEventListener('click',function(){ b.disabled=true; fn().then(fill,function(e){ b.disabled=false; toast((e&&e.message)||'Impossible pour le moment.'); }); });
        return b;
      }
      if(!vapid) kids.push(el('p',{class:'sub2',text:'Les notifications ne sont pas encore configurées : la clé publique est absente de config.js (étape 6 du guide).'}));
      else if(st==='unsupported') kids.push(el('p',{class:'sub2',text:'Ce navigateur ne gère pas les notifications.'}));
      else if(st==='needs-install') kids.push(el('p',{class:'sub2',text:'Sur iPhone et iPad, ajoute d’abord l’appli à l’écran d’accueil (bouton Partager, puis « Sur l’écran d’accueil »). Ouvre-la depuis son icône et reviens ici.'}));
      else if(st==='denied') kids.push(el('p',{class:'sub2',text:'Les notifications sont bloquées pour ce site. Autorise-les dans les réglages de l’appareil, puis reviens ici.'}));
      else if(st==='off') kids.push(el('p',{class:'sub2',text:'Reçois le résumé du matin et les rappels sur cet appareil, même quand l’appli est fermée.'}),
        el('div',{class:'actions'},act('Activer sur cet appareil',function(){ return window.FamPush.enable(session,vapid); },true)));
      else kids.push(el('p',{class:'sub2',text:'Activées sur cet appareil.'}),
        el('div',{class:'actions'},
          act('Envoyer un test',function(){ return window.FamPush.test(session).then(function(){ toast('Test envoyé. Il arrive dans quelques secondes.'); }); }),
          act('Désactiver',function(){ return window.FamPush.disable(session); })));
      box.replaceChildren.apply(box,kids);
    });
  }
  fill(); return box;
}
function householdSection(){
  var box=el('div',{class:'field'}), out=el('div',{class:'sub2'});
  var b=el('button',{class:'btn small',type:'button',text:'Inviter quelqu’un'});
  b.addEventListener('click',function(){
    b.disabled=true;
    session.newInvite().then(function(code){
      b.disabled=false;
      var txt=String(code);
      var cp=el('button',{class:'btn small',type:'button',text:'Copier',onclick:function(){
        if(navigator.clipboard&&navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(function(){toast('Code copié.');},function(){toast('Copie impossible : recopie le code à la main.');});
        else toast('Copie impossible : recopie le code à la main.');
      }});
      out.replaceChildren(el('div',{style:'font-size:20px;font-weight:600;letter-spacing:.08em;margin:6px 0',text:txt}),
        el('div',{text:'Valable 48 heures, utilisable une seule fois. La personne ouvre l’appli, se connecte avec son e-mail, puis choisit « Quelqu’un t’a invité ».'}),cp);
    },function(e){ b.disabled=false; toast(window.FamBoot.frError(e)); });
  });
  var cnt=el('p',{class:'sub2'});
  session.accountCount().then(function(n){ cnt.textContent=n+' compte'+(n>1?'s':'')+' dans le foyer. Les enfants n’ont pas besoin de compte : ajoute-les comme membres dans Organiser.'; },function(){});
  box.append(el('span',{class:'lab',text:'Foyer'}),cnt,el('div',{class:'actions'},b),out);
  return box;
}
function accountSection(){
  var pw=el('input',{id:'p-pw',type:'password',autocomplete:'new-password',placeholder:'Nouveau mot de passe'});
  var b=el('button',{class:'btn small',type:'button',text:'Enregistrer le mot de passe'});
  b.addEventListener('click',function(){
    if(pw.value.length<8){ toast('8 caractères minimum.'); return; }
    b.disabled=true;
    session.setPassword(pw.value).then(function(){ b.disabled=false; pw.value=''; toast('Mot de passe enregistré.'); },function(e){ b.disabled=false; toast(window.FamBoot.frError(e)); });
  });
  return el('div',{class:'field'},el('span',{class:'lab',text:'Compte'}),
    el('p',{class:'sub2',text:'Connecté en tant que '+session.email+'. Un mot de passe (8 caractères minimum) évite de redemander un lien par e-mail, surtout sur iPhone.'}),
    pw,el('div',{class:'actions'},b,el('button',{class:'btn small',type:'button',text:'Se déconnecter',onclick:function(){ session.signOut(); }})));
}
function dataSection(){
  var file=el('input',{type:'file',id:'p-file',accept:'application/json,.json',hidden:true}), info=el('p',{class:'sub2'}), go=el('div',{class:'actions'});
  file.addEventListener('change',function(){
    var f=file.files&&file.files[0]; if(!f) return;
    f.text().then(function(txt){
      var o; try{ o=JSON.parse(txt); }catch(e){ o=null; }
      var cols=o&&o.collections&&typeof o.collections==='object'?o.collections:null;
      if(!cols||o.format!=='planning-familial-export'){ info.textContent='Ce fichier n’est pas une sauvegarde du planning.'; go.replaceChildren(); return; }
      var pick={}, n=0; COLS.forEach(function(c){ if(cols[c]&&typeof cols[c]==='object'){ pick[c]=cols[c]; n+=Object.keys(cols[c]).length; } });
      info.textContent=n+' éléments trouvés. Ceux qui existent déjà seront remplacés par ceux du fichier.';
      go.replaceChildren(el('button',{class:'btn small primary',type:'button',text:'Importer',onclick:function(){
        info.textContent='Import en cours…';
        session.db.importShared(pick).then(function(k){ info.textContent=k+' éléments importés.'; go.replaceChildren(); },function(e){ info.textContent='Import impossible : '+window.FamBoot.frError(e); });
      }}));
    });
  });
  return el('div',{class:'field'},el('span',{class:'lab',text:'Données'}),
    el('div',{class:'actions'},
      el('button',{class:'btn small',type:'button',text:'Télécharger une sauvegarde',onclick:function(){
        var o={format:'planning-familial-export',version:1,exportedAt:new Date().toISOString(),collections:session.db.exportShared(COLS)};
        dl.save({filename:'planning-familial-'+today()+'.json',data:JSON.stringify(o,null,1),type:'application/json'}).then(function(){toast('Sauvegarde enregistrée.');},function(){toast('Enregistrement impossible.');});
      }}),
      el('button',{class:'btn small',type:'button',text:'Importer une sauvegarde',onclick:function(){ file.click(); }})),
    file,info,go,
    el('p',{class:'sub2',text:'La sauvegarde contient le planning partagé. Tes tâches et listes privées n’y sont pas.'}));
}
function openSettings(){
  openSheet('Réglages',function(close){
    var ms=members(), whoBox=el('div',{class:'chips'});
    function mark(){
      whoBox.querySelectorAll('button').forEach(function(b){
        var on=b.getAttribute('data-id')===prefs.memberId;
        b.setAttribute('aria-pressed',on?'true':'false'); b.style.borderColor=on?'var(--accent)':''; b.style.background=on?'var(--accent-soft)':'';
      });
    }
    ms.forEach(function(m){
      whoBox.append(el('button',{class:'chip',type:'button','data-id':m.id,onclick:function(){savePrefs({memberId:m.id});mark();}},avatar(m),el('span',{class:'n',text:m.name})));
    });
    mark();
    function box(id,label,key){
      var i=el('input',{type:'checkbox',id:id}); i.checked=!!prefs[key];
      i.addEventListener('change',function(){var p={};p[key]=i.checked;savePrefs(p);});
      return el('label',{class:'check'},i,label);
    }
    var time=el('input',{type:'time',id:'p-time',value:prefs.morningTime||'07:30'});
    time.addEventListener('change',function(){ if(time.value) savePrefs({morningTime:time.value}); });
    return el('div',{class:'f'},
      el('div',{class:'field'},el('span',{class:'lab',text:'Qui es-tu ?'}),ms.length?whoBox:el('p',{class:'sub2',text:'Aucun membre pour l’instant.'})),
      el('div',{class:'field'},el('span',{class:'lab',text:'Mes notifications (propres à moi)'}),
        box('p-morning','Résumé du matin','morning'),
        field('Heure du résumé','p-time',time),
        box('p-timed','Rappels des tâches qui ont une heure précise','timed'),
        box('p-shop','Rappel la veille des courses non confirmées','shopping')),
      pushSection(),
      householdSection(),
      accountSection(),
      dataSection(),
      el('div',{class:'field'},el('span',{class:'lab',text:'Calendrier'}),
        el('p',{class:'sub2',text:'Si tu préfères une alarme dans l’agenda de ton téléphone, exporte tes rappels.'}),
        el('div',{class:'actions'},el('button',{class:'btn small',type:'button',onclick:exportIcs,text:'Exporter vers mon calendrier (.ics)'}))));
  });
}

/* ---------- démarrage ---------- */
function start(){
  lastDay=today(); render();
  setInterval(function(){ if(today()!==lastDay){lastDay=today();render();} },60000);
  dl=browserDownloads();
  if('serviceWorker' in navigator){
    var reg=function(){ navigator.serviceWorker.register('sw.js').catch(function(){}); };
    if(document.readyState==='complete') reg(); else window.addEventListener('load',reg);
  }
  window.FamBoot.run().then(function(ctx){
    if(!ctx) return;
    session=ctx; myUid=ctx.uid; db=ctx.db;
    var timer=setTimeout(function(){ if(Object.keys(fresh).length<COLS.length){slow=true;render();} },10000);
    COLS.forEach(function(col){
      db.collection(col).onSnapshot(function(snap){
        var o={}; snap.docs.forEach(function(d){o[d.id]=d.data();});
        shared[col]=o; rebuild(col);
        if(mode==='loading') mode='shared';
        if(!snap.metadata.fromCache){ fresh[col]=1; if(Object.keys(fresh).length===COLS.length){clearTimeout(timer);slow=false;} }
        render();
      },function(){ slow=true; render(); });
    });
    db.collection('data/users/'+myUid).onSnapshot(function(snap){
      var m={}, pr=null; PCOLS.forEach(function(c){m[c]={};});
      snap.docs.forEach(function(d){
        if(d.id==='prefs'){ pr=d.data(); return; }
        var i=d.id.indexOf('~'); if(i<1) return;
        var col=d.id.slice(0,i), pid=d.id.slice(i+1);
        if(m[col]) m[col][pid]=d.data();
      });
      mine=m; PCOLS.forEach(rebuild);
      if(pr){ prefs=Object.assign(defaultPrefs(),prefs,pr); try{localStorage.setItem('pf-prefs',JSON.stringify(prefs));}catch(e){} }
      render();
    },function(){ /* données privées indisponibles : le partagé continue de fonctionner */ });
    window.FamPush.sync(ctx);
    render();
  });
}
start();
})();
