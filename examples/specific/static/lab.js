const app=document.querySelector('#app'),mode=location.pathname.split('/').pop();
const el=(tag,text,parent=app)=>{const e=document.createElement(tag);e.textContent=text;parent.append(e);return e};
app.replaceChildren();el('small','FIELD COLLECTION');el('h1',({benchmark:'Benchmark bench',query:'Query lens',routes:'Route desk'})[mode]);
const button=(title,action,parent)=>{const b=el('button',title,parent);b.onclick=action;return b};
function editor(label,initial,parent=app){const l=el('label',label,parent),e=el('textarea','',l);e.value=sessionStorage.getItem(label)??initial;e.oninput=()=>sessionStorage.setItem(label,e.value);return e}
if(mode==='benchmark'){
 const input=editor('Input factory','() => Array.from({length:4096}, (_,i)=>i % 17)');
 const box=el('div','');box.className='split';const drafts=[];
 function add(label,src){drafts.push(editor(label,src,el('section','',box)))}
 add('Baseline','return items.filter(n => n > 8).length;');add('Candidate 1','let hits = 0;\nfor (const n of items) if (n > 8) hits++;\nreturn hits;');
 button('Add candidate',()=>add('Candidate '+drafts.length,drafts[0].value));
 const go=button('Run comparison',run),out=el('div','');
 function run(){go.disabled=true;out.textContent='Measuring…';const worker=new Worker('/static/bench.js');const finish=()=>{worker.terminate();clearTimeout(timer);go.disabled=false};const timer=setTimeout(()=>{finish();out.textContent='Timed out. Check your implementation and run again.'},5000);
 worker.onerror=e=>{finish();out.textContent=e.message};worker.onmessage=({data})=>{finish();out.replaceChildren();if(data.error){out.textContent=data.error;return}el('h2','Median time per call',out);const t=el('table','',out),head=el('tr','',t);for(const x of ['Version','Time','Result','Relative time'])el('th',x,head);
 const max=Math.max(...data.rows.map(r=>r.us));data.rows.forEach((r,i)=>{let row=el('tr','',t);el('td',i?'Candidate '+i:'Baseline',row);el('td',r.us.toFixed(2)+' µs',row);const matches=r.result===data.rows[0].result;el('td',(matches?'':'Mismatch · ')+(r.result??'undefined'),row);if(!matches)row.className='bad';let cell=el('td','',row),bar=el('span','',cell);bar.className='bar';bar.style.width=100*r.us/max+'%';cell.title=(r.us/data.rows[0].us).toFixed(2)+'× baseline'})};worker.postMessage({sources:drafts.map(d=>d.value),input:input.value})}run()
}
if(mode==='query'){
 const spec=editor('Query object',JSON.stringify({select:['name','quantity'],family:'Igneous',order:'quantity'},null,2));spec.rows=8;el('h2','Generated SQL');const sql=el('pre',''),result=el('div','');let generation=0;
 async function refresh(){const seq=++generation;try{const d=await(await fetch('/api/query?q='+encodeURIComponent(spec.value))).json();if(seq!==generation)return;result.replaceChildren();if(d.error){sql.textContent=d.error;return}sql.textContent=d.sql+'\nParameters '+JSON.stringify(d.parameters);el('h2',d.rows.length+' rows',result);const t=el('table','',result),h=el('tr','',t);d.columns.forEach(c=>el('th',c,h));for(const row of d.rows){const tr=el('tr','',t);row.forEach(v=>el('td',v,tr))}}catch(e){if(seq===generation)sql.textContent=String(e)}}
 spec.addEventListener('input',refresh);refresh()
}
if(mode==='routes'){
 const routes=await(await fetch('/api/routes')).json(),pick=el('select','');pick.setAttribute('aria-label','Route');routes.forEach(r=>el('option',r.path,pick));const controls=el('div',''),visible=new Set(['Route','Model','Template']);
 for(const layer of [...visible]){const l=el('label','',controls),c=el('input','',l);c.type='checkbox';c.checked=true;l.append(layer);c.onchange=()=>{c.checked?visible.add(layer):visible.delete(layer);render()}}
 const preview=el('iframe','');preview.title='Selected Flask route';const listing=el('div','');
 function render(){const route=routes[pick.selectedIndex];if(preview.getAttribute('src')!==route.path)preview.src=route.path;listing.replaceChildren();for(const item of route.layers.filter(i=>visible.has(i.layer))){el('h2',item.layer+' / '+item.file,listing);el('pre',item.source,listing)}}pick.onchange=render;render()
}
