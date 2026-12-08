#!/usr/bin/env python3
"""Restart only this checkout's Lith GUI through its control socket. Never signal services."""
from pathlib import Path
import os, socket, subprocess, time
ROOT=Path(__file__).resolve().parents[1]
APP=ROOT/'build/Lith.app'
BIN=str(APP/'Contents/MacOS/lith')
def pids():
 result=[]
 for line in subprocess.check_output(['ps','-Ao','pid=,comm='],text=True).splitlines():
  parts=line.strip().split(None,1)
  if len(parts)==2 and parts[1]==BIN:result.append(int(parts[0]))
 return result
if pids():
 data_root=Path(os.environ.get('LITH_DATA_DIR',str(Path.home()/'Library/Application Support/Lith')))
 try:
  with socket.socket(socket.AF_UNIX) as client:
   client.settimeout(5)
   client.connect(str(data_root/'control/socket'))
   client.sendall(b'{"op":"action","tag":99}\n')
   client.recv(8192)
 except OSError as error:
  raise SystemExit(f'Lith did not accept a graceful quit: {error}. Existing processes were left intact.')
 deadline=time.monotonic()+15
 while pids() and time.monotonic()<deadline:time.sleep(.1)
 if pids():raise SystemExit('Lith did not quit gracefully. Existing GUI was left intact; no second instance launched.')
env={k:os.environ[k] for k in ('HOME','USER','LOGNAME','SHELL','TMPDIR','LANG') if k in os.environ}
env['PATH']='/usr/bin:/bin:/usr/sbin:/sbin'
subprocess.run(['/bin/zsh','-lc','exec "$@"','lith-launch','/usr/bin/open','-n',str(APP),'--stdout','/tmp/lith.log','--stderr','/tmp/lith.log'],env=env,check=True)
time.sleep(1)
if len(pids())!=1:raise SystemExit('Lith failed to remain running. See /tmp/lith.log')
print('verified: Lith running, PID',pids()[0])
