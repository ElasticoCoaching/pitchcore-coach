(function(root){
  'use strict';

  function splitCells(source,separator){
    const records=[];
    let cells=[], field='', quoted=false, endedQuote=false;
    const finishCell=()=>{cells.push(field.trim());field='';endedQuote=false;};
    const finishRow=()=>{finishCell();records.push(cells);cells=[];};
    for(let i=0;i<source.length;i++){
      const c=source[i];
      if(c==='"'&&quoted&&source[i+1]==='"'){field+='"';i++;continue;}
      if(c==='"'&&quoted){quoted=false;endedQuote=true;continue;}
      if(quoted){field+=c;continue;}
      if(c==='\n'){finishRow();continue;}
      if(c===separator){finishCell();continue;}
      if(c==='"'&&!field&&!endedQuote){quoted=true;continue;}
      if(endedQuote&&c!==' ')throw Error('Ugyldige anførselstegn ved række '+(records.length+1));
      field+=c;
    }
    if(quoted)throw Error('Uafsluttet celle ved række '+(records.length+1));
    if(cells.length||field||endedQuote)finishRow();
    return records.map((cells,index)=>({cells,line:index+1})).filter(row=>row.cells.some(Boolean));
  }

  function separatorFrom(source){
    const counts=new Map([['\t',0],[';',0],[',',0]]);
    let quoted=false;
    for(const c of source){
      if(c==='"')quoted=!quoted;
      if(quoted)continue;
      if(c==='\n'&&[...counts.values()].some(Boolean))break;
      if(counts.has(c))counts.set(c,counts.get(c)+1);
    }
    if(counts.get('\t'))return '\t';
    return counts.get(';')>=counts.get(',')?';':',';
  }

  function parse(text){
    if(typeof text!=='string'||text.length>200000)throw Error('Importér højst 200.000 tegn');
    const source=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
    const records=splitCells(source,separatorFrom(source));
    const first=records[0]?.cells.map(cell=>cell.toLowerCase());
    if(first&&['øvelse','øvelsesnavn','exercise'].includes(first[0])&&['dosering','dosis','dose'].includes(first[1])){
      records.shift();
    }
    if(!records.length||records.length>100)throw Error('Indsæt 1–100 øvelser');
    return records.map(({cells,line})=>{
      const [name,dose,note='']=cells;
      if(cells.length<2||cells.slice(3).some(Boolean)||!name||!dose){
        throw Error('Række '+line+': brug Øvelse, Dosering og evt. Instruktion');
      }
      if(name.length>160||dose.length>160||note.length>1000){
        throw Error('Række '+line+': øvelse, dosering eller instruktion er for lang');
      }
      return {name,dose,note};
    });
  }

  function bind(form,list,renderRow,renumber){
    const input=form.querySelector('[data-strength-import-text]');
    const file=form.querySelector('[data-strength-import-file]');
    const status=form.querySelector('[data-strength-import-status]');
    const preview=form.querySelector('[data-strength-import-preview]');
    const apply=form.querySelector('[data-strength-import-apply]');
    let rows;
    function inspect(showErrors){
      rows=null;
      preview.replaceChildren();
      status.textContent='';
      try{
        const parsed=parse(input.value);
        if(list.children.length+parsed.length>100)throw Error('Passet kan højst have 100 øvelser');
        for(const row of parsed){
          const li=document.createElement('li');
          li.textContent=[row.name,row.dose,row.note].filter(Boolean).join(' · ');
          preview.append(li);
        }
        rows=parsed;
        status.textContent=rows.length+' øvelser klar til indsættelse.';
      }catch(error){
        if(showErrors)status.textContent=error.message;
      }
      apply.disabled=!rows;
    }
    input.addEventListener('input',()=>inspect(false));
    form.querySelector('[data-strength-import-check]').onclick=()=>inspect(true);
    file.addEventListener('change',async()=>{
      const selected=file.files[0];
      if(!selected)return;
      file.value='';
      try{
        if(selected.size>500000)throw Error('CSV-filen må højst fylde 500 KB');
        input.value=await selected.text();
        inspect(true);
      }catch(error){status.textContent=error.message;}
    });
    apply.onclick=()=>{
      inspect(true);
      if(!rows)return;
      list.insertAdjacentHTML('beforeend',rows.map(row=>renderRow(row)).join(''));
      renumber();
      const count=rows.length;
      input.value='';
      inspect(false);
      status.textContent=count+' øvelser tilføjet til passet.';
    };
  }
  root.PitchCoreStrengthImport=Object.freeze({parse,bind});
})(globalThis);
