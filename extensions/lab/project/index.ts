import {lith,type Json} from '../../../sdk/src/index';
import runner from './runner.py';
import {flow,slots,sceneMeasurements,type SceneHeights,type SceneSources,type TraceFile} from './flow';

type Tool='bench'|'flask';
import layout from './layout.json';
const names={bench:Object.keys(layout.bench),flask:Object.keys(layout.flask)};
const storage=(tool:string)=>lith.workspace.current().directory+'#project/'+tool;
const object=(value?:Json)=>{if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Expected an object');return value};
function toolOf(value:unknown):Tool{if(value!=='bench'&&value!=='flask')throw Error('Unknown tool');return value}
function register(id:string,run:(value?:Json)=>Promise<Json|void>|Json|void){lith.commands.register({id,title:id,palette:false,run})}
// Keep source snapshots out of persisted extension state. Restore fresh
// revisions when opening a saved scene, and share them only with its editors.
const sceneSources=new Map<string,SceneSources>();
let nextTicket=0;
const prepared=new Map<string,{ticket:string;result:any;sources:SceneSources}>();
function publishFlask(slot:string,result:any,sources:SceneSources,heights:SceneHeights={}){
  sceneSources.set(slot,sources);
  lith.storage.set(slot,result);
  lith.storage.set(slot+'#heights',heights);
  flow(result,lith.workspace.current().directory,false,sources,heights);
  lith.panels.update('project-routes',{routes:result.routes,request:result.request});
  lith.panels.update('project-response',{
    status:result.status,body:result.body,mime:result.mime,headers:result.headers,truncated:result.truncated
  });
}
function savedHeights(slot:string){return lith.storage.get<SceneHeights>(slot+'#heights',{});}

async function preloadSources(files:TraceFile[]):Promise<SceneSources>{
  const paths=[...new Set(slots(files).map(slot=>slot.files[0].path))];
  const snapshots:SceneSources=Object.create(null);
  let remaining=256*1024;
  for(let offset=0;offset<paths.length;offset+=8){
    const entries=await Promise.allSettled(paths.slice(offset,offset+8).map(async path=>[path,await lith.files.read(path)] as const));
    for(const entry of entries){
      if(entry.status!=='fulfilled')continue;
      const [path,file]=entry.value;
      const cost=JSON.stringify(file).length*3;
      if(cost>remaining)continue;
      snapshots[path]=file;
      remaining-=cost;
    }
  }
  return snapshots;
}
export function openProject(tool:Tool,arrange=false){
  for(const [key,part] of Object.entries(layout[tool])){
    if(tool==='flask'&&['handler','source','template','base'].includes(key))continue;
    const {title,x,y,width,height,headerColor}=part;
    lith.panels.html({arrange,id:'project-'+key,title,path:'project-'+key+'.html',headerColor,bounds:{x,y,width,height}});
  }
  if(tool==='flask'){const last=lith.storage.get<any>(storage(tool),null);if(last?.files)flow(last,lith.workspace.current().directory,arrange,sceneSources.get(storage(tool)),savedHeights(storage(tool)))}
}
const sample={python:'python3',warmup:1,runs:7,timeoutSeconds:120,cases:{}};
const flaskDefault={python:'.venv/bin/python',app:''};
async function configuration(tool:Tool){
  const path=tool==='bench'?'lith.bench.json':'lith.flask.json';
  try{return {path,...await lith.files.read(path)}}catch(error){
    if((await lith.files.list('')).some(entry=>entry.path===path))throw error;
  }
  const defaults=tool==='bench'?sample:flaskDefault;
  return {path,text:JSON.stringify(defaults,null,2),revision:null};
}
const warm = new Map<string,{id:string;config:string}>();
const retired = new Set<string>();
async function reap(){
  for(const id of retired){
    const reply=await lith.tasks.status(id);
    if(reply.state==='exited')retired.delete(id);
  }
}
async function flaskTask(cfg:Record<string,Json>){
  const slot=storage('flask'),config=JSON.stringify(cfg),previous=warm.get(slot);
  await reap();
  if(previous?.config===config)return previous.id;
  if(previous){
    warm.delete(slot);
    if((await lith.tasks.cancel(previous.id)).state==='running')retired.add(previous.id);
  }
  const id=await lith.tasks.start('/usr/bin/env',[String(cfg.python||'python3'),'-c',runner,'flask-serve',config,'null'],true);
  warm.set(slot,{id,config});return id;
}
register('project.boot',async value=>{const tool=toolOf(value),last=lith.storage.get<any>(storage(tool),null),config=await configuration(tool);
  if(tool==='flask'&&last?.files){
    const slot=storage(tool);
    if(!sceneSources.has(slot))sceneSources.set(slot,await preloadSources(last.files));
    flow(last,lith.workspace.current().directory,false,sceneSources.get(slot),savedHeights(slot));
  }
  return {running:jobs.has(storage(tool)),config,last}});
register('project.file',async value=>await lith.files.read(String(value)));
register('project.save',async value=>{const a=object(value);return await lith.files.write(String(a.path),String(a.text),a.revision===null?null:String(a.revision))});
async function start(tool:Tool,cfg:Record<string,Json>,spec:Json){
  const python=String(cfg.python||'python3');
  const slot=storage(tool);
  if(jobs.has(slot))throw Error('This tool already has a running task');
  const request=JSON.stringify(spec)+'\n';
  const streaming=tool==='flask'&&request.length<=1024;
  let id=streaming?await flaskTask(cfg):await lith.tasks.start('/usr/bin/env',[python,'-c',runner,tool,JSON.stringify(cfg),request]);
  if(streaming){
    try{await lith.tasks.send(id,request)}catch{
      warm.delete(slot);
      if((await lith.tasks.cancel(id)).state==='running')retired.add(id);
      id=await flaskTask(cfg);
      await lith.tasks.send(id,request);
    }
  }
  jobs.set(slot,{id,tail:'',cancel:false,streaming,superseded:false});return id;
}
register('project.start',async value=>{
  const a=object(value),tool=toolOf(a.tool);
  return start(tool,object(JSON.parse((await configuration(tool)).text)),a.request??null);
});
const jobs=new Map<string,{id:string;tail:string;cancel:boolean;streaming:boolean;superseded:boolean}>();
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function bytes(encoded:string){
  let out='',bits=0,buffer=0;
  for(const ch of encoded){if(ch==='=')break;buffer=(buffer<<6)|alphabet.indexOf(ch);bits+=6;
    if(bits>=8){bits-=8;out+=String.fromCharCode((buffer>>bits)&255)}}
  return out;
}
register('project.cancel',value=>{const job=jobs.get(storage(toolOf(value)));if(job)job.cancel=true;return true});
register('project.poll',async (value):Promise<Json>=>{
  const measuring=typeof value==='object'&&value!==null&&!Array.isArray(value);
  const tool=toolOf(measuring?value.tool:value),slot=storage(tool),job=jobs.get(slot);
  if(!job)return {done:true};
  const reply=job.cancel?await lith.tasks.cancel(job.id):await lith.tasks.status(job.id);
  if(reply.state==='running'&&reply.output)job.tail=(job.tail+bytes(reply.output)).slice(-768*1024);
  const marker='\nLITH_RESULT ',pos=job.tail.lastIndexOf(marker);
  const end=pos<0?-1:job.tail.indexOf('\n',pos+marker.length);
  const complete=job.streaming&&!job.cancel&&end>=0;
  if(reply.state==='running'&&!complete)return {done:false,received:!!reply.output};
  jobs.delete(slot);
  if(job.streaming&&reply.state==='exited'&&warm.get(slot)?.id===job.id)warm.delete(slot);
  if(job.cancel)return {done:true,error:'Cancelled'};
  if(job.superseded)return {done:true};
  if(end<0||(reply.state==='exited'&&reply.exitCode!==0))return {done:true,error:job.tail.slice(-4096)||'Runner exited'};
  const result=JSON.parse(job.tail.slice(pos+marker.length,end));
  if(result.runnerError)return {done:true,error:result.runnerError};
  if(tool==='flask'){
    const last=lith.storage.get<Record<string,Json>>(slot,{});
    if(result.status){
      const sources=await preloadSources(result.files);
      if(measuring){
        const ticket=String(++nextTicket);
        prepared.set(slot,{ticket,result,sources});
        return {done:true,ticket,measure:sceneMeasurements(result.files,sources)};
      }
      publishFlask(slot,result,sources);
    }else{
      lith.storage.set(slot,{...last,routes:result.routes});
      lith.panels.update('project-routes',{routes:result.routes,request:last.request??null});
    }
  }else{
    lith.storage.set(slot,result);
    for(const key of names.bench.slice(1))lith.panels.update('project-'+key,result);
  }
  return {done:true};
});
register('project.present',value=>{
  const {ticket,heights}=object(value),slot=storage('flask'),scene=prepared.get(slot);
  if(!scene||scene.ticket!==ticket)return false;
  prepared.delete(slot);
  const dimensions:SceneHeights={};
  for(const [id,height] of Object.entries(object(heights))){
    if(typeof height==='number'&&Number.isFinite(height))dimensions[id]=height;
    else if(height&&typeof height==='object'&&!Array.isArray(height)&&typeof height.width==='number'&&typeof height.height==='number'&&Number.isFinite(height.width)&&Number.isFinite(height.height))dimensions[id]={width:height.width,height:height.height};
  }
  publishFlask(slot,scene.result,scene.sources,dimensions);
  return true;
});
register('project.pick',async value=>{
  const {run,exampleIndex,...picked}=object(value),config=JSON.parse((await configuration('flask')).text);
  const examples=config.examples?.[picked.method+' '+picked.path];
  const example=Array.isArray(examples)?examples[Number(exampleIndex??0)]:examples;
  const pick={...picked,...example};
  const slot=storage('flask'),job=jobs.get(slot);
  if(run===true&&pick.method==='GET'&&typeof pick.path==='string'&&!pick.path.includes('<')){
    if(job)job.superseded=true;
    prepared.delete(slot);
  }
  lith.panels.update('project-request',{pick,autoRun:run===true});
  return true;
});
register('project.snapshot',value=>lith.storage.get(storage(toolOf(value)),null));
register('project.sourceSnapshot',async value=>{
  const id=String(value),slot=storage('flask');
  const last=lith.storage.get<{files:TraceFile[]}|null>(slot,null);
  const entry=last?.files&&slots(last.files).find(entry=>entry.id===id);
  const files=entry?.files??[];
  const path=files[0]?.path;
  const file=path&&(sceneSources.get(slot)?.[path]??await lith.files.read(path).catch(()=>null));
  return {files:files as unknown as Json,scoped:true,...(file&&path?{sources:{[path]:file}}:{})};
});


register('project.refresh',()=>{
  const last=lith.storage.get<Record<string,Json>>(storage('flask'),{});
  if(last.request)lith.panels.update('project-request',{refresh:true,request:last.request});
  return true;
});

for(const tool of ['flask','bench'] as const){
  lith.commands.register({id:tool+'.arrange',title:'Arrange: Light Table '+(tool==='flask'?'Flask':'benchmarks'),run:()=>openProject(tool,true)});
}

