"""Headless JavaScriptCore + Coil integration. No NSApplication or app launch."""
import json, pathlib, subprocess, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
class Worker:
 def __init__(self,root,extension='editor',caps=('workspace.read','workspace.write'),state=None,bundle=None):
  self.root=str(root)
  self.p=subprocess.Popen([str(ROOT/'build/lith-extension-worker'),str(ROOT/'sdk/runtime.js'),str(ROOT/(bundle or f'build/extensions/{extension}/index.js'))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
  self.send({'op':'init','state':state or {},'theme':{},'capabilities':list(caps)})
 def send(self,request):
  self.p.stdin.write(json.dumps(request)+'\n');self.p.stdin.flush()
  # A hung worker is a test failure, not an indefinitely blocked test runner.
  import select
  ready,_,_=select.select([self.p.stdout],[],[],5)
  if not ready:raise TimeoutError('Worker response timed out')
  return json.loads(self.p.stdout.readline())
 def invoke(self,command,argument=None):
  return self.send({'op':'invoke','command':command,'argument':argument,'workspace':{'directory':self.root}})
 def close(self):
  self.p.stdin.close()
  try:self.p.wait(timeout=3)
  except subprocess.TimeoutExpired:self.p.kill();self.p.wait();raise
  self.p.stdout.close()
class ExtensionTests(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.tmp.name)
  (self.root/'note.md').write_text('# Hello 日本語\n')
  self.worker=Worker(self.root)
 def tearDown(self):self.worker.close();self.tmp.cleanup()
 def test_async_read_write_and_conflict(self):
  opened=self.worker.invoke('editor.read','note.md');self.assertTrue(opened['ok']);file=opened['result']
  self.assertEqual(file['text'],'# Hello 日本語\n')
  saved=self.worker.invoke('editor.save',{'path':'note.md','text':'Changed\n','revision':file['revision']})
  self.assertTrue(saved['ok']);self.assertNotEqual(saved['result']['revision'],file['revision'])
  stale=self.worker.invoke('editor.save',{'path':'note.md','text':'Overwrite','revision':file['revision']})
  self.assertFalse(stale['ok']);self.assertEqual((self.root/'note.md').read_text(),'Changed\n')
 def test_external_edit_is_not_overwritten(self):
  file=self.worker.invoke('editor.read','note.md')['result'];(self.root/'note.md').write_text('external')
  reply=self.worker.invoke('editor.save',{'path':'note.md','text':'ours','revision':file['revision']})
  self.assertFalse(reply['ok']);self.assertEqual((self.root/'note.md').read_text(),'external')
 def test_new_file_requires_absence(self):
  reply=self.worker.invoke('editor.save',{'path':'new.txt','text':'new','revision':None});self.assertTrue(reply['ok'])
  reply=self.worker.invoke('editor.save',{'path':'new.txt','text':'oops','revision':None});self.assertFalse(reply['ok'])
 def test_paths_and_symlinks_stay_in_workspace(self):
  with tempfile.TemporaryDirectory() as other:
   outside=pathlib.Path(other)/'secret';outside.write_text('outside')
   (self.root/'escape').symlink_to(other,target_is_directory=True)
   for path in [str(outside),'../'+outside.parent.name+'/secret','escape/secret']:
    self.assertFalse(self.worker.invoke('editor.read',path)['ok'])
   self.assertFalse(self.worker.invoke('editor.save',{'path':'escape/new','text':'no','revision':None})['ok'])
   names=self.worker.invoke('editor.list','')['result'];self.assertNotIn('escape',[e['name'] for e in names])
 def test_no_write_capability(self):
  other=Worker(self.root,caps=['workspace.read'])
  try:
   self.assertTrue(other.invoke('editor.read','note.md')['ok'])
   self.assertFalse(other.invoke('editor.save',{'path':'new.txt','text':'no','revision':None})['ok'])
  finally:other.close()
 def test_binary_and_oversize_files_are_rejected(self):
  (self.root/'binary').write_bytes(b'\xff\xfe\x00')
  (self.root/'big').write_bytes(b'a'*131073)
  for name in ['binary','big']:self.assertFalse(self.worker.invoke('editor.read',name)['ok'])
 def test_multiple_drafts_restore_without_touching_files(self):
  for name in ['note.md','another.txt']:
   self.assertTrue(self.worker.invoke('editor.draft',{'path':name,'text':'unsaved','revision':None,'dirty':True})['ok'])
  state=self.worker.invoke('editor.boot')['state'];other=Worker(self.root,state=state)
  try:
   drafts=other.invoke('editor.boot')['result']['draft']['drafts'];self.assertEqual(set(drafts),{'note.md','another.txt'})
   self.assertEqual((self.root/'note.md').read_text(),'# Hello 日本語\n')
  finally:other.close()
 def test_workspace_scoped_native_checklist(self):
  other=Worker(self.root,'workbench',caps=['panels'])
  try:
   reply=other.invoke('tasks.add','Ship the editor');self.assertTrue(reply['ok'])
   view=reply['effects'][0]['view'];self.assertIn('progress',str(view));self.assertIn('toggle',str(view))
   reply=other.invoke('tasks.toggle',{'argument':1,'value':True});self.assertTrue(reply['ok'])
   task=reply['state']['tasks:'+str(self.root)][0];self.assertTrue(task['done'])
   other.root=str(self.root/'another');reply=other.invoke('tasks.open');self.assertIn('0 of 0',str(reply['effects']))
  finally:other.close()
class HackerNewsWorkerTests(unittest.TestCase):
 def test_feed_and_visit_in_the_real_worker(self):
  with tempfile.TemporaryDirectory() as tmp:
   worker=Worker(tmp,'hackernews',('panels','web.open'),bundle='build/packages/hackernews/index.js')
   try:
    self.assertEqual(worker.invoke('hackernews.state')['result'],{'feed':'top','visited':[]})
    self.assertTrue(worker.invoke('hackernews.feed','show')['ok'])
    self.assertFalse(worker.invoke('hackernews.feed','frontpage')['ok'])
    visit=worker.invoke('hackernews.visit',{'id':42,'url':'https://news.ycombinator.com/item?id=42','title':'HN'})
    self.assertTrue(visit['ok'],visit);self.assertEqual(visit['result'],[42])
    self.assertEqual(visit['effects'][0],{'op':'web','url':'https://news.ycombinator.com/item?id=42','title':'HN'})
    self.assertEqual(worker.invoke('hackernews.state')['result'],{'feed':'show','visited':[42]})
   finally:worker.close()
class ConsoleTests(unittest.TestCase):
 """What an extension prints, and where it failed, reach Lith's console."""
 def test_output_and_failures_come_back_with_their_place(self):
  with tempfile.TemporaryDirectory() as tmp:
   entry=pathlib.Path(tmp)/'index.js'
   entry.write_text("console.log('loaded');\n"
    "lith.commands.register({id:'x.say',title:'Say',run(v){console.warn('said',v,{n:1});return v;}});\n"
    "function deeper(){throw new Error('nope');}\n"
    "lith.commands.register({id:'x.fail',title:'Fail',run(){return deeper();}});\n")
   worker=Worker(tmp,caps=(),bundle=str(entry))
   try:
    said=worker.invoke('x.say',5)
    self.assertTrue(said['ok'])
    # Each reply carries only what was printed since the last one.
    self.assertEqual(said['logs'],[{'level':'warn','text':'said 5 {"n":1}'}])
    failed=worker.invoke('x.fail')
    self.assertFalse(failed['ok']);self.assertEqual(failed['error'],'Error: nope')
    self.assertIn('deeper@',failed['stack']);self.assertIn('index.js:3:',failed['stack'])
    self.assertNotIn('runtime.js',failed['stack'])
    self.assertEqual(worker.invoke('x.say',1)['logs'],[{'level':'warn','text':'said 1 {"n":1}'}])
   finally:worker.close()
 def test_printing_during_load_is_delivered(self):
  with tempfile.TemporaryDirectory() as tmp:
   entry=pathlib.Path(tmp)/'index.js'
   entry.write_text("console.log('loaded');\nlith.commands.register({id:'x.a',title:'A',run(){}});\n")
   p=subprocess.Popen([str(ROOT/'build/lith-extension-worker'),str(ROOT/'sdk/runtime.js'),str(entry)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
   p.stdin.write(json.dumps({'op':'init','state':{},'theme':{},'capabilities':[]})+'\n');p.stdin.flush()
   reply=json.loads(p.stdout.readline());p.stdin.close();p.wait(timeout=3);p.stdout.close()
   self.assertEqual(reply['logs'],[{'level':'log','text':'loaded'}])
if __name__=='__main__':unittest.main()
