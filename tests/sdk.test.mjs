import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const runtime=readFileSync('sdk/runtime.js','utf8');
const extension=readFileSync('build/extensions/essentials/index.js','utf8');
function boot(){const c=vm.createContext({});vm.runInContext(runtime,c);vm.runInContext(extension,c);return request=>JSON.parse(vm.runInContext(`__lithDispatch(${JSON.stringify(request)})`,c));}
test('commands and declarative native views require neither HTML nor Node',()=>{const send=boot();const init=send({op:'init',state:{},theme:{id:'Basalt'}});assert(init.commands.some(c=>c.id==='notes.open'));const reply=send({op:'invoke',command:'notes.open'});assert.equal(reply.effects[0].op,'panel');assert.equal(reply.effects[0].view.type,'column');});
test('command storage survives serialization and a new context',()=>{let send=boot();send({op:'init',state:{}});const result=send({op:'invoke',command:'notes.save',argument:'Unicode 日本語 ✓'});send=boot();send({op:'init',state:result.state});assert.equal(send({op:'invoke',command:'notes.open'}).effects[0].view.children[3].value,'Unicode 日本語 ✓');});
test('unknown commands fail without effects',()=>{const send=boot();send({op:'init',state:{}});const reply=send({op:'invoke',command:'missing'});assert.equal(reply.ok,false);assert.deepEqual(reply.effects,[]);});
test('counter actions return a new view and durable state',()=>{const send=boot();send({op:'init',state:{count:4}});const reply=send({op:'invoke',command:'counter.increment'});assert.equal(reply.state.count,5);assert.equal(reply.effects[0].view.children[1].text,'5');});
test('invalid URL is rejected by SDK before native transport',()=>{const c=vm.createContext({});vm.runInContext(runtime,c);assert.throws(()=>vm.runInContext(`lith.web.open('file:///etc/passwd')`,c),/HTTP/);});
test('exceptions roll back pending effects and storage',()=>{const c=vm.createContext({});vm.runInContext(runtime,c);vm.runInContext(`lith.commands.register({id:'bad',title:'Bad',run(){lith.storage.set('x',1);lith.notifications.show('should not appear');throw Error('test');}})`,c);vm.runInContext(`__lithDispatch({op:'init',state:{x:0}})`,c);const reply=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'bad'})`,c));assert.equal(reply.state.x,0);assert.deepEqual(reply.effects,[]);});
test('async commands await host results and return a typed JSON result',async()=>{
 const c=vm.createContext({});vm.runInContext(runtime,c);
 vm.runInContext(`lith.commands.register({id:'read',title:'Read',async run(){const file=await lith.files.read('a.txt');lith.storage.set('text',file.text);return file;}});__lithDispatch({op:'init',state:{}})`,c);
 let reply=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'read',workspace:{directory:'/project'}})`,c));
 assert.equal(reply.pending,true);assert.deepEqual(reply.state,{});const id=reply.requests[0].id;
 vm.runInContext(`__lithFlush();__lithDispatch({op:'reply',id:${id},ok:true,value:{text:'hello',revision:'v1'}})`,c);
 await Promise.resolve();await Promise.resolve();reply=JSON.parse(vm.runInContext('__lithFlush()',c));
 assert.equal(reply.pending,false);assert.equal(reply.result.text,'hello');assert.equal(reply.state.text,'hello');
});
test('rejected host operations roll back staged extension state',async()=>{
 const c=vm.createContext({});vm.runInContext(runtime,c);
 vm.runInContext(`lith.commands.register({id:'read',title:'Read',async run(){lith.storage.set('x',1);await lith.files.read('a');}});__lithDispatch({op:'init',state:{x:0}})`,c);
 const reply=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'read'})`,c));
 vm.runInContext(`__lithFlush();__lithDispatch({op:'reply',id:${reply.requests[0].id},ok:false,error:'Denied'})`,c);
 await Promise.resolve();await Promise.resolve();const end=JSON.parse(vm.runInContext('__lithFlush()',c));assert.equal(end.ok,false);assert.equal(end.state.x,0);
});
test('command disposal and private handlers do not clutter the palette',()=>{
 const c=vm.createContext({});vm.runInContext(runtime,c);
 vm.runInContext(`lith.commands.register({id:'private',title:'Private',palette:false,run(){return 7}});const disposable=lith.commands.register({id:'gone',title:'Gone',run(){}});disposable.dispose();`,c);
 const reply=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'private'})`,c));assert.equal(reply.result,7);assert.deepEqual(reply.commands,[]);
});
test('HTML bridge matches replies and rejects errors without mixing callers',async()=>{
 const listeners=new Map(),messages=[];
 const c=vm.createContext({crypto:{randomUUID:()=> 'test-session'},TextEncoder,setTimeout,clearTimeout,CustomEvent:class{},document:{documentElement:{style:{setProperty(){}}}},addEventListener:(name,fn)=>listeners.set(name,fn)});
 c.__messages=messages;vm.runInContext(`globalThis.window=globalThis;window.dispatchEvent=()=>{};window.webkit={messageHandlers:{lith:{postMessage(message){__messages.push(message)}}}}`,c);
 vm.runInContext(readFileSync('sdk/web.js','utf8'),c);
 const first=vm.runInContext(`lithPanel.command('read','a')`,c),second=vm.runInContext(`lithPanel.command('read','b')`,c);
 vm.runInContext(`lithReceiveReply({id:${JSON.stringify(messages[1].id)},ok:true,value:'second'});lithReceiveReply({id:${JSON.stringify(messages[0].id)},ok:true,value:'first'})`,c);
 assert.equal(await first,'first');assert.equal(await second,'second');
 const failed=vm.runInContext(`lithPanel.command('save')`,c);const assertion=assert.rejects(failed,/conflict/);
 vm.runInContext(`lithReceiveReply({id:${JSON.stringify(messages[2].id)},ok:false,error:'conflict'})`,c);await assertion;
 const closed=vm.runInContext(`lithPanel.command('wait')`,c);const closing=assert.rejects(closed,/closed/);listeners.get('pagehide')();await closing;
});
test('theme subscriptions receive updates and can be disposed',()=>{
 const c=vm.createContext({});vm.runInContext(runtime,c);
 vm.runInContext("const seen=[]; const sub=lith.theme.onDidChange(t=>seen.push(t.id)); __lithDispatch({op:'theme',theme:{id:'Linen'}}); sub.dispose(); __lithDispatch({op:'theme',theme:{id:'Basalt'}})",c);
 assert.equal(vm.runInContext('JSON.stringify(seen)',c),'["Linen"]');
});
test('workspace switches and pane lifecycle changes have distinct subscriptions',()=>{
 const context=vm.createContext({});
 vm.runInContext(runtime,context);
 vm.runInContext(`const changes=[];lith.workspace.onDidChange(e=>changes.push(e.current.directory));
 const subscription=lith.panes.onDidChange(e=>changes.push(e.type+' '+e.pane.title));`,context);
 function observe(directory,panes){
  context.request={op:'workspace',workspace:{directory,index:0,panes}};
  assert.equal(JSON.parse(vm.runInContext('__lithDispatch(request)',context)).ok,true);
 }
 const pane={id:'one',title:'Terminal',kind:'terminal'};
 observe('/one',[]);observe('/one',[pane]);observe('/one',[{...pane,title:'Build'}]);observe('/one',[]);
 observe('/two',[pane]);vm.runInContext('subscription.dispose()',context);observe('/two',[]);
 assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(changes)',context)),['/one','opened Terminal','renamed Build','closed Build','/two']);
});
test('HTML theme bridge exposes colors, fonts, and themed metrics as CSS variables',()=>{
 const props={};const style={setProperty(k,v){props[k]=v},colorScheme:'',fontSize:''};
 const c=vm.createContext({crypto:{randomUUID:()=>'s'},TextEncoder,setTimeout,clearTimeout,CustomEvent:class{},document:{documentElement:{style}},addEventListener(){}});
 vm.runInContext(`globalThis.window=globalThis;window.dispatchEvent=()=>{}`,c);
 vm.runInContext(readFileSync('sdk/web.js','utf8'),c);
 vm.runInContext(`lithReceiveTheme({appearance:'dark',fontSize:14,colors:{accent:'#78AAFF80'},metrics:{paneCornerRadius:4,floatingToolChrome:1},fonts:{terminal:{family:'Iosevka Term'}}})`,c);
 assert.equal(props['--lith-accent'],'#78AAFF80');
 assert.equal(props['--lith-paneCornerRadius'],'4px');
 assert.equal(props['--lith-floatingToolChrome'],'1');
 assert.equal(props['--lith-font-mono'],'"Iosevka Term",ui-monospace,SFMono-Regular,Menlo,monospace');
 assert.equal(props['--lith-font-ui'],'-apple-system,BlinkMacSystemFont,sans-serif');
 assert.equal(style.fontSize,'14px');
});
test('extensions list installed themes and select one by file name',()=>{
 const c=vm.createContext({});vm.runInContext(runtime,c);
 vm.runInContext(`lith.commands.register({id:'pick',title:'Pick',run(file){lith.theme.select(file);return lith.theme.available().length;}});__lithDispatch({op:'init',state:{},themes:[{file:'moss.json',id:'Moss',current:true}]})`,c);
 const reply=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'pick',argument:'sakura.json'})`,c));
 assert.equal(reply.result,1);assert.deepEqual(reply.effects,[{op:'theme-select',file:'sakura.json'}]);
 const bad=JSON.parse(vm.runInContext(`__lithDispatch({op:'invoke',command:'pick',argument:'../etc/passwd'})`,c));
 assert.equal(bad.ok,false);assert.deepEqual(bad.effects,[]);
 vm.runInContext(`__lithDispatch({op:'theme',theme:{id:'Sakura'},themes:[{file:'moss.json'},{file:'sakura.json'}]})`,c);
 assert.equal(vm.runInContext('lith.theme.available().length',c),2);
});
