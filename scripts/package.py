#!/usr/bin/env python3
"""Package the verified local build and SDK. This does not notarize or publish."""
from pathlib import Path
import subprocess,shutil,json,hashlib
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'build/distribution';OUT.mkdir(parents=True,exist_ok=True)
app=ROOT/'build/Lith.app'
subprocess.run(['codesign','--verify','--strict',str(app)],check=True)
subprocess.run(['ditto','-c','-k','--sequesterRsrc','--keepParent',str(app),str(OUT/'Lith-0.1.0-macOS-arm64.zip')],check=True)
packed=subprocess.run(['npm','pack',str(ROOT/'sdk'),'--pack-destination',str(OUT),'--json'],capture_output=True,text=True,check=True)
tar=json.loads(packed.stdout)[0]['filename']
starter=OUT/'extension-starter';starter.mkdir(exist_ok=True)
(starter/'package.json').write_text(json.dumps({'name':'lith-extension-starter','private':True,'type':'module','scripts':{'build':'esbuild index.ts --bundle --format=iife --platform=neutral --target=es2022 --outfile=package/index.js'},'dependencies':{'@lith/sdk':'file:../'+tar},'devDependencies':{'esbuild':'0.28.2','typescript':'7.0.2'}},indent=2))
(starter/'index.ts').write_text("""import {lith,ui} from '@lith/sdk';
lith.commands.register({id:'hello.open',title:'Hello from my extension',run(){
 lith.panels.show({id:'hello',title:'Hello',reveal:true,view:ui.column(
   ui.text('Written in TypeScript','title'),ui.text('These are native controls. No HTML needed.'))});
}});
""")
(starter/'package').mkdir(exist_ok=True)
(starter/'package/manifest.json').write_text(json.dumps({'id':'example.hello','apiVersion':1,'entry':'index.js','capabilities':['panels']},indent=2))
(starter/'README.txt').write_text('Run npm install, then npm run build. In Lith choose File > Install Extension and select the package folder. Open Commands and choose Hello from my extension. No Coil compiler or Lith rebuild is needed.\n')
shutil.copy2(ROOT/'docs/extensions.md',OUT/'EXTENSIONS.md')
shutil.copy2(ROOT/'docs/validation.md',OUT/'VALIDATION.md')
(OUT/'README.txt').write_text('Lith development build 0.1.0, Apple silicon macOS 14+. Locally signed, not notarized. The app bundle includes its native helpers and Ghostty resources. The SDK and starter are included for local extension authoring. No publication or notarization is performed by this packaging script.\n')
checks={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in OUT.iterdir() if p.is_file() and p.suffix in ['.zip','.tgz']}
(OUT/'sha256.json').write_text(json.dumps(checks,indent=2))
print(OUT)
