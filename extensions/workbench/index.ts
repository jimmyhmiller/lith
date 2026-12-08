import {lith,ui,type Json} from '../../sdk/src/index';
type Task={id:number;title:string;done:boolean};
const key=()=>`tasks:${lith.workspace.current().directory}`;
const tasks=()=>lith.storage.get<Task[]>(key(),[]);
function show(reveal=false){
 const all=tasks(),filter=lith.storage.get('taskFilter','all'),done=all.filter(t=>t.done).length;
 const visible=all.filter(t=>filter==='all'||(filter==='done'?t.done:!t.done));
 lith.panels.show({id:'checklist',title:'Workspace Checklist',reveal,view:ui.column(
  ui.text('Make room for good work','title'),ui.text(lith.workspace.current().directory,'muted'),
  ui.row(ui.text(`${done} of ${all.length} complete`),ui.progress(all.length?done/all.length:0)),
  ui.input('Add a task · Return to save','','tasks.add'),
  ui.select(filter,[{label:'All tasks',value:'all'},{label:'Still to do',value:'open'},{label:'Completed',value:'done'}],'tasks.filter'),
  ui.separator(),ui.column(...visible.map(t=>ui.toggle(t.title,t.done,'tasks.toggle',t.id))),
  ...(visible.length?[]:[ui.text('Nothing here yet. Add something worth doing.','muted')]),
  ui.button('Clear completed','tasks.clear'))});
}
lith.commands.register({id:'tasks.open',title:'Checklist: Open workspace tasks',run:()=>show(true)});
lith.commands.register({id:'tasks.add',title:'Checklist: Add task',palette:false,run(value){const title=String(value??'').trim();if(!title)return;const all=tasks();if(all.length>=32)throw Error('Keep this checklist to 32 tasks; clear completed tasks to make room');all.push({id:Math.max(0,...all.map(t=>t.id))+1,title,done:false});lith.storage.set(key(),all);show();}});
lith.commands.register({id:'tasks.toggle',title:'Checklist: Toggle task',palette:false,run(value){const a=value as {argument:number;value:boolean};const all=tasks();const task=all.find(t=>t.id===a.argument);if(task)task.done=a.value;lith.storage.set(key(),all);show();}});
lith.commands.register({id:'tasks.filter',title:'Checklist: Filter',palette:false,run(value){if(!['all','open','done'].includes(String(value)))throw Error('Invalid filter');lith.storage.set('taskFilter',value as Json);show();}});
lith.commands.register({id:'tasks.clear',title:'Checklist: Clear completed',run(){lith.storage.set(key(),tasks().filter(t=>!t.done));show();}});
