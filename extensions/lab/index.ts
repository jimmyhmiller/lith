import './encoding';
import {openProject} from './project';
import {parts,defaults,type Scene} from './parts';
import { lith, type Json } from '../../sdk/src/index';
import initSql from 'sql.js/dist/sql-asm.js';

const scenes = {
  bench: 'Benchmark project commands',
  query: 'Query lens',
  route: 'Flask project',
};
for (const [id, title] of Object.entries(scenes)) {
  lith.commands.register({id: id + '.open', title: 'Lab: ' + title, run() {
    if(id==='route'||id==='bench')return openProject(id==='route'?'flask':'bench');
    for(const part of parts[id as Scene]){
      const {x,y,width,height}=part;
      const key=id+'-'+part.key;
      lith.panels.html({id:key,title:part.title,path:key+'.html',headerColor:part.role+'Surface',bounds:{x,y,width,height}});
    }
  }});
}
function command(id: string, run: (arg?: Json) => Json | Promise<Json>) {
  lith.commands.register({id, title: id, palette: false, run});
}
function storageKey(scene: unknown) {
  if (typeof scene !== 'string' || !Object.hasOwn(scenes, scene)) throw Error('Unknown scene');
  return lith.workspace.current().directory + '#scene/' + scene;
}
function sources(arg?:Json): Record<string,string> {
  if (!arg || typeof arg !== 'object' || Array.isArray(arg) ||
      Object.values(arg).some(value => typeof value !== 'string')) throw Error('Expected source snippets');
  return arg as Record<string,string>;
}
let engine: ReturnType<typeof initSql> | undefined;
async function queryEval(arg:Json) {
  const {expression, dataset} = sources(arg);
  const columns = ['name','family','quantity'];
  const identifier = (s:string) => {if (!columns.includes(s)) throw Error('Unknown column: '+s); return s};
  const plan = { select:columns, where:[] as [string,string][], order:'' };
  const query = {
    select(...names:string[]) {plan.select=names.map(identifier);return query},
    where(key:string,value:string) {plan.where.push([identifier(key),value]);return query},
    orderBy(key:string) {plan.order=identifier(key);return query},
  };
  Function('specimens', '"use strict";return ('+expression+'\n)')(query);
  const sql='SELECT '+plan.select.join(', ')+'\nFROM specimens'+
    (plan.where.length?'\nWHERE '+plan.where.map(([k])=>k+' = ?').join(' AND '):'')+
    (plan.order?'\nORDER BY '+plan.order:'');
  const SQL=await(engine??=initSql()); const db=new SQL.Database();
  try {
    db.run('CREATE TABLE specimens(name TEXT, family TEXT, quantity INTEGER)');
    for(const row of JSON.parse(dataset)) db.run('INSERT INTO specimens VALUES(?,?,?)',row);
    const stmt=db.prepare(sql);stmt.bind(plan.where.map(pair=>pair[1]));
    const rows:Json[]=[];while(stmt.step())rows.push(stmt.getAsObject() as Json);
    stmt.free();return {sql,plan,rows};
  } finally {db.close()}
}
function benchEval(arg:Json) {
  const {fixture,...versions}=sources(arg);
  const make=Function('n','return ('+fixture+'\n)');
  return Object.entries(versions).map(([name,body])=>{
    const run=Function('items',body);
    return {name,samples:[32,256,2048].map(n=>{
      const input=make(n),result=JSON.stringify(run(input))??'undefined';
      let count=0;const start=Date.now();
      do {run(input);count++} while(Date.now()-start<12);
      return {n,us:(Date.now()-start)*1000/count,result};
    })};
  });
}
function routeEval(arg:Json) {
  const {model,controller,page,layout,path}=sources(arg);
  const records=JSON.parse(model);
  const data=Function('records','path',controller)(records,path);
  const escape=(value:unknown)=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
  const fragment=page.replace(/{{(\w+)}}/g,(_,key)=>escape(data[key]??''));
  return {html:layout.replace(/{{content}}/g,()=>fragment),data};
}

type Draft=Record<string,string>;
const cache=new Map<string,{result:Json}>();
function fieldKey(draft:Draft,key:string){return ['controller','page'].includes(key)?draft.path+'.'+key:key}
async function calculate(scene:Scene,draft:Draft):Promise<Json>{
  try{
    if(scene==='route')return routeEval({...draft,controller:draft[fieldKey(draft,'controller')],page:draft[fieldKey(draft,'page')]});
    if(scene==='query')return await queryEval(draft);
    return benchEval({baseline:draft.baseline,candidate:draft.candidate,fixture:draft.fixture});
  }catch(error){return {error:String(error)}}
}
function payload(scene:Scene,key:string,draft:Draft,result:Json):Json{
  const field=fieldKey(draft,key);
  if(Object.hasOwn(defaults[scene],field))return {field,value:draft[field]};
  if(scene==='bench'||!result||Array.isArray(result)||typeof result!=='object'||result.error)return result;
  return result[key==='preview'?'html':key];
}
command('part.read',async arg=>{
  const {scene,key}=sources(arg) as {scene:Scene;key:string};
  const slot=storageKey(scene),draft={...defaults[scene],...lith.storage.get<Draft>(slot,{})};
  if(!parts[scene].some(p=>p.key===key))throw Error('Unknown pane');
  if(!cache.has(slot))cache.set(slot,{result:await calculate(scene,draft)});
  return payload(scene,key,draft,cache.get(slot)!.result);
});
command('part.edit',async arg=>{
  const {scene,field,value}=sources(arg) as {scene:Scene;field:string;value:string};
  const slot=storageKey(scene),draft={...defaults[scene],...lith.storage.get<Draft>(slot,{})};
  if(!Object.hasOwn(defaults[scene],field))throw Error('Unknown source');
  if(field==='path'&&!['/collection','/families'].includes(value))throw Error('Unknown route');
  draft[field]=value;lith.storage.set(slot,draft);
  const result=await calculate(scene,draft);cache.set(slot,{result});
  for(const p of parts[scene]){
    if(!p.language&&p.key!=='path'||field==='path'&&['controller','page'].includes(p.key)){
      lith.panels.update(scene+'-'+p.key,payload(scene,p.key,draft,result));
    }
  }
  return true;
});
