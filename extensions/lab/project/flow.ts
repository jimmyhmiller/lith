import {lith,type Json} from '../../../sdk/src/index';
import layout from './layout.json';

type Layer='handler'|'source'|'template';
export type TraceFile={role:Layer;path:string;line:number;end?:number;snippet?:string;name?:string};
export type SourceSnapshot={text:string;revision:string};
export type SceneSources=Record<string,SourceSnapshot>;
export type SceneHeights=Record<string,number|{width:number;height:number}>;
export function sourceText(trace:TraceFile,file?:SourceSnapshot){
  if(!file)return trace.snippet??'';
  if(!trace.end)return file.text;
  const lines=file.text.match(/[^\n]*\n|[^\n]+$/g)??[];
  const snippet=lines.slice(trace.line-1,trace.end).join('');
  return snippet.replace(/\r\n/g,'\n')===trace.snippet?snippet:file.text;
}
export function sceneMeasurements(files:TraceFile[],sources:SceneSources){
  return slots(files).map(({id,layer,files})=>{
    const text=sourceText(files[0],sources[files[0].path]);
    return {id,width:layout.flask[layer].width,text};
  });
}


export function slots(files:TraceFile[]){
  const entries:{id:string;layer:Layer;files:TraceFile[]}[]=[];
  // Keep the last pane in each layer as a file picker for unusually large traces.
  // This also keeps the complete scene inside the host's 64-effect transaction.
  for(const layer of ['handler','source','template'] as const){
    const group=files.filter(f=>f.role===layer);
    for(let i=0;i<Math.min(group.length,6);i++){
      const id=i===0?layer:layer==='template'&&i===1?'base':layer+'-'+i;
      entries.push({id,layer,files:i===5?group.slice(i):[group[i]]});
    }
  }
  return entries;
}
export function flow(result:{files:TraceFile[]},workspace:string,arrange=false,sources:SceneSources={},heights:SceneHeights={}){
  const key=workspace+'#traceSlots',previous=lith.storage.get<string[]>(key,['handler','source','template','base']);
  const known=lith.storage.get<boolean>(key+'.initialized',false);
  const entries=slots(result.files),ids=entries.map(e=>e.id);
  for(const id of previous)if(!ids.includes(id))lith.panels.hide('project-'+id);
  let y=layout.flask.handler.y;
  let right=layout.flask.handler.x;
  for(const entry of entries){
    const f=entry.files[0];
    const fixed=layout.flask[entry.id as keyof typeof layout.flask];
    const {x,width:defaultWidth,height:defaultHeight,headerColor}=fixed??layout.flask[entry.layer];
    const measured=heights[entry.id];
    const height=Math.max(80,typeof measured==='number'?measured:measured?.height??defaultHeight);
    const width=Math.max(180,typeof measured==='object'?measured.width:defaultWidth);
    lith.panels.html({id:'project-'+entry.id,path:'project-'+entry.layer+'.html',title:f.name??f.path,
      headerColor,bounds:{x,y,width,height},flow:true,arrange,existingOnly:known&&previous.includes(entry.id)&&!arrange});
    const file=sources[f.path];
    lith.panels.update('project-'+entry.id,{
      files:entry.files as unknown as Json,scoped:true,...(file?{sources:{[f.path]:file}}:{})
    });
    right=Math.max(right,x+width);
    y+=height+16;
  }
  for(const id of ['response','request'] as const){
    const part=layout.flask[id];
    lith.panels.html({
      id:'project-'+id,path:'project-'+id+'.html',title:part.title,headerColor:part.headerColor,
      bounds:{x:right+16,y:part.y,width:part.width,height:part.height},
      flow:true,arrange,existingOnly:true
    });
  }
  lith.storage.set(key,ids);lith.storage.set(key+'.initialized',true)
}
