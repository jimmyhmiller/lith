import {basicSetup} from 'codemirror';
import {EditorView,keymap} from '@codemirror/view';
import {Compartment,EditorState} from '@codemirror/state';
import {openSearchPanel} from '@codemirror/search';
import {javascript} from '@codemirror/lang-javascript';
import {markdown} from '@codemirror/lang-markdown';
import {json} from '@codemirror/lang-json';
import {css} from '@codemirror/lang-css';
import {html} from '@codemirror/lang-html';
interface Draft{path:string;text:string;revision:string|null;dirty:boolean}
interface Entry{name:string;path:string;directory:boolean}
interface Boot{workspace:string;draft:{drafts:Record<string,Draft>;last:string}|null}
interface TextFile{text:string;revision:string}
declare global{interface Window{lithPanel:{command<T>(command:string,argument?:unknown):Promise<T>}}}
const $=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T;
const call=<T>(name:string,value?:unknown)=>window.lithPanel.command<T>('editor.'+name,value);
const language=new Compartment(),appearance=new Compartment(),editable=new Compartment();
let path='',revision:string|null=null,baseline='',forcedDirty=false,folder='',entries:Entry[]=[],busy=false,timer:ReturnType<typeof setTimeout>|undefined;
let drafts:Record<string,Draft>={},darkMode=false,diskVersion:TextFile|null=null;
const status=(text:string)=>{$('status').textContent=text;};
const dirty=()=>forcedDirty||view.state.doc.toString()!==baseline;
function update(){
 $('filename').textContent=path||'Untitled';$('filename').title=path||'Untitled';$('dirty').textContent=dirty()?'Edited':'';
 ($('save') as HTMLButtonElement).disabled=busy;
 const cursor=view.state.selection.main.head,line=view.state.doc.lineAt(cursor);$('position').textContent=`Ln ${line.number}, Col ${cursor-line.from+1}`;
}
function syntax(name:string){if(/\.[cm]?[jt]sx?$/.test(name))return javascript({typescript:/\.[cm]?tsx?$/.test(name),jsx:/x$/.test(name)});if(/\.md$/.test(name))return markdown();if(/\.json$/.test(name))return json();if(/\.css$/.test(name))return css();if(/\.html?$/.test(name))return html();return [];}
function theme(dark=false){return EditorView.theme({
 '&':{backgroundColor:'var(--lith-surface)',color:'var(--lith-text)'},
 '.cm-content':{caretColor:'var(--lith-accent)'},'.cm-cursor':{borderLeftColor:'var(--lith-accent)'},
 '.cm-gutters':{backgroundColor:'var(--lith-surface)',color:'var(--lith-muted)',borderColor:'var(--lith-border)'},
 '.cm-activeLine,.cm-activeLineGutter':{backgroundColor:'var(--lith-selection)'},
 '&.cm-focused .cm-selectionBackground,.cm-selectionBackground':{backgroundColor:'var(--lith-selection)'},
 '.cm-panels,.cm-tooltip':{backgroundColor:'var(--lith-sidebar)',color:'var(--lith-text)',borderColor:'var(--lith-border)'}
},{dark});}
const editorExtensions=()=>[basicSetup,language.of([]),appearance.of(theme(darkMode)),editable.of(EditorState.readOnly.of(false)),keymap.of([{key:'Mod-s',run(){void save().catch(report);return true;}}]),EditorView.updateListener.of(change=>{if(change.docChanged){clearTimeout(timer);timer=setTimeout(()=>void persist().catch(report),400);}if(change.docChanged||change.selectionSet)update();})];
const view=new EditorView({parent:$('editor'),extensions:editorExtensions()});
function report(error:unknown){const message=error instanceof Error?error.message:String(error);status(message);if(message.includes('File changed')){$('conflict').hidden=false;$('conflict-actions').hidden=true;$('disk-version').hidden=true;diskVersion=null;}}
async function persist(){clearTimeout(timer);const snapshot:Draft={path,text:view.state.doc.toString(),revision,dirty:dirty()};await call('draft',snapshot);if(snapshot.dirty)Object.defineProperty(drafts,snapshot.path,{value:snapshot,enumerable:true,writable:true,configurable:true});else delete drafts[snapshot.path];}
function renderFiles(){
 const filter=($('filter') as HTMLInputElement).value.toLocaleLowerCase();$('files').replaceChildren();
 for(const entry of entries.filter(e=>e.name.toLocaleLowerCase().includes(filter))){const button=document.createElement('button');button.textContent=(entry.directory?'▸ ':'')+entry.name;button.title=entry.path;button.setAttribute('role','listitem');if(!entry.directory&&entry.path===path)button.setAttribute('aria-current','true');button.onclick=()=>{void (entry.directory?list(entry.path):open(entry.path)).catch(report);};$('files').append(button);}
}
let listing=0;
async function list(directory=''){const ticket=++listing;const next=await call<Entry[]>('list',directory);if(ticket!==listing)return;folder=directory;entries=next.sort((a,b)=>Number(b.directory)-Number(a.directory)||a.name.localeCompare(b.name));$('directory').textContent=folder||'Workspace';$('directory').title=folder||'Workspace';renderFiles();}
async function open(next:string,restoring=false){
 if(busy)return;busy=true;view.dispatch({effects:editable.reconfigure(EditorState.readOnly.of(true))});update();
 try{
  if(!restoring)await persist();
  const draft=Object.hasOwn(drafts,next)?drafts[next]:null;
  let file:TextFile|null=null;
  if(next){try{file=await call<TextFile>('read',next);}catch(e){if(!draft)throw e;}}
  $('conflict').hidden=true;diskVersion=null;
  path=next;revision=draft?draft.revision:file?.revision??null;baseline=file?.text??'';forcedDirty=!!draft&&(!file||draft.revision!==file.revision);
  view.setState(EditorState.create({doc:draft?.text??file?.text??'',extensions:editorExtensions()}));
  view.dispatch({effects:language.reconfigure(syntax(path))});
  status(draft?'Restored unsaved draft':path?'File opened':'Untitled · saved as a draft until you create a file');renderFiles();
 }finally{busy=false;view.dispatch({effects:editable.reconfigure(EditorState.readOnly.of(false))});update();}
}
async function save(createPath?:string){
 if(busy)return;
 if(!path&&!createPath){$('save-as').hidden=false;($('new-path') as HTMLInputElement).focus();return;}
 const destination=createPath??path;if(!destination.trim())return;
 busy=true;update();const text=view.state.doc.toString();
 try{
  const result=await call<TextFile>('save',{path:destination,text,revision:createPath?null:revision});
  const oldPath=path;path=destination;revision=result.revision;baseline=text;forcedDirty=false;
  if(oldPath!==path){await call('draft',{path:oldPath,text:'',revision:null,dirty:false});delete drafts[oldPath];}
  await persist();$('save-as').hidden=true;$('conflict').hidden=true;status('Saved');view.dispatch({effects:language.reconfigure(syntax(path))});await list(folder);
 }finally{busy=false;update();}
}
$('browse').onclick=()=>{document.querySelector('aside')!.hidden=!document.querySelector('aside')!.hidden;};
$('new').onclick=()=>void open('').catch(report);
$('review').onclick=()=>{void (async()=>{diskVersion=await call<TextFile>('read',path);$('disk-version').textContent=diskVersion.text;$('disk-version').hidden=false;$('conflict-actions').hidden=false;})().catch(report);};
$('keep-editing').onclick=()=>{$('conflict').hidden=true;};
$('use-disk').onclick=()=>{if(!diskVersion||busy)return;baseline=diskVersion.text;revision=diskVersion.revision;forcedDirty=false;view.dispatch({changes:{from:0,to:view.state.doc.length,insert:baseline}});$('conflict').hidden=true;void persist().catch(report);update();};
$('save-mine').onclick=()=>{if(!diskVersion||busy)return;revision=diskVersion.revision;void save().catch(report);};
$('terminal').onclick=()=>void call('terminal').catch(report);
$('find').onclick=()=>openSearchPanel(view);
$('save').onclick=()=>void save().catch(report);
$('create').onclick=()=>void save(($('new-path') as HTMLInputElement).value).catch(report);
$('cancel-save').onclick=()=>{$('save-as').hidden=true;};
$('refresh').onclick=()=>void list(folder).catch(report);
$('up').onclick=()=>void list(folder.split('/').slice(0,-1).join('/')).catch(report);
$('filter').oninput=renderFiles;
addEventListener('lith-theme',event=>{const detail=(event as CustomEvent).detail;darkMode=detail.appearance==='dark';view.dispatch({effects:appearance.reconfigure(theme(detail.appearance==='dark'))});});
addEventListener('blur',()=>void persist().catch(report));
(async()=>{const boot=await call<Boot>('boot');drafts=boot.draft?.drafts??{};await list();await open(boot.draft?.last??'',true);})().catch(report);
