#!/usr/bin/env python3
"""Exercise the shipped app in its own data/session root; leave evidence in build/validation."""
from pathlib import Path
import json, os, socket, struct, subprocess, tempfile, time
ROOT=Path(__file__).resolve().parents[1]
APP=ROOT/'build/Lith.app/Contents/MacOS/lith'
CLI=ROOT/'build/lith'
OUT=ROOT/'build/validation';OUT.mkdir(parents=True,exist_ok=True)
root=Path(tempfile.mkdtemp(prefix='lith-check-',dir='/tmp'))
env=os.environ|{'LITH_DATA_DIR':str(root),'LITH_SESSION_DIR':str(root/'sessions')}
results=[]
process=None

def check(name,condition):
 results.append({'test':name,'passed':bool(condition)})
 print(('PASS ' if condition else 'FAIL ')+name,flush=True)
 if not condition: raise AssertionError(name)

def cli(*args):
 p=subprocess.run([CLI,*args],env=env,capture_output=True,text=True,timeout=8)
 if p.returncode: raise RuntimeError(p.stdout+p.stderr)
 return json.loads(p.stdout)

def wait_for(fn,seconds=10):
 end=time.monotonic()+seconds
 while time.monotonic()<end:
  try:
   value=fn()
   if value:return value
  except (RuntimeError,FileNotFoundError,json.JSONDecodeError,KeyError): pass
  time.sleep(.1)
 raise TimeoutError('condition not reached')

def service_pids():
 return subprocess.run(['pgrep','-f',f'lith-session {root}/sessions/'],capture_output=True,text=True).stdout.split()

try:
 probe=OUT/'webkit.json'
 p=subprocess.run([APP,'--probe',str(root),str(probe)],env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=40)
 (OUT/'probe.log').write_text(p.stdout)
 check('native probe exits cleanly',p.returncode==0)
 native=json.loads(probe.read_text());results.extend(native)
 check('all native probe assertions pass',all(x['passed'] for x in native))
 saved=json.loads((root/'layout.json').read_text()); ids=[x['id'] for x in saved['panes']]
 pids=service_pids();check('terminal service survives GUI exit',len(pids)==1)
 test_extension=root/'extensions/test.failure';test_extension.mkdir(parents=True)
 (test_extension/'manifest.json').write_text(json.dumps({'id':'test.failure','apiVersion':1,'entry':'index.js','capabilities':['notifications']}))
 (test_extension/'index.js').write_text("lith.commands.register({id:'fail',title:'Fail test',run(){throw Error('deliberate test error')}});lith.commands.register({id:'hang',title:'Hang test',run(){while(true){}}});")
 with (OUT/'restart.log').open('w') as log:
  process=subprocess.Popen([APP],env=env,stdout=log,stderr=subprocess.STDOUT)
  restored=wait_for(lambda:cli('list'))
  check('same pane identities after restart',[x['id'] for x in restored['panes']]==ids)
  check('same terminal service PID after restart',service_pids()==pids)
  check('screen pin survives GUI restart',restored['panes'][1]['pinned'] and restored['panes'][1]['pinZoom']==saved['panes'][1]['pinZoom'])
  wait_for(lambda:all(not w['busy'] for w in cli('list')['extensions']))
  cli('invoke','lith.essentials','counter.increment')
  wait_for(lambda:json.loads((root/'layout.json').read_text())['extensions']['lith.essentials']['count']==2)
  check('TypeScript state restored and incremented',True)
  cli('invoke','lith.essentials','welcome.open')
  welcome=wait_for(lambda:next((x for x in cli('list')['panes'] if x['kind']==4),None))
  check('packaged HTML panel opened by TypeScript',bool(welcome))
  theme_id=cli('list')['theme']['id']
  (root/'themes/native-light.json').write_text('{invalid theme')
  time.sleep(1.3)
  check('invalid theme edit preserves the active theme',cli('list')['theme']['id']==theme_id)
  cli('invoke','test.failure','fail')
  wait_for(lambda:any('deliberate test error' in w['error'] for w in cli('list')['extensions']))
  check('extension exception leaves app responsive',True)
  cli('invoke','test.failure','hang')
  wait_for(lambda:any('timed out' in w['error'] for w in cli('list')['extensions']),seconds=8)
  check('unresponsive extension terminated without losing terminal',service_pids()==pids)
  duplicate=subprocess.run([APP],env=env,capture_output=True,text=True,timeout=8)
  check('a second launch brings the first forward',duplicate.returncode==0 and 'already open' in duplicate.stdout and process.poll() is None)
  # Quit uses the same native action as the menu; no signals touch the terminal service.
  with socket.socket(socket.AF_UNIX) as sock:
   sock.settimeout(5);sock.connect(str(root/'control/socket'));sock.sendall(b'{"op":"action","tag":99}\n')
   try:sock.recv(8192)
   except (TimeoutError,ConnectionResetError):pass
  process.wait(timeout=10);check('GUI exits cleanly after CLI quit',process.returncode==0);process=None
  check('last-good workspace backup exists',(root/'layout.previous.json').exists())
  (OUT/'layout.json').write_text((root/'layout.json').read_text())
finally:
 if process is not None and process.poll() is None: process.terminate();process.wait(timeout=10)
 # Only our isolated test sessions are stopped.
 for path in (root/'sessions').glob('*.sock'):
  try:
   with socket.socket(socket.AF_UNIX) as sock:
    sock.settimeout(2);sock.connect(str(path));sock.sendall(struct.pack('!III',0x4a494d31,4,0));sock.recv(1)
  except OSError:pass
 (OUT/'checks.json').write_text(json.dumps(results,indent=2))
 (OUT/'data-root.txt').write_text(str(root))
print(f'Evidence: {OUT}')
