(function(root){
  'use strict';
  const images=new WeakMap();

  function youtubeId(input){
    if(!input.trim())return null;
    let url;
    try{url=new URL(input.trim());}catch{throw Error('Indsæt et gyldigt YouTube-link');}
    let id;
    if(url.protocol==='https:'&&!url.username&&!url.password&&!url.port){
      if(url.hostname==='youtu.be')id=url.pathname.split('/')[1];
      if(['youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)){
        const [,kind,slug]=url.pathname.split('/');
        if(kind==='watch')id=url.searchParams.get('v');
        if(['shorts','embed','live'].includes(kind))id=slug;
      }
    }
    if(!/^[A-Za-z0-9_-]{11}$/.test(id||''))throw Error('Indsæt et link til en YouTube-video');
    return id;
  }

  async function jpeg(file){
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||!file.size||file.size>25*1024*1024){
      throw Error('Vælg JPG, PNG eller WebP på op til 25 MB');
    }
    const url=URL.createObjectURL(file);
    try{
      const image=new Image();
      image.src=url;
      await image.decode();
      if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>50000000){
        throw Error('Billedets opløsning er for stor');
      }
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,960/Math.max(image.naturalWidth,image.naturalHeight));
      canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(image,0,0,canvas.width,canvas.height);
      for(const quality of [.82,.68,.52]){
        const data=canvas.toDataURL('image/jpeg',quality).split(',')[1];
        if(data?.startsWith('/9j/')&&data.length<=349528)return data;
      }
      throw Error('Billedet er for stort. Vælg et mindre billede');
    }finally{URL.revokeObjectURL(url);}
  }

  function bind(list){
    list.addEventListener('change',async event=>{
      const input=event.target;
      if(!input.matches('[data-s-image]'))return;
      const row=input.closest('[data-strength-row]');
      const file=input.files[0];
      if(!file)return;
      const state={pending:true};
      const status=row.querySelector('[data-s-image-status]');
      images.set(row,state);
      status.textContent='Forbereder billede…';
      try{
        const data=await jpeg(file);
        if(images.get(row)!==state)return;
        state.data=data;
        status.textContent='Billede klar til publicering';
      }catch(error){
        if(images.get(row)!==state)return;
        state.error=error.message;
        status.textContent=error.message;
      }finally{state.pending=false;input.value='';}
    });
    list.addEventListener('click',event=>{
      const button=event.target.closest('[data-s-image-clear]');
      if(!button)return;
      const row=button.closest('[data-strength-row]');
      images.delete(row);
      row.querySelector('[data-s-image]').value='';
      row.querySelector('[data-s-image-status]').textContent='';
    });
  }

  function read(form,exercises){
    return [...form.querySelectorAll('[data-strength-row]')].map((row,i)=>{
      const state=images.get(row);
      if(state?.pending)throw Error('Vent på billedet ved øvelse '+exercises[i].name);
      if(state?.error)throw Error(state.error+' ved '+exercises[i].name);
      const video=youtubeId(row.querySelector('[data-s-youtube]')?.value||'');
      return {...exercises[i],...(video?{youtubeId:video}:{}),...(state?.data?{imageBase64:state.data}:{})};
    });
  }

  root.PitchCoreExerciseMedia=Object.freeze({youtubeId,bind,read});
})(globalThis);
