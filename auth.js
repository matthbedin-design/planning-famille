/* Démarrage : configuration, connexion, choix du foyer, puis ouverture de la base. */
(function(){
'use strict';

function h(tag,props){
  var n=document.createElement(tag);
  if(props) Object.keys(props).forEach(function(k){
    var v=props[k]; if(v==null||v===false) return;
    if(k==='class') n.className=v;
    else if(k==='text') n.textContent=v;
    else if(k==='value') n.value=v;
    else if(k.slice(0,2)==='on') n.addEventListener(k.slice(2),v);
    else n.setAttribute(k,v===true?'':v);
  });
  for(var i=2;i<arguments.length;i++){
    var kids=[].concat(arguments[i]);
    kids.forEach(function(k){ if(k==null||k===false) return; n.append(k.nodeType?k:document.createTextNode(String(k))); });
  }
  return n;
}
function gate(){ return document.getElementById('gate'); }
function showGate(nodes){
  var g=gate(); g.replaceChildren.apply(g,nodes); g.hidden=false;
  document.body.classList.add('gated');
}
function hideGate(){ var g=gate(); g.hidden=true; g.replaceChildren(); document.body.classList.remove('gated'); }
function card(title,sub,kids){
  return h('div',{class:'gcard'},h('h1',{text:'Planning familial'}),h('h2',{text:title}),sub?h('p',{class:'sub2',text:sub}):null,kids);
}
function field(id,label,input,hint){
  return h('div',{class:'field'},h('label',{class:'lab','for':id,text:label}),input,hint?h('p',{class:'sub2',text:hint}):null);
}
function msgBox(){ return h('p',{class:'gmsg',role:'status','aria-live':'polite'}); }
function setMsg(box,text,bad){ box.textContent=text||''; box.className='gmsg'+(bad?' bad':''); }
function frError(e){
  var m=String((e&&e.message)||e||'');
  if(/Invalid login credentials/i.test(m)) return 'E-mail ou mot de passe incorrect.';
  if(/rate limit|too many|over_email_send_rate/i.test(m)) return 'Trop de demandes pour le moment. Réessaie dans quelques minutes.';
  if(/Email not confirmed/i.test(m)) return 'Cette adresse n’est pas encore confirmée. Utilise le lien reçu par e-mail.';
  if(/token has expired|invalid.*token|otp/i.test(m)) return 'Code invalide ou expiré.';
  if(/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Pas de connexion à Internet.';
  return m||'Une erreur est survenue.';
}

function configOk(c){
  return c&&typeof c.SUPABASE_URL==='string'&&/^https:\/\/.+\.supabase\.co\/?$/.test(c.SUPABASE_URL)&&typeof c.SUPABASE_KEY==='string'&&c.SUPABASE_KEY.length>20&&c.SUPABASE_KEY.indexOf('COLLE')<0;
}

function run(){
  var cfg=window.FAM_CONFIG;
  if(!configOk(cfg)){
    showGate([card('Configuration manquante','Ouvre le fichier config.js et renseigne l’adresse de ton projet Supabase et sa clé publique. Le guide README.md explique où les trouver.',[])]);
    return Promise.resolve(null);
  }
  if(!window.supabase||!window.supabase.createClient){
    showGate([card('Chargement impossible','Le composant de synchronisation n’a pas pu être chargé. Recharge la page.',[])]);
    return Promise.resolve(null);
  }
  var sb=window.supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});

  return new Promise(function(resolve){
    var started=false;
    function go(session){
      if(started||!session) return; started=true;
      afterLogin(sb,session,cfg).then(resolve);
    }
    sb.auth.onAuthStateChange(function(ev,session){
      if(ev==='SIGNED_OUT'&&started){ location.reload(); return; }
      if(session&&(ev==='SIGNED_IN'||ev==='INITIAL_SESSION')) go(session);
    });
    sb.auth.getSession().then(function(r){
      if(r&&r.data&&r.data.session) go(r.data.session);
      else if(!started) showLogin(sb);
    },function(){ if(!started) showLogin(sb); });
  });
}

/* ---------- connexion ---------- */
function showLogin(sb){
  var email=h('input',{id:'g-email',type:'email',autocomplete:'email',inputmode:'email',placeholder:'toi@exemple.fr'});
  var pass=h('input',{id:'g-pass',type:'password',autocomplete:'current-password',placeholder:'Mot de passe'});
  var code=h('input',{id:'g-code',type:'text',inputmode:'numeric',autocomplete:'one-time-code',placeholder:'Code reçu par e-mail'});
  var msg=msgBox(), codeRow=h('div',{class:'field',hidden:true});
  var bIn=h('button',{class:'btn primary',type:'button',text:'Se connecter'});
  var bLink=h('button',{class:'btn',type:'button',text:'Recevoir un lien par e-mail'});
  var bCode=h('button',{class:'btn small',type:'button',text:'Valider le code'});
  function busy(b){ [bIn,bLink,bCode].forEach(function(x){x.disabled=b;}); }
  function mail(){ var v=email.value.trim(); if(!v||v.indexOf('@')<1){ setMsg(msg,'Saisis ton adresse e-mail.',true); email.focus(); return ''; } return v; }
  bIn.addEventListener('click',function(){
    var m=mail(); if(!m) return;
    if(!pass.value){ setMsg(msg,'Saisis ton mot de passe, ou demande un lien par e-mail.',true); pass.focus(); return; }
    busy(true); setMsg(msg,'Connexion…');
    sb.auth.signInWithPassword({email:m,password:pass.value}).then(function(r){
      busy(false); if(r.error) setMsg(msg,frError(r.error),true);
    },function(e){ busy(false); setMsg(msg,frError(e),true); });
  });
  bLink.addEventListener('click',function(){
    var m=mail(); if(!m) return;
    busy(true); setMsg(msg,'Envoi…');
    sb.auth.signInWithOtp({email:m,options:{emailRedirectTo:location.origin+location.pathname,shouldCreateUser:true}}).then(function(r){
      busy(false);
      if(r.error){ setMsg(msg,frError(r.error),true); return; }
      setMsg(msg,'C’est envoyé. Ouvre le lien reçu par e-mail. Si le message contient un code, saisis-le ci-dessous.');
      codeRow.hidden=false;
    },function(e){ busy(false); setMsg(msg,frError(e),true); });
  });
  bCode.addEventListener('click',function(){
    var m=mail(); if(!m) return; var t=code.value.replace(/\s+/g,''); if(!t){ code.focus(); return; }
    busy(true);
    sb.auth.verifyOtp({email:m,token:t,type:'email'}).then(function(r){
      busy(false); if(r.error) setMsg(msg,frError(r.error),true);
    },function(e){ busy(false); setMsg(msg,frError(e),true); });
  });
  codeRow.append(h('label',{class:'lab','for':'g-code',text:'Code'}),code,h('div',{class:'actions'},bCode));
  showGate([card('Connexion','Connecte-toi pour retrouver le planning de ta famille.',[
    field('g-email','Adresse e-mail',email),
    field('g-pass','Mot de passe (si tu en as un)',pass),
    h('div',{class:'actions'},bIn),
    h('div',{class:'gsep',text:'ou'}),
    h('div',{class:'actions'},bLink),
    codeRow,
    msg,
    h('p',{class:'sub2',text:'Première fois ? Demande un lien par e-mail. Ensuite, tu pourras définir un mot de passe dans Réglages : c’est plus pratique sur un téléphone.'})
  ])]);
}

/* ---------- choix du foyer ---------- */
function afterLogin(sb,session,cfg){
  var user=session.user;
  var hkey='pf-household-'+user.id, known=null;
  try{ known=localStorage.getItem(hkey); }catch(e){}
  return sb.from('fam_accounts').select('household').maybeSingle().then(function(r){
    if(r.error) throw r.error;
    if(r.data&&r.data.household) return r.data.household;
    return chooseHousehold(sb);
  }).then(function(household){
    try{ localStorage.setItem(hkey,household); }catch(e){}
    return open(sb,user,household);
  },function(e){
    if(known&&!navigator.onLine) return open(sb,user,known);   // hors connexion : on ouvre la dernière copie
    var offline=!navigator.onLine;
    showGate([card(offline?'Pas de connexion':'Impossible d’ouvrir le planning',
      offline?'Reconnecte-toi à Internet puis recharge la page.':frError(e)+' Vérifie que le script SQL du dossier supabase a bien été exécuté.',
      [h('div',{class:'actions'},h('button',{class:'btn primary',type:'button',text:'Réessayer',onclick:function(){location.reload();}}),
        h('button',{class:'btn',type:'button',text:'Se déconnecter',onclick:function(){sb.auth.signOut().then(function(){location.reload();});}}))])]);
    return new Promise(function(){});
  });
}
function chooseHousehold(sb){
  return new Promise(function(resolve){
    var name=h('input',{id:'g-name',type:'text',value:'Notre famille',maxlength:'60'});
    var code=h('input',{id:'g-join',type:'text',autocapitalize:'characters',autocomplete:'off',placeholder:'XXXX-XXXX-XXXX'});
    var m1=msgBox(), m2=msgBox();
    var bNew=h('button',{class:'btn primary',type:'button',text:'Créer le foyer'});
    var bJoin=h('button',{class:'btn primary',type:'button',text:'Rejoindre'});
    bNew.addEventListener('click',function(){
      bNew.disabled=true; setMsg(m1,'Création…');
      sb.rpc('fam_create_household',{p_name:name.value.trim()||'Notre famille'}).then(function(r){
        if(r.error){ bNew.disabled=false; setMsg(m1,frError(r.error),true); return; }
        hideGate(); resolve(r.data);
      },function(e){ bNew.disabled=false; setMsg(m1,frError(e),true); });
    });
    bJoin.addEventListener('click',function(){
      var c=code.value.trim(); if(!c){ code.focus(); return; }
      bJoin.disabled=true; setMsg(m2,'Vérification…');
      sb.rpc('fam_join',{p_code:c}).then(function(r){
        if(r.error){ bJoin.disabled=false; setMsg(m2,frError(r.error),true); return; }
        hideGate(); resolve(r.data);
      },function(e){ bJoin.disabled=false; setMsg(m2,frError(e),true); });
    });
    showGate([
      card('Ton foyer','Un foyer regroupe les personnes qui partagent le même planning.',[
        h('h3',{text:'Tu es le premier à l’utiliser'}),
        field('g-name','Nom du foyer',name),
        h('div',{class:'actions'},bNew),m1,
        h('div',{class:'gsep',text:'ou'}),
        h('h3',{text:'Quelqu’un t’a invité'}),
        field('g-join','Code d’invitation',code,'Le code se génère dans Réglages, sur l’appareil de la personne qui a créé le foyer. Il est valable 48 heures.'),
        h('div',{class:'actions'},bJoin),m2,
        h('div',{class:'actions'},h('button',{class:'link',type:'button',text:'Se déconnecter',onclick:function(){sb.auth.signOut().then(function(){location.reload();});}}))
      ])]);
  });
}

/* ---------- ouverture de la base ---------- */
function open(sb,user,household){
  var db=window.FamDb.create(sb,household,user.id);
  hideGate();
  var ctx={
    sb:sb, db:db, uid:user.id, email:user.email||'', household:household,
    signOut:function(){ db.clearLocal(); return sb.auth.signOut().then(function(){ location.reload(); }); },
    setPassword:function(pw){ return sb.auth.updateUser({password:pw}).then(function(r){ if(r.error) throw r.error; }); },
    newInvite:function(){ return sb.rpc('fam_new_invite').then(function(r){ if(r.error) throw r.error; return r.data; }); },
    accountCount:function(){ return sb.from('fam_accounts').select('user_id',{count:'exact',head:true}).then(function(r){ return r.count||0; }); }
  };
  db.start().catch(function(){});   // hors connexion, la page s'ouvre avec la dernière copie
  return Promise.resolve(ctx);
}

window.FamBoot={run:run,frError:frError};
})();
