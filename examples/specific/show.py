"""Open the three domain workbenches in an isolated Lith profile."""
import json, os, subprocess, sys, time, uuid
from pathlib import Path

project=Path(__file__).resolve().parent
repo=project.parents[1]
profile=Path.home()/'Library/Application Support/Lith Field Collection'
profile.mkdir(parents=True,exist_ok=True)
env=os.environ|{'LITH_DATA_DIR':str(profile),'LITH_SESSION_DIR':str(profile/'sessions')}
app=repo/'build/Lith.app'
cli=repo/'build/lith'
def live():
    r=subprocess.run([cli,'list'],env=env,capture_output=True,text=True)
    return json.loads(r.stdout) if not r.returncode else None
if live(): print('Field Collection is open');sys.exit()
layout=profile/'layout.json'
names=['Benchmark bench','Query lens','Route desk']
modes=['benchmark','query','routes']
if layout.exists():state=json.loads(layout.read_text())
else:
    state=dict(version=2,selected=0,workspace=0,themePath=str(repo/'themes/light-table.json'),projects=[],workspaces=[dict(name='Field Collection',hidden=[])],panes=[])
    for i,name in enumerate(names):
        state['projects'].append(dict(id=str(uuid.uuid4()).upper(),name=name,directory=str(project),cameraX=0,cameraY=0,cameraZoom=1,shortcutGuideIntroduced=True))
        state['panes'].append(dict(id=str(uuid.uuid4()).upper(),kind=1,title=name,project=i,x=16,y=16,w=920,h=680,target='',group=''))
# Version-1 profiles name each pane's canvas 'workspace'; Lith converts them on launch.
owner='project' if state['version']==2 else 'workspace'

definitions=json.loads((repo/'extensions/lab/layout.json').read_text())
project_tools=json.loads((repo/'extensions/lab/project/layout.json').read_text())
scenes=['bench','query','flask']
for pane in list(state['panes']):
    if pane['title'] not in names or pane['kind'] not in (1,3,4):
        continue
    scene=scenes[names.index(pane['title'])]
    state['panes'].remove(pane)
    if scene=='query':
        entries=[(scene+'-'+p['key'],p,p['role']+'Surface') for p in definitions[scene]]
    else:
        entries=[('project-'+key,p,p['headerColor']) for key,p in project_tools[scene].items()]
    for key,part,color in entries:
        target=dict(extension='lith.lab',id=key,path=key+'.html',headerColor=color)
        state['panes'].append(dict(id=str(uuid.uuid4()).upper(),kind=4,title=part['title'],
            **{owner:pane[owner]},x=part['x'],y=part['y'],w=part['width'],h=part['height'],
            group='',target=json.dumps(target)))
layout.write_text(json.dumps(state))
with (profile/'lith.log').open('a') as log:
    proc=subprocess.Popen([repo/'build/Lith.app/Contents/MacOS/lith'],env=env,stdout=log,stderr=log,start_new_session=True)
for _ in range(60):
    state=live()
    if state:break
    if proc.poll() is not None:raise RuntimeError('Lith exited')
    time.sleep(.1)
else:raise RuntimeError('Lith failed to open')
print([s['name'] for s in state['projects']],len(state['panes']),'panes')
