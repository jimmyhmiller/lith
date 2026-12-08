"""Exercise task execution through the shipped headless worker protocol."""
from pathlib import Path
import json
import os
import base64
import subprocess
import tempfile
import time

root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as directory:
    entry = Path(directory) / "commands.js"
    entry.write_text("""
    lith.commands.register({id:'start',title:'Start',run:()=>lith.tasks.start('/bin/sleep',['20'])});
    lith.commands.register({id:'print',title:'Print',run:()=>lith.tasks.start('/bin/echo',['日本語'])});
    lith.commands.register({id:'cancel',title:'Cancel',run:id=>lith.tasks.cancel(id)});
    lith.commands.register({id:'status',title:'Status',run:id=>lith.tasks.status(id)});
    """)
    with subprocess.Popen([root/'build/lith-extension-worker', root/'sdk/runtime.js', entry],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as worker:
        def send(**request):
            worker.stdin.write(json.dumps(request)+'\n')
            worker.stdin.flush()
            return json.loads(worker.stdout.readline())
        send(op='init', capabilities=[], state={})
        assert not send(op='invoke', command='start', workspace={'directory':directory})['ok']
        send(op='init', capabilities=['tasks.run'], state={})
        def invoke(command, argument=None):
            reply = send(op='invoke', command=command, argument=argument, workspace={'directory':directory})
            assert reply['ok'], reply
            return reply['result']
        printed = invoke('print')
        data = bytearray()
        for _ in range(100):
            status = invoke('status',printed)
            data.extend(base64.b64decode(status.get('output','')))
            if status['state']=='exited': break
            time.sleep(.01)
        assert data.decode()=='日本語\n' and status['exitCode']==0
        task = invoke('start')
        time.sleep(3.1)
        assert invoke('status',task)['state']=='running'
        status = invoke('cancel',task)
        for _ in range(100):
            if status['state']=='exited': break
            time.sleep(.02)
            status = invoke('status',task)
        assert status['state']=='exited', status
        invoke('start')
        def child(pid):
            return int(subprocess.check_output(['pgrep','-P',str(pid)],text=True).split()[0])
        supervisor = child(worker.pid)
        process = child(supervisor)
        worker.kill()
        worker.wait(timeout=5)
        for _ in range(200):
            try: os.kill(process,0)
            except ProcessLookupError: break
            time.sleep(.01)
        else: raise AssertionError('Task survived its worker')
        worker.stdin.close()
        worker.wait(timeout=5)
print('Task capability, long-running execution, status and cancellation passed')
