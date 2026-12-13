(function(root){
  'use strict';
  const base='https://rtmypqeunxsibtgxiuuc.supabase.co/rest/v1/';
  const key='sb_publishable_bJG4XMwNAcekbQ1VilMemw_bAKSgkuX';
  const labels={done:'Udført',skipped:'Ikke udført',unanswered:'Ubesvaret'};
  const uuid=value=>typeof value==='string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

  async function byIds(read,table,columns,field,ids,extra={}){
    const unique=[...new Set(ids)], rows=[];
    for(let offset=0;offset<unique.length;offset+=40){
      const filter='in.('+unique.slice(offset,offset+40).join(',')+')';
      rows.push(...await read(table,{select:columns,[field]:filter,order:field,...extra}));
    }
    return rows;
  }

  async function loadCalendar(dates,read){
    if(!dates.length)return [];
    if(dates.length>7||!dates.every(date=>/^\d{4}-\d{2}-\d{2}$/.test(date))){
      throw Error('Ugyldige kalenderdatoer');
    }
    const assignments=await read('training_player_assignments',{
      select:'id,session_id,assigned_date',assigned_date:'in.('+dates.join(',')+')',
      status:'eq.published',order:'id'
    });
    if(!assignments.every(a=>uuid(a.id)&&uuid(a.session_id)&&dates.includes(a.assigned_date))){
      throw Error('Ugyldige kalendertildelinger');
    }
    const sessions=await byIds(read,'training_sessions','id,title','id',
      assignments.map(a=>a.session_id),{access_category:'eq.physical'});
    const titles=new Map(sessions.filter(s=>uuid(s.id)&&typeof s.title==='string').map(s=>[s.id,s.title]));
    const entries=new Map();
    for(const a of assignments){
      if(!titles.has(a.session_id))continue;
      const key=a.assigned_date+'|'+a.session_id;
      if(!entries.has(key))entries.set(key,{
        date:a.assigned_date,id:a.session_id,title:titles.get(a.session_id)
      });
    }
    return [...entries.values()].sort((a,b)=>a.title.localeCompare(b.title,'da')||a.id.localeCompare(b.id));
  }

  function formatTrainingDose(e){
   const clean=v=>typeof v==='string'?v.trim():'';
   const load=clean(e.load_text),sets=clean(e.sets_text),reps=clean(e.reps_text);
   const count=sets&&reps?sets+' × '+reps:sets?'Sæt: '+sets:reps?'Gentagelser: '+reps:'';
   const parts=[load,count].filter(Boolean);
   const norm=v=>v.toLowerCase().replace(/\s+/g,'').replace(/×/g,'x');
   const seen=new Set(parts.map(norm));
   for(const extra of clean(e.dosage_text).split(/\s*·\s*/).filter(Boolean)){
    const key=norm(extra);if(!seen.has(key)){parts.push(extra);seen.add(key);}
   }
   return parts.join(' · ');
  }

  async function load(date,read){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Ugyldig træningsdato');
    const assignments=await read('training_player_assignments',{
      select:'id,session_id,player_id',assigned_date:'eq.'+date,status:'eq.published',order:'id'
    });
    if(!assignments.every(a=>uuid(a.id)&&uuid(a.session_id)&&uuid(a.player_id))){
      throw Error('Ugyldige tildelinger');
    }
    const [sessions,players]=await Promise.all([
      byIds(read,'training_sessions','id,title,description','id',assignments.map(a=>a.session_id),{access_category:'eq.physical'}),
      byIds(read,'players','id,name','id',assignments.map(a=>a.player_id))
    ]);
    const visible=new Set(sessions.map(s=>s.id));
    const selected=assignments.filter(a=>visible.has(a.session_id));
    const [exercises,feedback,comments]=await Promise.all([
      byIds(read,'training_session_exercises','id,session_id,label,name,load_text,sets_text,reps_text,dosage_text,instructions','session_id',[...visible],{order:'session_id,id'}),
      byIds(read,'training_exercise_feedback','assignment_id,exercise_id,status','assignment_id',selected.map(a=>a.id),{
        order:'assignment_id,exercise_id'
      }),
      byIds(read,'training_exercise_comments','assignment_id,exercise_id,comment_text','assignment_id',
        selected.map(a=>a.id),{order:'assignment_id,exercise_id'})
    ]);
    const names=new Map(players.map(p=>[p.id,p.name]));
    const statuses=new Map();
    for(const entry of feedback){
      const pair=entry.assignment_id+'|'+entry.exercise_id;
      if(!['done','skipped'].includes(entry.status)||statuses.has(pair))throw Error('Ugyldig spillerfeedback');
      statuses.set(pair,entry.status);
    }
    const exerciseComments=new Map();
    for(const entry of comments){
      const pair=entry.assignment_id+'|'+entry.exercise_id;
      if(typeof entry.comment_text!=='string'||exerciseComments.has(pair))throw Error('Ugyldige træningskommentarer');
      exerciseComments.set(pair,entry.comment_text);
    }
    return sessions.map(session=>{
      const assigned=selected.filter(a=>a.session_id===session.id);
      if(new Set(assigned.map(a=>a.player_id)).size!==assigned.length)throw Error('Dubleret spillertildeling');
      const plan=exercises.filter(e=>e.session_id===session.id)
        .sort((a,b)=>(a.label||'').localeCompare(b.label||'','da',{numeric:true}))
        .map(e=>({...e,counts:{done:0,skipped:0,unanswered:0}}));
      const players=assigned.map(a=>({
        name:names.get(a.player_id)||'Spillernavn utilgængeligt',
        exercises:plan.map(e=>{
          const status=statuses.get(a.id+'|'+e.id)||'unanswered';
          e.counts[status]++;
          return {label:e.label,name:e.name,status:labels[status],comment:exerciseComments.get(a.id+'|'+e.id)||''};
        })
      }));
      return {
        id:session.id,
        title:session.title,
        description:session.description,
        players,
        exercises:plan.map(e=>({label:e.label,name:e.name,counts:e.counts,dose:formatTrainingDose(e),instructions:e.instructions}))
      };
    });
  }

  function token(){
    if(document.documentElement.dataset.elasticoAuth!=='verified')throw Error('Log ind igen');
    const session=JSON.parse(sessionStorage.getItem('elastico-dev-web-session-v1')||'null');
    if(!session?.access_token||session.expiresAt<=Date.now())throw Error('Sessionen er udløbet');
    return session.access_token;
  }

  async function readCloud(access,signal,table,params){
      const rows=[];
      for(let offset=0;offset<10000;offset+=100){
        if(token()!==access)throw Error('Sessionen er ændret');
        const options=new URLSearchParams(params);
        const response=await fetch(base+table+'?'+options,{
          headers:{apikey:key,Authorization:'Bearer '+access,Range:`${offset}-${offset+99}`,'Range-Unit':'items'},
          cache:'no-store',credentials:'omit',redirect:'error',
          signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])
        });
        if(!response.ok)throw Error('HTTP '+response.status);
        const batch=await response.json();
        if(!Array.isArray(batch)||batch.length>100)throw Error('Ugyldigt cloud-svar');
        rows.push(...batch);
        if(batch.length<100)return rows;
      }
      throw Error('For mange cloudrækker');
    }

  let calendarRequest;
  async function refreshCalendar(){
    calendarRequest?.abort();
    const slots=[...document.querySelectorAll('[data-cloud-calendar-date]')];
    const message=document.getElementById('cloud-calendar-message');
    for(const slot of slots)slot.replaceChildren();
    if(message)message.textContent='';
    if(!slots.length||document.documentElement.dataset.elasticoAuth!=='verified')return;
    const controller=new AbortController();
    calendarRequest=controller;
    try{
      const access=token();
      if(message)message.textContent='Henter publicerede træningspas…';
      const dates=slots.map(slot=>slot.dataset.cloudCalendarDate);
      const entries=await loadCalendar(dates,(table,params)=>readCloud(access,controller.signal,table,params));
      if(controller.signal.aborted||token()!==access)return;
      if(message)message.textContent='';
      const byDate=new Map(slots.map(slot=>[slot.dataset.cloudCalendarDate,slot]));
      for(const entry of entries){
        const button=document.createElement('button');
        button.type='button';
        button.className='ew-event';
        button.textContent=entry.title;
        button.onclick=()=>open(entry.date,entry.id);
        byDate.get(entry.date)?.append(button);
      }
    }catch(error){
      if(!controller.signal.aborted&&message)message.textContent='Kunne ikke hente publicerede træningspas. '+error.message;
    }
  }

  function open(date,sessionId=null){
    if(document.getElementById('pc229-dialog'))return;
    let access;
    try{access=token();}catch(error){alert(error.message);return;}
    const dialog=document.createElement('dialog');
    dialog.id='pc229-dialog';
    dialog.className='card obs-dialog';
    const add=(parent,tag,text,cls)=>{
      const element=document.createElement(tag);
      element.textContent=text;
      if(cls)element.className=cls;
      parent.append(element);
      return element;
    };
    const heading=add(dialog,'h2','Spillerfeedback');
    add(dialog,'small','R2j-dev','muted');
    const dateField=add(dialog,'label','Dato','field');
    const dateInput=add(dateField,'input','');
    dateInput.type='date';
    dateInput.value=date;
    dateInput.required=true;
    const status=add(dialog,'p','','muted');
    status.setAttribute('role','status');
    const content=add(dialog,'div','');
    const actions=add(dialog,'div','','actions');
    const refresh=add(actions,'button','Vis igen','btn alt');
    const close=add(actions,'button','Luk','btn alt');
    close.onclick=()=>dialog.close();
    const controller=new AbortController();
    const observer=new MutationObserver(()=>{
      if(document.documentElement.dataset.elasticoAuth!=='verified')dialog.close();
    });
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-elastico-auth']});
    dialog.addEventListener('close',()=>{
      controller.abort();
      observer.disconnect();
      dialog.remove();
    },{once:true});
    document.querySelector('.app').append(dialog);
    dialog.showModal();

    async function callCloud(name,id){
      if(token()!==access)throw Error('Sessionen er ændret');
      const response=await fetch(base+'rpc/'+name,{
        method:'POST',headers:{apikey:key,Authorization:'Bearer '+access,'Content-Type':'application/json'},
        body:JSON.stringify({p_session_id:id}),cache:'no-store',credentials:'omit',redirect:'error',
        signal:AbortSignal.any([controller.signal,AbortSignal.timeout(15000)])
      });
      if(!response.ok)throw Error('HTTP '+response.status);
      return response.json();
    }
    function addArchiveAction(card,session){
      callCloud('pitchcore_can_archive_own_test_strength',session.id).then(allowed=>{
        if(allowed!==true||!card.isConnected||controller.signal.aborted||token()!==access)return;
        const button=add(card,'button','Fjern testpas','btn danger');
        const result=add(card,'p','','muted');
        result.setAttribute('role','status');
        button.type='button';
        button.onclick=async()=>{
          if(!confirm('Fjern “'+session.title+'” fra trænerkalenderen og spillerappen?'))return;
          button.disabled=true;
          try{
            if(await callCloud('pitchcore_archive_own_test_strength',session.id)!==true)throw Error('Uventet svar');
            refreshCalendar();
            if(dialog.open)dialog.close();
          }catch(error){
            result.textContent='Fjernelse kunne ikke bekræftes. '+error.message;
            button.disabled=false;
          }
        };
      }).catch(()=>{});
    }

    async function show(){
      if(!dateInput.reportValidity())return;
      const requestedDate=dateInput.value;
      refresh.disabled=true;
      dateInput.disabled=true;
      heading.textContent='Spillerfeedback · '+requestedDate.split('-').reverse().join('.');
      content.replaceChildren();
      status.textContent='Henter feedback…';
      try{
        const rows=await load(requestedDate,(table,params)=>readCloud(access,controller.signal,table,params));
        const sessions=sessionId&&requestedDate===date?rows.filter(session=>session.id===sessionId):rows;
        if(controller.signal.aborted||token()!==access)return;
        status.textContent=sessions.length?'':'Ingen publicerede fysiske pas på denne dato.';
        for(const session of sessions){
          const card=add(content,'section','','card');
          add(card,'h3',session.title);
          if(session.description)add(card,'p',session.description);
          if(sessionId===session.id&&requestedDate===date)addArchiveAction(card,session);
          add(card,'p',session.players.length===1?'1 tildelt spiller':session.players.length+' tildelte spillere','muted');
          if(session.exercises.length){
            const table=add(card,'table','','coach-feedback-counts');
            table.setAttribute('aria-label','Svar pr. øvelse i '+session.title);
            const columns=add(add(table,'thead',''),'tr','');
            for(const title of ['Øvelse',...Object.values(labels)]){
              add(columns,'th',title).scope='col';
            }
            const body=add(table,'tbody','');
            for(const exercise of session.exercises){
              const row=add(body,'tr','');
              const exerciseCell=add(row,'th',[exercise.label,exercise.name].filter(Boolean).join(' · '));
              exerciseCell.scope='row';
              if(exercise.dose)add(exerciseCell,'div',exercise.dose,'muted');
              if(exercise.instructions)add(exerciseCell,'div',exercise.instructions,'muted');
              for(const status of Object.keys(labels)){
                add(row,'td',String(exercise.counts[status]));
              }
            }
          }else{
            add(card,'p','Ingen øvelser på passet.','muted');
          }

          for(const player of session.players){
            const details=add(card,'details','');
            add(details,'summary',player.name);
            for(const exercise of player.exercises){
              const line=add(details,'p','');
              add(line,'span',[exercise.label,exercise.name].filter(Boolean).join(' · ')+' · ');
              add(line,'strong',exercise.status);
              if(exercise.comment)add(details,'p',exercise.comment,'coach-exercise-comment');
            }
          }
        }
      }catch(error){
        if(!controller.signal.aborted)status.textContent='Kunne ikke hente spillerfeedback. '+error.message;
      }finally{
        refresh.disabled=false;
        dateInput.disabled=false;
      }
    }
    refresh.onclick=show;
    dateInput.addEventListener('change',show);
    show();
  }

  root.PitchCoreCoachFeedback=Object.freeze({load,loadCalendar,open,refreshCalendar});
  if(typeof document!=='undefined'){
    const observer=new MutationObserver(refreshCalendar);
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-elastico-auth']});
    refreshCalendar();
  }
})(globalThis);
