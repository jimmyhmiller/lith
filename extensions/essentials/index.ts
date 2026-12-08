import { lith, ui } from '../../sdk/src/index';
function notes(reveal=false) {
 lith.panels.show({id:'notes',title:'Notes',reveal,view:ui.column(
  ui.text('A little room to think.', 'title'),
  ui.text('A native panel, written entirely in TypeScript. No HTML.', 'muted'),
  ui.separator(),
  ui.input('Your note · Return to save',lith.storage.get('note',''),'notes.save'),
  ui.row(ui.button('Open documentation','docs.open'),ui.button('Clear note','notes.clear')),
  ui.text('Your note is saved across restarts. Colors come from your Lith theme.', 'muted'))});
}
lith.commands.register({id:'notes.open',title:'Notes: Open notes',run:()=>notes(true)});
lith.commands.register({id:'notes.save',title:'Notes: Save',run:value=>{lith.storage.set('note',String(value??''));notes();}});
lith.commands.register({id:'notes.clear',title:'Notes: Clear',run:()=>{lith.storage.set('note','');notes();}});
lith.commands.register({id:'docs.open',title:'Web: Open MDN documentation',run:()=>lith.web.open('https://developer.mozilla.org','MDN documentation')});
lith.commands.register({id:'counter.open',title:'Tools: Open counter',run:()=>counter()});
function counter(){lith.panels.show({id:'counter',title:'Counter',view:ui.column(ui.text('Native extension controls','title'),ui.text(String(lith.storage.get('count',0)),'title'),ui.button('Increment','counter.increment'),ui.text('No web view is allocated for this panel.','muted'))});}
lith.commands.register({id:'counter.increment',title:'Counter: Increment',run:()=>{lith.storage.set('count',lith.storage.get('count',0)+1);counter();}});

lith.commands.register({id:"welcome.open",title:"Open getting started",run(){lith.panels.html({id:"welcome",title:"Getting started",path:"welcome.html"});}});
