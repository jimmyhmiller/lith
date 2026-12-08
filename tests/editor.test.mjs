import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Window} from 'happy-dom';
import {EditorView} from '@codemirror/view';
const wait=async predicate=>{for(let i=0;i<100;i++){if(predicate())return;await new Promise(r=>setTimeout(r,10));}throw Error('Editor condition timed out');};
async function boot(t){
 const window=new Window({url:'https://lith.local/editor.html',settings:{disableJavaScriptFileLoading:true,disableCSSFileLoading:true}});
 const files={'a.ts':{text:'const a = 1;\n',revision:'a1'},'b.md':{text:'# B\n',revision:'b1'}},drafts={};let sequence=0;
 window.document.write(readFileSync('extensions/editor/editor.html','utf8').replace(/<script[^>]*><\/script>/g,''));
 window.lithPanel={async command(command,arg){
  switch(command){
   case 'editor.boot':return {workspace:'/project',draft:{drafts,last:''}};
   case 'editor.list':return Object.keys(files).map(name=>({name,path:name,directory:false}));
   case 'editor.read':return structuredClone(files[arg]);
   case 'editor.draft':if(arg.dirty)drafts[arg.path]=structuredClone(arg);else delete drafts[arg.path];return null;
   case 'editor.save':if((files[arg.path]?.revision??null)!==arg.revision)throw Error('File changed on disk');files[arg.path]={text:arg.text,revision:String(++sequence)};return structuredClone(files[arg.path]);
   case 'editor.terminal':return null;
   default:throw Error(command);
  }
 }};
 window.eval(readFileSync('build/extensions/editor/editor.js','utf8'));
 await wait(()=>window.document.querySelector('#files button'));
 const view=EditorView.findFromDOM(window.document.querySelector('.cm-editor'));assert(view);
 t.after(async()=>{view.destroy();await window.happyDOM.close();});
 const clickFile=async name=>{[...window.document.querySelectorAll('#files button')].find(b=>b.textContent===name).click();await wait(()=>window.document.querySelector('#filename').textContent===name&&!window.document.querySelector('#save').disabled);};
 return {window,files,drafts,view,clickFile};
}
test('CodeMirror edits and saves workspace text through the extension API',async t=>{
 const {window,view,files,clickFile}=await boot(t);await clickFile('a.ts');
 assert.equal(view.state.doc.toString(),'const a = 1;\n');view.dispatch({changes:{from:10,to:11,insert:'2'}});
 assert.equal(window.document.querySelector('#dirty').textContent,'Edited');window.document.querySelector('#save').click();
 await wait(()=>window.document.querySelector('#status').textContent==='Saved');assert.equal(files['a.ts'].text,'const a = 2;\n');assert.equal(window.document.querySelector('#dirty').textContent,'');
});
test('switching files preserves unsaved drafts and starts a separate editor document',async t=>{
 const {view,drafts,clickFile}=await boot(t);await clickFile('a.ts');view.dispatch({changes:{from:0,to:view.state.doc.length,insert:'draft A'}});
 await clickFile('b.md');assert.equal(drafts['a.ts'].text,'draft A');assert.equal(view.state.doc.toString(),'# B\n');
 await clickFile('a.ts');assert.equal(view.state.doc.toString(),'draft A');
});
test('conflicts retain the edited buffer and leave the disk version alone',async t=>{
 const {window,view,files,clickFile}=await boot(t);await clickFile('a.ts');view.dispatch({changes:{from:0,to:view.state.doc.length,insert:'ours'}});
 files['a.ts']={text:'theirs',revision:'external'};window.document.querySelector('#save').click();await wait(()=>window.document.querySelector('#status').textContent.includes('File changed on disk'));
 assert.equal(view.state.doc.toString(),'ours');assert.equal(files['a.ts'].text,'theirs');assert.equal(window.document.querySelector('#dirty').textContent,'Edited');
});
test('conflict review requires an explicit choice before replacing disk content',async t=>{
 const {window,view,files,clickFile}=await boot(t);await clickFile('a.ts');view.dispatch({changes:{from:0,to:view.state.doc.length,insert:'ours'}});
 files['a.ts']={text:'theirs',revision:'external'};window.document.querySelector('#save').click();await wait(()=>!window.document.querySelector('#conflict').hidden);
 window.document.querySelector('#review').click();await wait(()=>!window.document.querySelector('#disk-version').hidden);
 assert.equal(window.document.querySelector('#disk-version').textContent,'theirs');assert.equal(files['a.ts'].text,'theirs');
 window.document.querySelector('#save-mine').click();await wait(()=>window.document.querySelector('#status').textContent==='Saved');assert.equal(files['a.ts'].text,'ours');
});
