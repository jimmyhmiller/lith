#!/usr/bin/env python3
"""Package the Coil application and its native resources. No application logic here."""
from pathlib import Path
import os, plistlib, shutil, subprocess
ROOT=Path(__file__).resolve().parents[1]
APP=ROOT/'build/Lith.app'
for sub in ['MacOS','Resources']:(APP/'Contents'/sub).mkdir(parents=True,exist_ok=True)
subprocess.run(['npm','run','build:sdk'],cwd=ROOT,check=True)
subprocess.run(['coil','build','--release','--target','aarch64-apple-macosx14.0','-o','build/lith-next'],cwd=ROOT,env=os.environ|{'MACOSX_DEPLOYMENT_TARGET':'14.0'},check=True)
(ROOT/'build/lith-next').replace(APP/'Contents/MacOS/lith')
identity=os.environ.get('LITH_SIGN_IDENTITY')
if not identity:
 identities=subprocess.run(['security','find-identity','-v','-p','codesigning'],capture_output=True,text=True).stdout
 identity='TerminalBevy Local Signing' if 'TerminalBevy Local Signing' in identities else '-'
for name in ['lith-session','lith-extension-worker','lith']:
 bundle_name='lith-cli' if name=='lith' else name
 next_binary=APP/'Contents/MacOS'/(bundle_name+'.next')
 shutil.copy2(ROOT/'build'/name,next_binary)
 subprocess.run(['codesign','--force','--sign',identity,'--identifier','dev.lith.'+name,str(next_binary)],check=True)
 next_binary.replace(APP/'Contents/MacOS'/bundle_name)
shutil.copy2(ROOT/'sdk/runtime.js',APP/'Contents/Resources/runtime.js')
shutil.copytree(ROOT/'build/extensions',APP/'Contents/Resources/extensions',dirs_exist_ok=True)
shutil.copytree(ROOT/'themes',APP/'Contents/Resources/themes',dirs_exist_ok=True)
shutil.copytree(ROOT/'config',APP/'Contents/Resources/config',dirs_exist_ok=True)
shutil.copytree(ROOT/'build/ghostty/share/ghostty',APP/'Contents/Resources/ghostty',dirs_exist_ok=True)
# What an agent asked to make a plugin reads.
shutil.copytree(ROOT/'docs',APP/'Contents/Resources/docs',dirs_exist_ok=True)
(APP/'Contents/Resources/sdk').mkdir(exist_ok=True)
for name in ['web.js','web.d.ts']:shutil.copy2(ROOT/'sdk'/name,APP/'Contents/Resources/sdk'/name)
shutil.copytree(ROOT/'sdk/src',APP/'Contents/Resources/sdk/src',dirs_exist_ok=True)
shutil.copytree(ROOT/'fixtures',APP/'Contents/Resources/fixtures',dirs_exist_ok=True)
with (APP/'Contents/Info.plist').open('wb') as f:
 plistlib.dump(plistlib.loads((ROOT/'config/embedded-info.plist').read_bytes())|{'CFBundleIdentifier':'dev.lith.app','CFBundleName':'Lith','CFBundleShortVersionString':'0.1.0','CFBundleVersion':'1','LSApplicationCategoryType':'public.app-category.developer-tools','CFBundleExecutable':'lith','CFBundlePackageType':'APPL','NSPrincipalClass':'NSApplication','NSHighResolutionCapable':True,'LSMinimumSystemVersion':'14.0','NSAppTransportSecurity':{'NSAllowsLocalNetworking':True}},f)
for item in [APP]:
 subprocess.run(['codesign','--force','--sign',identity,str(item)],check=True)
subprocess.run(['codesign','--verify','--strict',str(APP)],check=True)
print(APP)
