"use strict";
(() => {
 const commands=new Map(), pending=new Map(), themeListeners=new Set();
 const workspaceListeners=new Set(), paneListeners=new Set();
 function subscribe(listeners,listener){
  if(typeof listener!=='function')throw Error('Expected an event listener');
  listeners.add(listener);
  return {dispose(){listeners.delete(listener);}};
 }
 function deliver(listeners,event){for(const listener of [...listeners])listener(json(event));}
 let observed=null;
 function observe(next){
  const previous=observed;observed=json(next);workspace=json(next);
  if(!previous||previous.directory!==next.directory||previous.index!==next.index){
   deliver(workspaceListeners,{previous,current:next});return;
  }
  const old=new Map(previous.panes.map(p=>[p.id,p])),current=new Map(next.panes.map(p=>[p.id,p]));
  for(const pane of previous.panes)if(!current.has(pane.id))deliver(paneListeners,{type:'closed',pane});
  for(const pane of next.panes){
   if(!old.has(pane.id))deliver(paneListeners,{type:'opened',pane});
   else if(old.get(pane.id).title!==pane.title)deliver(paneListeners,{type:'renamed',pane});
  }
 }
 let state={},effects=[],theme={},themes=[],workspace={directory:''},requests=[],sequence=0,active=false,before={},result=null,failure=null,stack=null;
 // What the extension prints goes to Lith's console with the next reply.
 let logs=[],delivered=false;
 function shown(value){
  if(typeof value==='string')return value;
  if(value instanceof Error)return value.stack?String(value)+'\n'+value.stack:String(value);
  try{const text=JSON.stringify(value);return text===undefined?String(value):text;}catch(e){return String(value);}
 }
 function printer(level){return (...values)=>{
  if(logs.length<200)logs.push({level,text:values.map(shown).join(' ').slice(0,8192)});
  else if(logs.length===200)logs.push({level:'warn',text:'More output was dropped.'});
 };}
 globalThis.console=Object.freeze({log:printer('log'),info:printer('info'),debug:printer('log'),warn:printer('warn'),error:printer('error')});
 function byteLength(text){let size=0;for(const ch of text){const n=ch.codePointAt(0);size+=n<128?1:n<2048?2:n<65536?3:4;}return size;}
 function json(value){const encoded=JSON.stringify(value);if(encoded===undefined||byteLength(encoded)>1048576)throw Error('Value must be JSON and at most 1 MiB');return JSON.parse(encoded);}
 function name(value){if(typeof value!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,100}$/.test(value))throw Error('Invalid identifier');return value;}
 function effect(value){if(effects.length>=64)throw Error('Too many operations in one command');effects.push(json(value));}
 function request(op,args){if(!active)throw Error('Host operations require a running command');if(pending.size>=16)throw Error('Too many pending requests');const id=++sequence;const payload=json({id,op,...args});return new Promise((resolve,reject)=>{pending.set(id,{resolve,reject});requests.push(payload);});}
 function finish(value){try{result=value===undefined?null:json(value);active=false;}catch(e){fail(e);}}
 function fail(error){state=before;effects=[];result=null;failure=String(error);stack=error&&typeof error.stack==='string'?error.stack.split('\n').filter(l=>!l.includes('runtime.js:')&&l!=='global code@').join('\n')||null:null;active=false;pending.clear();requests=[];}
 function snapshot(){return {ok:!failure,pending:active,commands:[...commands.values()].filter(c=>c.palette!==false).map(({id,title})=>({id,title})),effects:active?[]:effects,state:active?before:state,result,error:failure,stack,logs,requests};}
 globalThis.lith=Object.freeze({
  commands:Object.freeze({register(c){name(c.id);if(typeof c.title!=='string'||typeof c.run!=='function'||commands.has(c.id))throw Error('Invalid or duplicate command');commands.set(c.id,c);return Object.freeze({dispose(){commands.delete(c.id);}});}}),
  panels:Object.freeze({hide(id){name(id);effect({op:"panel-hide",id});},update(id,value){name(id);effect({op:"panel-update",id,value});},html(panel){name(panel.id);if(typeof panel.path!=='string')throw Error('HTML panel requires a packaged path');effect({...panel,op:'html'});},show(panel){name(panel.id);effect({...panel,op:'panel'});}}),
  panes:Object.freeze({onDidChange:listener=>subscribe(paneListeners,listener),reveal(id){if(typeof id!=='string')throw Error('Pane ID must be a string');effect({op:'reveal',id});}}),
  tasks:Object.freeze({start(executable,args=[],streaming=false){return request("tasks.start",{executable,args,streaming});},send(taskId,text){return request("tasks.send",{taskId,text});},status(taskId){return request("tasks.status",{taskId});},cancel(taskId){return request("tasks.cancel",{taskId});}}),
  terminals:Object.freeze({open(title='Terminal'){if(typeof title!=='string')throw Error('Title must be text');effect({op:'terminal',title});}}),
  workspace:Object.freeze({onDidChange:listener=>subscribe(workspaceListeners,listener),current(){return json(workspace);}}),
  files:Object.freeze({list(path=''){return request('files.list',{path});},read(path){return request('files.read',{path});},write(path,text,expected){return request('files.write',{path,text,expected});}}),
  web:Object.freeze({open(url,title='Browser'){if(typeof url!=='string'||!/^https?:\/\//i.test(url))throw Error('Only HTTP(S) web URLs are supported');effect({op:'web',url,title});}}),
  storage:Object.freeze({get(key,fallback){return Object.hasOwn(state,key)?json(state[key]):fallback;},set(key,value){Object.defineProperty(state,key,{value:json(value),enumerable:true,writable:true,configurable:true});json(state);}}),
  notifications:Object.freeze({show(message){effect({op:'notify',message:String(message)});}}),
  theme:Object.freeze({current(){return json(theme);},available(){return json(themes);},
   select(file){if(typeof file!=='string'||!/^[^/\\]+\.json$/.test(file))throw Error('Theme must be a .json file name from the themes folder');effect({op:'theme-select',file});},
   onDidChange(listener){
   if(typeof listener!=='function')throw Error('Expected a theme listener');
   themeListeners.add(listener);return {dispose(){themeListeners.delete(listener);}};
  }})
 });
 globalThis.__lithDispatch=function(request){
  try{
   if(request.op==='reply'){const p=pending.get(request.id);if(!p)throw Error('Unknown host response');pending.delete(request.id);request.ok?p.resolve(request.value):p.reject(Error(request.error));}
   else{
    if(active)throw Error('A command is already running');
    if(delivered&&request.op!=='abort'){logs=[];delivered=false;}
    effects=[];requests=[];failure=null;stack=null;result=null;before=json(state);
    if(request.op==='init'){state=json(request.state||{});theme=json(request.theme||{});themes=json(request.themes||[]);}
    else if(request.op==='workspace')observe(request.workspace);
    else if(request.op==='theme'){workspace=json(request.workspace||workspace);theme=json(request.theme);themes=json(request.themes||themes);for(const listener of [...themeListeners])listener(json(theme));}
    else if(request.op==='invoke'){
     workspace=json(request.workspace||{directory:''});const c=commands.get(request.command);if(!c)throw Error('Unknown command: '+request.command);
     active=true;const value=c.run(request.argument);if(value&&typeof value.then==='function')Promise.resolve(value).then(finish,fail);else finish(value);
    }else throw Error('Unknown operation');
   }
  }catch(error){fail(error);}
  return JSON.stringify(snapshot());
 };
 // JavaScriptCore drains Promise jobs when evaluateScript returns. The native
 // worker calls this afterwards, then services host requests in its own process.
 globalThis.__lithFlush=function(){delivered=true;let value=JSON.stringify(snapshot());if(byteLength(value)>4194304){fail(Error('Command response exceeds 4 MiB'));value=JSON.stringify(snapshot());}requests=[];return value;};
})();
