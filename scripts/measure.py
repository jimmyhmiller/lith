#!/usr/bin/env python3
"""Repeatable idle-memory workload, with isolated sessions and local-only pages."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import functools,json,os,socket,struct,subprocess,tempfile,threading,time,uuid
ROOT=Path(__file__).resolve().parents[1]; OUT=ROOT/'build/validation';OUT.mkdir(parents=True,exist_ok=True)
root=Path(tempfile.mkdtemp(prefix='lith-memory-',dir='/tmp'))
env=os.environ|{'LITH_DATA_DIR':str(root),'LITH_SESSION_DIR':str(root/'sessions')}
class Quiet(SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Quiet,directory=str(ROOT/'fixtures')))
threading.Thread(target=server.serve_forever,daemon=True).start()
panes=[]
for i in range(25):
 panes.append({'id':str(uuid.uuid4()).upper(),'title':f'Workload {i}','kind':0 if i<20 else 1,'project':0,'target':str(root) if i<20 else f'http://127.0.0.1:{server.server_port}/web.html?p={i}','x':24+(i%5)*704,'y':24+(i//5)*524,'w':680,'h':500})
(root/'layout.json').write_text(json.dumps({'version':2,'selected':0,'workspace':0,'projects':[{'id':str(uuid.uuid4()).upper(),'name':'Isolated memory workload','directory':str(root)}],'workspaces':[{'name':'Main','hidden':[]}],'panes':panes,'extensions':{}}))
ext=root/'extensions/test.memory';ext.mkdir(parents=True)
(ext/'manifest.json').write_text(json.dumps({'id':'test.memory','apiVersion':1,'entry':'index.js','capabilities':['panels']}))
(ext/'index.js').write_text("lith.commands.register({id:'open',title:'Open workload panels',run(){for(let i=0;i<3;i++)lith.panels.show({id:'p'+i,title:'Native panel '+i,view:{type:'text',text:'Memory workload native view'}})}});")

def cli(*args):
 p=subprocess.run([ROOT/'build/lith',*args],env=env,capture_output=True,text=True,timeout=10)
 if p.returncode:raise RuntimeError(p.stdout)
 return json.loads(p.stdout)

def processes():
 result=[]
 for line in subprocess.check_output(['ps','-axo','pid,ppid,rss,pcpu,command'],text=True).splitlines()[1:]:
  fields=line.strip().split(None,4)
  if len(fields)==5:result.append({'pid':int(fields[0]),'ppid':int(fields[1]),'rssKiB':int(fields[2]),'cpuPercent':float(fields[3]),'command':fields[4]})
 return result

before={p['pid'] for p in processes()}; process=None
try:
 with (OUT/'memory.log').open('w') as log:
  process=subprocess.Popen([ROOT/'build/Lith.app/Contents/MacOS/lith'],env=env,stdout=log,stderr=subprocess.STDOUT)
  for _ in range(300):
   try:
    status=cli('list')
    if len(status['panes'])==25 and all(not w['busy'] for w in status['extensions']):break
   except (RuntimeError,TimeoutError):pass
   time.sleep(.1)
  else:raise TimeoutError('workload startup')
  cold=processes()
  for pane in panes[20:]: cli('reveal',pane['id']);time.sleep(.5)
  cli('invoke','test.memory','open')
  for _ in range(100):
   if len(cli('list')['panes'])==28:break
   time.sleep(.1)
  else:raise TimeoutError('panels did not appear')
  time.sleep(3)
  sampled=processes()
  owned=[p for p in sampled if p['pid']==process.pid or p['ppid']==process.pid or (f'{root}/sessions/' in p['command'] and 'lith-session' in p['command'])]
  webkit=[p for p in sampled if p['pid'] not in before and 'com.apple.WebKit.' in p['command']]
  report={'workload':{'terminals':20,'browserPanes':5,'nativeExtensionPanels':3,'page':'local WebKit fixture; no sustained terminal output'},'guiPid':process.pid,'ownedProcesses':owned,'ownedRssMiB':round(sum(p['rssKiB'] for p in owned)/1024,1),'newWebKitProcesses':webkit,'newWebKitRssMiB':round(sum(p['rssKiB'] for p in webkit)/1024,1),'attribution':'New WebKit processes observed during the isolated run; OS attribution is not guaranteed. RSS is not unique physical memory.','dataRoot':str(root)}
  (OUT/'memory.json').write_text(json.dumps(report,indent=2));print(json.dumps({k:v for k,v in report.items() if k not in ['ownedProcesses','newWebKitProcesses']},indent=2))
finally:
 if process and process.poll() is None:
  try:
   with socket.socket(socket.AF_UNIX) as s:s.settimeout(2);s.connect(str(root/'control/socket'));s.sendall(b'{"op":"action","tag":99}\n');s.recv(4096)
   process.wait(timeout=10)
  except (OSError,subprocess.TimeoutExpired):process.terminate();process.wait(timeout=10)
 for path in (root/'sessions').glob('*.sock'):
  try:
   with socket.socket(socket.AF_UNIX) as s:s.settimeout(2);s.connect(str(path));s.sendall(struct.pack('!III',0x4a494d31,4,0));s.recv(1)
  except OSError:pass
 server.shutdown()
