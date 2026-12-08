import {EditorView,keymap} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap} from '@codemirror/commands';
import {json} from '@codemirror/lang-json';
import {python} from '@codemirror/lang-python';
import {html} from '@codemirror/lang-html';
import {syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {slots,type SceneSources} from './flow';
import {tags} from '@lezer/highlight';
const highlight=HighlightStyle.define([
  {tag:[tags.string,tags.attributeValue],color:'var(--string)'},
  {tag:[tags.keyword,tags.tagName,tags.propertyName],color:'var(--keyword)'},
  {tag:[tags.number,tags.bool],color:'var(--number)'}
]);
const call=(window as unknown as {lithPanel:{command:(id:string,arg:unknown)=>Promise<any>}}).lithPanel.command;
const key=document.body.dataset.key!,tool=['commands','timings','stdout'].includes(key)?'bench':'flask';
const slotId=((window as Window & {lithCanvasPaneId?:string}).lithCanvasPaneId??'project-'+key).slice(8);
const isSource=['handler','source','template','base'].includes(key);
const main=document.querySelector('main')!,status=document.querySelector('output')!;
function add<K extends keyof HTMLElementTagNameMap>(tag:K,parent:HTMLElement,text=''){const e=document.createElement(tag);e.textContent=text;parent.append(e);return e}
function button(parent:HTMLElement,label:string,action:()=>Promise<void>){
  const b=add('button',parent,label);b.onclick=async()=>{b.disabled=true;try{await action()}catch(e){status.textContent=String(e)}finally{b.disabled=b===cancelButton&&!active}};return b;
}
let editor:EditorView|undefined, revision:string|null=null,path='',dirty=false,serial=0;
function edit(parent:HTMLElement,file:{text:string;revision:string|null},name:string,line=1){
  editor?.destroy();path=name;revision=file.revision;dirty=false;
  editor=new EditorView({parent,doc:file.text,extensions:[history(),keymap.of([...defaultKeymap,...historyKeymap]),
    name.endsWith('.json')?json():name.endsWith('.html')?html():name.endsWith('.py')?python():[],syntaxHighlighting(highlight),
    EditorView.updateListener.of(u=>{if(u.docChanged){dirty=true;document.body.classList.add('editing');status.textContent='Unsaved changes'}})]});
  const pos=editor.state.doc.line(Math.min(editor.state.doc.lines,Math.max(1,line))).from;
  if(line>1)editor.dispatch({selection:{anchor:pos},effects:EditorView.scrollIntoView(pos)});
}
async function save(){
  if(!editor||(!dirty&&revision!==null))return;
  const snippet=editor.state.doc.toString();
  const text=before+snippet.replace(/\n/g,newline)+after;
  const result=await call('project.save',{path,text,revision});revision=result.revision;dirty=snippet!==editor.state.doc.toString();
  status.textContent=dirty?'Unsaved changes':'Saved '+path;
  document.body.classList.toggle('editing',dirty);
  if(isSource)await call('project.refresh',null);
}
let request:HTMLTextAreaElement,routePath:HTMLInputElement,method:HTMLSelectElement,active=false,pendingRequest:RequestSpec|undefined;
type RequestSpec={path:string;method:string;[key:string]:unknown};
let cancelButton:HTMLButtonElement|undefined;
let cancelTimer=0;
function setRunning(running:boolean){
  active=running;
  clearTimeout(cancelTimer);
  if(!cancelButton)return;
  cancelButton.disabled=true;
  if(running)cancelTimer=window.setTimeout(()=>{
    if(active&&cancelButton)cancelButton.disabled=false;
  },1200);
}
async function run(discover=false,saveConfiguration=true){
  const spec:RequestSpec|null=tool==='flask'&&!discover?{...JSON.parse(request.value||'{}'),method:method.value,path:routePath.value}:null;
  await runRequest(spec,saveConfiguration);
}
async function runRequest(spec:RequestSpec|null,saveConfiguration=false){
  if(active)return;
  setRunning(true);
  try{
    if(saveConfiguration)await save();
    await call('project.start',{tool,request:spec});await watch();
  }finally{await finishRun()}
}
async function finishRun(){
  setRunning(false);
  const next=pendingRequest;
  pendingRequest=undefined;
  if(next)await runRequest(next);
}
function watchStartedRun(){
  if(active)return;
  setRunning(true);
  void watch().finally(finishRun).catch(e=>{status.textContent=String(e)});
}
type MeasurePane={id:string;width:number;text:string};
function measureScene(panes:MeasurePane[]){
  const host=add('div',document.body);
  host.className='source-measure';
  const editors=panes.map(pane=>{
    const frame=add('div',host);
    frame.style.width='max-content';
    return new EditorView({parent:frame,doc:pane.text,extensions:[]});
  });
  // DOM height is measured with the same font, tab width and wrapping as the
  // visible editor. Allow for the canvas header, file toolbar and bottom padding.
  const heights=Object.fromEntries(panes.map((pane,i)=>[
    pane.id,{height:Math.ceil(editors[i].contentDOM.getBoundingClientRect().height)+76,width:Math.ceil(editors[i].contentDOM.getBoundingClientRect().width)+40}
  ]));
  for(const view of editors)view.destroy();
  host.remove();
  return heights;
}
async function watch(){
  status.textContent='Running…';
  for(;;){
    const reply=await call('project.poll',tool==='flask'?{tool}:tool);
    if(reply.measure)await call('project.present',{ticket:reply.ticket,heights:measureScene(reply.measure)});
    if(reply.done){status.textContent=reply.error||'Finished';return}
    await new Promise(resolve=>setTimeout(resolve,reply.received?0:tool==='flask'?8:100));
  }
}
let before='',after='',newline='\n';
let loadedRange='';
let currentFiles:any[]=[],selectedFile='',sourceBody:HTMLElement,sourceSelect:HTMLSelectElement;
async function loadSource(index:number,sources?:SceneSources){
  const f=currentFiles[index];if(!f)return;
  if(dirty){sourceSelect.value=selectedFile;throw Error('Save your changes before switching files.')}
  sourceSelect.value=selectedFile;
  const seq=++serial, file=sources?.[f.path]??await call('project.file',f.path);
  if(seq!==serial||dirty)return;
  const range=f.end?f.line+':'+f.end:'file';
  if(editor&&selectedFile===f.path+'#'+f.line&&revision===file.revision&&loadedRange===range){sourceSelect.value=selectedFile;return;}
  const lines:string[]=file.text.match(/[^\n]*\n|[^\n]+$/g)??[];
  const snippet=f.end?lines.slice(f.line-1,f.end).join(''):undefined;
  const stale=snippet!==undefined&&snippet.replace(/\r\n/g,'\n')!==f.snippet;
  before=snippet!==undefined&&!stale?lines.slice(0,f.line-1).join(''):'';
  after=snippet!==undefined&&!stale?lines.slice(f.end).join(''):'';
  newline=file.text.includes('\r\n')?'\r\n':'\n';
  loadedRange=range;selectedFile=f.path+'#'+f.line;sourceSelect.value=selectedFile;
  sourceBody.replaceChildren();
  edit(sourceBody,{...file,text:stale?file.text:snippet??file.text},f.path,stale?f.line:1);
  status.textContent=stale?'Source changed on disk. Showing the current file.':'';
}
let pendingPreview:HTMLElement|undefined;
function showResponse(result:any){
  pendingPreview?.remove();pendingPreview=undefined;
  const preview=document.createElement('section');
  preview.className='response-content';
  const meta=add('details',preview);meta.className='response-meta';add('summary',meta,result.status+' · Headers');
  add('pre',meta,result.headers.map(([k,v]:string[])=>k+': '+v).join('\n'));
  if(result.truncated)add('small',preview,'Preview limited to 96 KiB');
  if(result.mime==='text/html'){
    const frame=add('iframe',preview);frame.setAttribute('sandbox','');frame.title='Flask response';
    preview.classList.add('response-pending');
    pendingPreview=preview;
    frame.addEventListener('load',()=>{
      if(pendingPreview!==preview)return;
      pendingPreview=undefined;
      // Moving an attached iframe through replaceChildren reloads its document.
      for(const child of Array.from(main.children))if(child!==preview)child.remove();
      preview.classList.remove('response-pending');
    },{once:true});
    frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>:root{color-scheme:dark}body{color:#eee;background:transparent;font:16px Georgia,serif;margin:16px}h1{font-size:22px}</style>'+result.body;
    main.append(preview);
    return;
  }
  let text=result.body;
  if(result.mime==='application/json'){
    try{
      const value=JSON.parse(result.body);
      if(Array.isArray(value.columns)&&Array.isArray(value.rows)){
        const table=add('table',preview),head=add('tr',table);
        for(const column of value.columns)add('th',head,String(column));
        for(const row of value.rows){const tr=add('tr',table);for(const cell of row)add('td',tr,String(cell))}
        text=value.sql??'';
      }else text=JSON.stringify(value,null,2);
    }catch{/* Display the raw body if it is incomplete. */}
  }
  if(text)add('pre',preview,text);
  main.replaceChildren(preview);
}
function render(result:any){
  if(!result)return;
  if(key==='request'){
    const spec=result.pick??result.request;
    const {path:nextPath,method:nextMethod='GET',...options}=spec??{};
    const nextOptions=JSON.stringify(options,null,2);
    if(result.refresh){
      // A source save must not replace an independently edited request.
      let currentOptions;
      try{currentOptions=JSON.stringify(JSON.parse(request.value||'{}'),null,2)}catch{return}
      if(routePath.value!==nextPath||method.value!==nextMethod||currentOptions!==nextOptions)return;
    }else if(spec){
      routePath.value=nextPath;method.value=nextMethod;request.value=nextOptions;
    }
    if(result.pick){
      pendingRequest=undefined;
      if(typeof nextPath==='string'&&nextPath.includes('<')){
        status.textContent='Fill in the path parameters, then send the request.';
      }
    }
    if((result.autoRun||result.refresh)&&typeof nextPath==='string'&&nextMethod==='GET'&&!nextPath.includes('<')){
      const next={...options,path:nextPath,method:nextMethod};
      if(active){pendingRequest=next;return}
      void runRequest(next).catch(e=>{status.textContent=String(e)});
    }
    return;
  }
  if(key==='commands')return;
  if(isSource){
    if(!result.files)return;
    const next=result.scoped?result.files:slots(result.files).find(s=>s.id===slotId)?.files??[];
    // A fresh trace can arrive while a workspace file read is in flight.
    serial++;
    currentFiles=next;sourceSelect.classList.toggle('single',currentFiles.length===1);
    sourceSelect.replaceChildren();
    for(const f of currentFiles){const opt=add('option',sourceSelect,f.name?f.path+' · '+f.name:f.path);opt.value=f.path+'#'+f.line}
    if(dirty&&selectedFile){if(!currentFiles.some(f=>f.path+'#'+f.line===selectedFile))add('option',sourceSelect,selectedFile).value=selectedFile;sourceSelect.value=selectedFile;return}
    if(!currentFiles.length&&!dirty){editor?.destroy();editor=undefined;selectedFile='';sourceBody.textContent='No '+key+' file was observed for this request.'}
    if(currentFiles.length){
      const selectedIndex=currentFiles.findIndex(f=>f.path+'#'+f.line===selectedFile);
      const expectedRead=serial+1;
      void loadSource(Math.max(0,selectedIndex),result.sources).catch(e=>{
        if(serial!==expectedRead)return;
        if(selectedIndex<0){
          editor?.destroy();editor=undefined;selectedFile='';
          sourceBody.textContent='';
        }
        status.textContent=String(e);
      });
    }
    return;
  }
  if(key==='response'&&!result.status)return;
  if(key==='routes'&&main.dataset.signature===JSON.stringify(result.routes)){
    for(const b of main.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.dataset.path===result.request?.path));return;
  }
  if(key==='response'){
    const signature=JSON.stringify([result.status,result.body,result.headers,result.mime,result.truncated]);
    if(main.dataset.signature!==signature){main.dataset.signature=signature;showResponse(result)}
    return;
  }
  main.replaceChildren();
  if(key==='routes'){
    main.dataset.signature=JSON.stringify(result.routes);
    for(const r of result.routes){
      const ordinary=r.methods.filter((m:string)=>!['HEAD','OPTIONS'].includes(m));
      const methods=ordinary.length?ordinary:r.methods;
      const verb=methods.includes('GET')?'GET':methods[0];
      const addRoute=(label:string,path:string,index?:number,parent=main)=>{
        const b=button(parent,label,async()=>{
          for(const route of main.querySelectorAll('button'))route.setAttribute('aria-pressed',String(route===b));
          await call('project.pick',{run:true,path:r.path,method:verb,exampleIndex:index});
        });
        b.dataset.path=path;
        b.setAttribute('aria-pressed',String(path===result.request?.path));
      };
      addRoute(methods.join(', ')+'   '+r.path,r.examples?.[0]?.path??r.path);
      if(r.examples?.length>1){
        const menu=add('details',main);
        add('summary',menu,'Examples');
        for(const example of r.examples)addRoute(example.path,example.path,example.index,menu);
      }
    }
    return;
  }
  for(const row of result){
    const block=add('section',main);add('strong',block,row.name);
    if(key==='timings'){
      const metric=add('span',block,row.median.toFixed(2));metric.className='metric';add('small',metric,' ms median');
      const chart=add('div',block);chart.className='samples';const max=Math.max(...result.flatMap((r:any)=>r.milliseconds));
      for(const [index,n] of row.milliseconds.entries()){const bar=add('i',chart);bar.style.height=Math.max(2,28*n/max)+'px';bar.title='Sample '+(index+1)+' · '+n.toFixed(3)+' ms'}
      const detail=add('details',block);add('summary',detail,row.milliseconds.length+' samples');add('pre',detail,row.milliseconds.map((n:number)=>n.toFixed(3)).join('  ')+' ms');
    }else{
      const match=row.hashes.length===1&&result[0].hashes.length===1&&row.hashes[0]===result[0].hashes[0];
      add('small',block,row.hashes.length!==1?'Output varied between runs':match?'Output matches first case':'Output differs from first case');
      add('pre',block,row.output);
    }
  }
}
let received=false;
async function boot(){
  const controls=key==='commands'||key==='request';
  const initial=(window as Window & {lithInitialPanelUpdate?:unknown}).lithInitialPanelUpdate;
  const data=controls?await call('project.boot',tool):{last:initial??await (isSource?call('project.sourceSnapshot',slotId):call('project.snapshot',tool))};
  if(isSource){
    const toolbar=add('div',main);toolbar.className='source-toolbar';
    sourceSelect=add('select',toolbar);sourceSelect.setAttribute('aria-label','Source file');sourceSelect.onchange=()=>{void loadSource(sourceSelect.selectedIndex).catch(e=>{status.textContent=String(e)})};
    button(toolbar,'Save',save).className='save-source';sourceBody=add('div',main);sourceBody.className='source-body';

  }
  if(key==='request'||key==='commands'){
    if(tool==='flask'){
      const line=add('div',main);line.className='request-line';method=add('select',line);method.setAttribute('aria-label','HTTP method');
      for(const m of ['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS','TRACE','CONNECT'])add('option',method,m);
      routePath=add('input',line);routePath.setAttribute('aria-label','Request path');routePath.value='/';
      const options=add('details',main);add('summary',options,'Request options');
      request=add('textarea',options);request.setAttribute('aria-label','Request options JSON');request.value='{}';
      button(main,'Discover routes',()=>run(true));
    }
    button(main,tool==='bench'?'Run benchmarks':'Send request',()=>run()).className='primary';
    cancelButton=button(main,'Cancel',async()=>{pendingRequest=undefined;if(active)await call('project.cancel',tool)});
    cancelButton.className='cancel';cancelButton.disabled=true;
    if(tool==='bench'){
      const listing=add('section',main);listing.className='case-list';
      function listCases(text:string){listing.replaceChildren();try{const cfg=JSON.parse(text);
        for(const [name,argv] of Object.entries(cfg.cases??{})){add('strong',listing,name);add('code',listing,(argv as string[]).join(' '))}
      }catch{/* The configuration editor retains incomplete drafts. */}}
      listCases(data.config.text);main.addEventListener('focusout',()=>{if(editor)listCases(editor.state.doc.toString())});
    }
    const details=add('details',main);details.open=tool==='bench'&&data.config.revision===null;add('summary',details,data.config.path);
    edit(details,data.config,data.config.path);button(details,'Save configuration',save);
    if(key==='request'&&!data.running&&!data.last&&data.config.revision!==null){
      try{
        const initial=JSON.parse(data.config.text).initialRequest;
        if(initial?.method==='GET'&&typeof initial.path==='string')render({pick:initial,autoRun:true});
        else void run(true,false).catch(e=>{status.textContent=String(e)});
      }catch(e){status.textContent=String(e)}
    }
    if(data.running)watchStartedRun();
  }
  if(!received)render(data.last);
}
let ready=false,queued:any;
window.addEventListener('lith-panel-update',event=>{received=true;queued=(event as CustomEvent).detail;if(ready)render(queued)});
boot().then(()=>{ready=true;if(received)render(queued)}).catch(e=>{status.textContent=String(e)});
