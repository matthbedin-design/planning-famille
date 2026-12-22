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
  function isSkipped(t,d,part){var x=S().days[dayKey(t,d,part)]; return !!(x&&x.skipped);}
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
        if(isSkipped(t,d,p)) return;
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
    dayKey:dayKey, titleOf:titleOf, validMember:validMember, effAssignee:effAssignee, isSkipped:isSkipped, isDone:isDone, stepsDoneOf:stepsDoneOf, onCall:onCall,
    sortOcc:sortOcc, occRaw:occRaw, occ:occ, pausedOcc:pausedOcc, privOcc:privOcc, nextOcc:nextOcc, nextOccOn:nextOccOn,
    courseRemindersFor:courseRemindersFor, summaryLines:summaryLines
  };
}
