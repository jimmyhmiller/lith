"""Open the Ridgeline demo with its own Lith profile and session directory."""
import json, os, socket, subprocess, sys, time, uuid
from pathlib import Path
from urllib.request import urlopen
project=Path(__file__).resolve().parent
repo=project.parents[1]
profile=Path.home()/'Library/Application Support/Lith Ridgeline'
profile.mkdir(parents=True,exist_ok=True)
env=os.environ|{'LITH_DATA_DIR':str(profile),'LITH_SESSION_DIR':str(profile/'sessions')}
app=repo/'build/Lith.app'
cli=repo/'build/lith'
def state():
    p=subprocess.run([cli,'list'],env=env,capture_output=True,text=True)
    return json.loads(p.stdout) if p.returncode==0 else None
if state():
    print('Ridgeline is already running');sys.exit(0)
portfile=profile/'preview-port'
def alive():
    try:
        with urlopen(f'http://127.0.0.1:{int(portfile.read_text())}/',timeout=.5) as r:
            return b'Ridgeline' in r.read()
    except (OSError,ValueError):return False
if not alive():
    portfile.unlink(missing_ok=True)
    with (profile/'preview.log').open('a') as log:
        server=subprocess.Popen([sys.executable,project/'preview.py',portfile],cwd=project,stdout=log,stderr=log,start_new_session=True)
    for _ in range(50):
        if alive():break
        time.sleep(.1)
    else:raise RuntimeError('Preview did not start')
url=f'http://127.0.0.1:{portfile.read_text()}/'
theme=json.loads((repo/'themes/linen.json').read_text())
theme['id']='Ridgeline · Survey Paper'
theme['colors'].update(canvas='#CED6C6',sidebar='#E3E7DB',surface='#FAF8F0',text='#223C31',muted='#58695A',accent='#A84C29',toolbar='#E9EBDF',paneHeader='#F1F1E6',selection='#ECD8BB',canvasShadow='#52664E',terminalBackground='#192E27',terminalForeground='#E0EAD6',terminalCursor='#EBA373')
theme_path=profile/'survey-paper.json'
if not theme_path.exists():theme_path.write_text(json.dumps(theme,indent=2))
layoutfile=profile/'layout.json'
if not layoutfile.exists():
    tasks=[dict(id=i+1,title=t,done=i==0) for i,t in enumerate(['Check the elevation profile','Review the Granite Pass advisory','Test trail filters at narrow widths'])]
    workstate={'tasks:'+str(project):tasks}
    def pane(kind,title,target,x,y,w,h):
        return dict(id=str(uuid.uuid4()).upper(),project=0,kind=kind,title=title,target=target,x=x,y=y,w=w,h=h,group='Trail guide')
    worker=app/'Contents/MacOS/lith-extension-worker'
    req=[dict(op='init',state=workstate,theme=theme,capabilities=['panels']),dict(op='invoke',command='tasks.open',workspace={'directory':str(project),'index':0,'panes':[]})]
    result=subprocess.run([worker,app/'Contents/Resources/runtime.js',app/'Contents/Resources/extensions/workbench/index.js'],input=''.join(json.dumps(r)+'\n' for r in req),text=True,capture_output=True,check=True)
    panel=json.loads(result.stdout.splitlines()[-1])['effects'][0]|{'extension':'lith.workbench','worker':2}
    panes=[pane(4,'Source · Trail styles',json.dumps(dict(extension='lith.editor',id='editor',path='editor.html')),16,16,650,500),pane(1,'Live trail guide',url,680,16,550,585),pane(0,'Project shell',str(project),16,530,650,290),pane(3,'Release checklist',json.dumps(panel),680,615,550,430)]
    layout=dict(version=2,selected=0,workspace=0,themePath=str(theme_path),projects=[dict(id=str(uuid.uuid4()).upper(),name='Ridgeline · Trail desk',directory=str(project),cameraX=0,cameraY=0,cameraZoom=.78)],workspaces=[dict(name='Main',hidden=[])],panes=panes,extensions={'lith.workbench':workstate,'lith.editor':{'editor:'+str(project):{'last':'trail.css','drafts':{}}}})
else:
    layout=json.loads(layoutfile.read_text())
    for pane_data in layout['panes']:
        if pane_data['kind']==1 and pane_data['title']=='Live trail guide':pane_data['target']=url
layoutfile.write_text(json.dumps(layout))
with (profile/'lith.log').open('a') as log:
    gui=subprocess.Popen([app/'Contents/MacOS/lith'],env=env,stdout=log,stderr=log,start_new_session=True)
for _ in range(100):
    current=state()
    if current:break
    if gui.poll() is not None:raise RuntimeError((profile/'lith.log').read_text()[-1500:])
    time.sleep(.1)
else:raise RuntimeError('Workspace did not open')
print(current['theme']['id'],[p['title'] for p in current['panes']],url)
