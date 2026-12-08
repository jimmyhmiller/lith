import {lith, type Json} from '../../sdk/src/index';
const key=()=>`editor:${lith.workspace.current().directory}`;
function object(value: Json|undefined): Record<string,Json> {if(!value||Array.isArray(value)||typeof value!=='object')throw Error('Expected an object');return value;}
function text(value:Json|undefined):string{if(typeof value!=='string')throw Error('Expected text');return value;}
lith.commands.register({id:'editor.open',title:'Editor: Open workspace editor',run(){lith.panels.html({id:'editor',title:'Code Editor',path:'editor.html'});}});
lith.commands.register({id:'editor.boot',title:'Editor: Restore draft',palette:false,run(){return {workspace:lith.workspace.current().directory,draft:lith.storage.get<Json>(key(),null)};}});
lith.commands.register({id:'editor.list',title:'Editor: Browse directory',palette:false,async run(value){return await lith.files.list(typeof value==='string'?value:'');}});
lith.commands.register({id:'editor.read',title:'Editor: Read file',palette:false,async run(value){return await lith.files.read(text(value));}});
lith.commands.register({id:'editor.save',title:'Editor: Save file',palette:false,async run(value){const a=object(value);return await lith.files.write(text(a.path),text(a.text),a.revision===null?null:text(a.revision));}});
lith.commands.register({id:'editor.draft',title:'Editor: Preserve draft',palette:false,run(value){
 const a=object(value),path=text(a.path),stored=lith.storage.get<Record<string,Json>>(key(),{drafts:{},last:''});
 const drafts={...object(stored.drafts)};
 if(a.dirty)Object.defineProperty(drafts,path,{value:a,enumerable:true,writable:true,configurable:true});else delete drafts[path];
 lith.storage.set(key(),{drafts,last:path});
}});

lith.commands.register({id:'editor.terminal',title:'Editor: Open project terminal',palette:false,run(){lith.terminals.open('Project Terminal');}});
