import {EditorView,keymap} from '@codemirror/view';
import {defaultKeymap,history,historyKeymap} from '@codemirror/commands';
import {javascript} from '@codemirror/lang-javascript';
import {html} from '@codemirror/lang-html';
import {json} from '@codemirror/lang-json';
import {syntaxHighlighting,HighlightStyle} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {parts,type Scene} from './parts';
const scene=document.body.dataset.scene as Scene,key=document.body.dataset.key!;
const part=parts[scene].find(p=>p.key===key)!;
const content=document.querySelector('main')!,status=document.querySelector('output')!;
const call=(window as unknown as {lithPanel:{command:(id:string,value:unknown)=>Promise<any>}}).lithPanel.command;
let editor:EditorView|undefined,field='',generation=0;
const pending=new Map<string,string>();
let timer=0,queue=Promise.resolve();
function flush(){
  clearTimeout(timer);
  for(const [name,value] of pending){
    queue=queue.then(()=>call('part.edit',{scene,field:name,value})).then(()=>{status.textContent=''}).catch(e=>{status.textContent=String(e)});
  }
  pending.clear();
}
function send(name:string,value:string){pending.set(name,value);clearTimeout(timer);timer=window.setTimeout(flush,120)}
window.addEventListener('pagehide',flush);
function append<K extends keyof HTMLElementTagNameMap>(tag:K,parent:HTMLElement,text=''){
  const element=document.createElement(tag);element.textContent=text;parent.append(element);return element;
}
const highlight=syntaxHighlighting(HighlightStyle.define([
  {tag:[tags.keyword,tags.tagName],color:'var(--keyword)'},{tag:[tags.string,tags.attributeValue],color:'var(--string)'},
  {tag:[tags.number,tags.bool],color:'var(--number)'},{tag:tags.propertyName,color:'var(--accent)'}
]));
function render(value:any){
  if(value?.error){content.replaceChildren();status.textContent=value.error;return}
  status.textContent='';
  if(part.language){
    if(editor&&field===value.field)return;
    flush();editor?.destroy();field=value.field;
    editor=new EditorView({parent:content,doc:value.value,extensions:[
      part.language==='html'?html():part.language==='json'?json():javascript(),highlight,history(),
      keymap.of([...defaultKeymap,...historyKeymap]),
      EditorView.contentAttributes.of({'aria-label':part.title}),
      EditorView.updateListener.of(u=>{if(u.docChanged)send(field,u.state.doc.toString())})
    ]});return;
  }
  content.replaceChildren();
  if(key==='path'){
    for(const path of ['/collection','/families']){
      const button=append('button',content,path);button.setAttribute('aria-pressed',String(path===value.value));
      button.onclick=()=>{send('path',path);flush();render({value:path})};
    }return;
  }
  if(key==='preview'){
    const frame=append('iframe',content);frame.title=part.title;frame.setAttribute('sandbox','');
    const style=getComputedStyle(document.body);
    frame.srcdoc='<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>body{color:'+style.color+';background:'+style.backgroundColor+'}</style>'+value;
    return;
  }
  if(scene==='bench'){
    const samples=value[0].samples as {n:number;us:number;result:string}[];
    const max=Math.max(...value.flatMap((v:any)=>v.samples.map((s:any)=>s.us)));
    if(key==='graph')samples.forEach((s,i)=>{
      append('small',content,s.n+' items');value.forEach((v:any,index:number)=>{
        const bar=append('div',content);bar.className='bar series'+index;bar.style.width=100*v.samples[i].us/max+'%';bar.title=v.name+' · '+v.samples[i].us.toFixed(2)+' µs';
      });
    });
    else{
      const t=append('table',content),head=append('tr',t);
      ['µs / call',...samples.map(s=>s.n.toString())].forEach(label=>append('th',head,label));
      value.forEach((v:any)=>{const row=append('tr',t);append('td',row,v.name);v.samples.forEach((s:any,i:number)=>{
        const cell=append('td',row,s.us.toFixed(2));if(s.result!==samples[i].result){cell.className='bad';cell.append(' ≠')}
      })});
    }return;
  }
  if(key==='rows'){if(!value.length)append('p',content,'No matching records');for(const row of value)append('pre',content,JSON.stringify(row,null,2));return}
  append('pre',content,typeof value==='string'?value:JSON.stringify(value,null,2));
}
let current:unknown;
function receive(value:unknown){current=value;render(value)}
window.addEventListener('lith-panel-update',event=>{generation++;receive((event as CustomEvent).detail)});
window.addEventListener('lith-theme',()=>{if(key==='preview'&&current!==undefined)render(current)});
const initial=generation;
call('part.read',{scene,key}).then(value=>{if(initial===generation)receive(value)}).catch(e=>{status.textContent=String(e)});
