/* R2e pilot: publish a physical session through one transactional RPC. */
(function(root){
'use strict';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function validate(d){
 if(!d||!uuid(d.club)||!uuid(d.team)||!Array.isArray(d.players)||!d.players.length||d.players.length>100||d.players.some(p=>!uuid(p))||new Set(d.players).size!==d.players.length)throw Error('Vælg cloudklub, hold og spillere');
 if(typeof d.title!=='string'||!d.title.trim()||d.title.length>200||typeof d.content!=='string'||d.content.length>10000||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Number.isInteger(d.minutes)||d.minutes<1||d.minutes>1440||!(d.start===''||/^\d{2}:\d{2}$/.test(d.start)))throw Error('Ugyldige træningsfelter');
 if(!Array.isArray(d.exercises)||!d.exercises.length||d.exercises.length>100)throw Error('Angiv mindst én øvelse (maks. 100)');
 const groups=[];
 for(const e of d.exercises){
 if(!e||!/^([A-Z]+)(\d*)$/.test(e.code)||typeof e.name!=='string'||!e.name.trim()||e.name.length>200)throw Error('Ugyldig øvelse');
 for(const [key,max] of Object.entries({load:200,sets:200,reps:200,dose:2000,note:10000}))if(typeof(e[key]??'')!=='string'||(e[key]??'').length>max)throw Error('For langt øvelsesfelt: '+key);
 const prefix=e.code.replace(/\d+$/,'');let g=groups.at(-1);if(!g||g.prefix!==prefix){if(groups.some(x=>x.prefix===prefix))throw Error('Ugyldig gruppering');groups.push(g={prefix,items:[]});}g.items.push(e);
 }
 for(const g of groups){if(g.items.length===1?g.items[0].code!==g.prefix:g.items.some((e,i)=>e.code!==g.prefix+(i+1)))throw Error('Ugyldige supersetlabels');}
 return groups;
}
function trainingPayload(d){
 const groups=validate(d);
 const {exercises,...metadata}=d;
 return {...metadata,players:[...d.players].sort(),groups};
}

async function publish(d,rpc,requestId){
 if(!uuid(requestId))throw Error('Ugyldigt ID for publicering');
 const payload=trainingPayload(d);
 const hasMedia=payload.groups.some(group=>group.items.some(e=>e.youtubeId||e.imageBase64));
 const result=await rpc(hasMedia?'pitchcore_publish_strength_with_media':'pitchcore_publish_strength_atomic',{
  p_request_id:requestId,p_payload:payload
 });
 if(!uuid(result?.sid)||result.count!==d.players.length)throw Error('Uventet publiceringssvar');
 return {sid:result.sid,count:result.count};
}

async function prepareRequest(d,storage,cryptoApi){
 const bytes=new TextEncoder().encode(JSON.stringify(trainingPayload(d)));
 if(bytes.length>3900000)throw Error('Programmet fylder for meget. Fjern et eller flere billeder.');
 const hash=await cryptoApi.subtle.digest('SHA-256',bytes);
 const fingerprint=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
 const key='pitchcore-strength-publish-r2e:'+fingerprint;
 const previous=storage.getItem(key);
 const requestId=previous??cryptoApi.randomUUID();
 if(!uuid(requestId))throw Error('Et gemt publiceringsforsøg har et ugyldigt ID');
 if(previous===null)storage.setItem(key,requestId);
 return {requestId,complete(){storage.removeItem(key);}};
}

async function rpcRequest(endpoint,key,token,name,args){
 const response=await fetch(endpoint+'/rest/v1/rpc/'+name,{
  method:'POST',
  headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json'},
  body:JSON.stringify(args),cache:'no-store',credentials:'omit',redirect:'error',
  signal:AbortSignal.timeout(15000)
 });
 if(response.ok)return response.json();
 const detail=await response.json().catch(()=>null);
 const error=Error((typeof detail?.message==='string'?detail.message+' · ':'')+'HTTP '+response.status);
 error.status=response.status;
 throw error;
}

async function adminTargets(rpc,reader,kind,club,teams,team,token){
 const teamList=kind==='teams';
 try{
  const args=teamList?{p_club:club}:{p_club:club,p_team:team};
  const rows=await rpc(teamList?'pitchcore_player_admin_teams':'pitchcore_player_admin_roster',args,token);
  if(!Array.isArray(rows))throw Error('Ugyldig spiller- eller holdliste.');
  const result=new Map();
  for(const row of rows){
   const id=teamList?row.id:row.player_id;
   const name=teamList?row.name:row.player_name;
   if(!uuid(id)||typeof name!=='string'||(teamList&&row.club_id!==club))throw Error('Ugyldig spiller- eller holdliste.');
   result.set(id,teamList?{id,name,club_id:club}:{id,name});
  }
  return [...result.values()];
 }catch(error){
  if(error.status!==403&&error.status!==404)throw error;
  return teamList?reader.teams(club,token):reader.players(club,teams,team,token);
 }
}

function attach(form,readStrength){
 const host=document.createElement('section');host.className='card';form.append(host);
 const status=document.createElement('p');status.className='muted';
 status.setAttribute('role','status');
 const button=(label,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn alt';b.textContent=label;b.onclick=fn;return b;};
 const msg=t=>status.textContent=t;
 const endpoint='https://rtmypqeunxsibtgxiuuc.supabase.co',key='sb_publishable_bJG4XMwNAcekbQ1VilMemw_bAKSgkuX';
 const token=()=>{
  if(document.documentElement.dataset.elasticoAuth!=='verified')throw Error('Login kræves');
  const current=JSON.parse(sessionStorage.getItem('elastico-dev-web-session-v1')||'null');
  if(!current?.access_token||current.expiresAt<=Date.now())throw Error('Session udløbet');
  return current.access_token;
 };
 const reader=root.PitchCoreRecoveryRoster.createReader({url:endpoint,key});
 const rpc=(name,args,access)=>rpcRequest(endpoint,key,access,name,args);
 const picker=document.createElement('div');picker.hidden=true;picker.className='formrow';
 const select=(label)=>{
  const field=document.createElement('label');
  field.className='field';
  field.append(document.createTextNode(label));
  const select=document.createElement('select');
  field.append(select);picker.append(field);
  return select;
 };
 const clubSelect=select('Cloudklub'),teamSelect=select('Hold');
 const selection=document.createElement('fieldset');selection.hidden=true;
 const heading=document.createElement('legend');heading.textContent='Vælg spillere';
 const choices=document.createElement('div');
 selection.append(heading,choices);
 let clubs=[],teams=[],boxes=[],loadId=0,pending=null,pendingToken=null,submitting=false,complete=false;
 const shared=root.ElasticoCloudRoster;
 const rememberTarget=()=>{
  const club=clubs.find(item=>item.id===clubSelect.value);
  const team=teams.find(item=>item.id===teamSelect.value);
  shared?.setTarget(club,team);
 };
 const active=id=>form.isConnected&&id===loadId;
 const fill=(element,rows,placeholder)=>{
  element.replaceChildren(new Option(placeholder,''));
  for(const row of rows)element.add(new Option(row.name,row.id));
 };
 function controls(){
  const locked=submitting||!!pending;
  start.disabled=locked;clubSelect.disabled=locked;teamSelect.disabled=locked||!teams.length;
  for(const [box] of boxes)box.disabled=locked;
  send.disabled=submitting||complete||(!pending&&!boxes.some(([box])=>box.checked));
 }
 async function loadClubs(preferred=shared?.getTarget()){
  const id=++loadId;
  picker.hidden=true;teamSelect.replaceChildren();
  clubs=[];teams=[];boxes=[];choices.replaceChildren();selection.hidden=true;controls();start.disabled=true;
  msg('Henter klubber…');
  try{
   const data=await reader.clubs(token());
   if(!active(id))return;
   clubs=data;
   fill(clubSelect,clubs,'Vælg klub');picker.hidden=false;
   start.textContent='Opdatér klubber';
   if(clubs.some(club=>club.id===preferred?.clubId)){
    clubSelect.value=preferred.clubId;
    await loadTeams(preferred.teamId);
    return;
   }
   if(preferred?.clubId)shared?.setTarget(null);
   msg(clubs.length?'Vælg klub og hold.':'Ingen klubber tilgængelige.');
  }catch(error){if(active(id))msg(error.message);}
  finally{if(active(id))controls();}
 }
 async function loadTeams(preferredTeam=""){
  const id=++loadId;
  const club=clubSelect.value;
  teams=[];boxes=[];complete=false;
  fill(teamSelect,[],'Vælg hold');choices.replaceChildren();selection.hidden=true;controls();
  if(shared?.getTarget()?.clubId!==club)rememberTarget();
  if(!club){msg('Vælg klub og hold.');return;}
  msg('Henter hold…');
  try{
   const data=await adminTargets(rpc,reader,'teams',club,[],null,token());
   if(!active(id))return;
   teams=data;fill(teamSelect,teams,'Vælg hold');
   if(teams.some(team=>team.id===preferredTeam)){
    teamSelect.value=preferredTeam;
    await loadPlayers();
    return;
   }
   rememberTarget();
   msg(teams.length?'Vælg hold.':'Ingen hold i klubben.');
  }catch(error){if(active(id))msg(error.message);}
  finally{if(active(id))controls();}
 }
 async function loadPlayers(){
  const id=++loadId;
  const club=clubSelect.value,team=teamSelect.value;
  boxes=[];complete=false;choices.replaceChildren();selection.hidden=true;controls();
  rememberTarget();
  if(!team){msg('Vælg hold.');return;}
  msg('Henter spillere…');
  try{
   const players=await adminTargets(rpc,reader,'players',club,teams,team,token());
   if(!active(id))return;
   for(const player of players){
    const label=document.createElement('label');
    label.style.display='block';
    const box=document.createElement('input');
    box.type='checkbox';box.style.width='auto';
    box.onchange=()=>{complete=false;controls();};
    label.append(box,document.createTextNode(' '+player.name));
    choices.append(label);boxes.push([box,player.id]);
   }
   selection.hidden=!boxes.length;
   msg(boxes.length?'Vælg de spillere, der skal modtage passet.':'Ingen spillere på holdet.');
  }catch(error){if(active(id))msg(error.message);}
  finally{if(active(id))controls();}
 }
 async function sendTraining(){
  if(send.disabled)return;
  let d=pending;
  try{
   if(!d){
    if(!form.reportValidity())return;
    d={
     club:clubSelect.value,team:teamSelect.value,
     players:boxes.filter(([box])=>box.checked).map(([,id])=>id),
     title:form.elements.title.value.trim(),date:form.elements.date.value,
     start:form.elements.startTime.value,minutes:Number(form.elements.minutes.value),
     content:form.elements.content.value,
     exercises:root.PitchCoreExerciseMedia.read(form,readStrength(form))
    };
    validate(d);
   }
  }catch(error){msg(error.message);return;}
  if(!pending&&!confirm('Publicér et fysisk træningspas til '+d.players.length+' spiller(e)?'))return;
  submitting=true;controls();msg('Publicerer træningspas…');
  try{
   const initial=token();
   if(pending&&pendingToken!==initial)throw Error('Log ind igen, og genskab det samme pas og spillervalg for at genoptage forsøget.');
   const request=await prepareRequest(d,sessionStorage,crypto);
   if(!form.isConnected||token()!==initial)throw Error('Session eller editor ændret');
   pending=d;pendingToken=initial;
   const result=await publish(d,(name,args)=>rpc(name,args,initial),request.requestId);
   pending=null;complete=true;
   send.textContent='Publicér træningspas';
   msg('Publiceret til '+result.count+' spiller(e) og gemt til '+d.date+'. Pas-ID: '+result.sid);
   root.PitchCoreCoachFeedback?.refreshCalendar();
   try{request.complete();}catch{msg('Publiceret. Pas-ID: '+result.sid+' · Forsøgs-ID kunne ikke ryddes.');}
  }catch(error){
   // A definite validation/access rejection can be fixed by changing the selection.
   if([400,401,403,404,422].includes(error.status))pending=null;
   if(pending)send.textContent='Prøv samme publicering igen';
   else send.textContent='Publicér træningspas';
   msg(pending?'Publiceringen kunne ikke bekræftes. Brug Prøv samme publicering igen. '+error.message:error.message);
  }finally{submitting=false;controls();}
 }
 const start=button('Publicér fysisk træning til cloudspillere',()=>loadClubs());
 const send=button('Publicér træningspas',sendTraining);
 clubSelect.onchange=()=>loadTeams();teamSelect.onchange=loadPlayers;
 host.append(start,picker,selection,send,status);
 controls();
 const preferred=shared?.getTarget();
 if(preferred?.clubId)loadClubs(preferred);
}
root.PitchCoreStrengthPublish=Object.freeze({validate,publish,prepareRequest,attach});
})(globalThis);
