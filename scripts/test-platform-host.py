"""Run the Coil extension host and shipped workers in a disposable, windowless bundle."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json, os, plistlib, subprocess

root = Path(__file__).resolve().parents[1]
with TemporaryDirectory() as scratch:
    base = Path(scratch)
    contents = base/'PlatformTest.app/Contents'
    binary = contents/'MacOS/platform-test'
    binary.parent.mkdir(parents=True)
    shipped = root/'build/Lith.app/Contents'
    (contents/'Resources').symlink_to(shipped/'Resources')
    (binary.parent/'lith-extension-worker').symlink_to(shipped/'MacOS/lith-extension-worker')
    (contents/'Info.plist').write_bytes(plistlib.dumps({'CFBundleExecutable':'platform-test','CFBundlePackageType':'APPL','CFBundleIdentifier':'dev.lith.test.platform'}))
    subprocess.run(['coil','build','tests/platform_host.coil','-o',binary],cwd=root,check=True)
    data = base/'data'
    fixture = data/'extensions/test.platform'
    fixture.mkdir(parents=True)
    (data/'test-marker').touch()
    (data/'keybindings.json').write_text(json.dumps({'cmd+alt+t':{'extension':'test.platform','command':'increment'}}))
    (fixture/'manifest.json').write_text(json.dumps({'id':'test.platform','entry':'index.js','apiVersion':1,'capabilities':[]}))
    (fixture/'index.js').write_text("""
lith.workspace.onDidChange(()=>lith.storage.set('activated',lith.storage.get('activated',0)+1));
lith.panes.onDidChange(e=>lith.storage.set('event',e.type));
lith.commands.register({id:'increment',title:'Increment',run(){lith.storage.set('invocations',lith.storage.get('invocations',0)+1);}});
""")
    subprocess.run([binary],env=os.environ|{'LITH_DATA_DIR':str(data)},timeout=25,check=True)
print('Packaged host lifecycle, binding dispatch, disable, state preservation and re-enable passed')
