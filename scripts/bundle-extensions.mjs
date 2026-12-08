import {build} from 'esbuild';
import {mkdir,copyFile,readFile,writeFile,readdir} from 'node:fs/promises';
for(const name of ['essentials','editor','workbench','lab','themes']){
 const out=`build/extensions/${name}`;await mkdir(out,{recursive:true});
 await build({entryPoints:[`extensions/${name}/index.ts`],bundle:true,format:'iife',platform:'neutral',loader:{'.py':'text'},external:['node:*'],target:'es2022',outfile:`${out}/index.js`});
 await copyFile(`extensions/${name}/manifest.json`,`${out}/manifest.json`);
 await copyFile('sdk/web.js',`${out}/web.js`);
}
await copyFile('extensions/essentials/welcome.html','build/extensions/essentials/welcome.html');
await copyFile('extensions/themes/themes.html','build/extensions/themes/themes.html');
for(const file of ['editor.html','editor.css'])await copyFile(`extensions/editor/${file}`,`build/extensions/editor/${file}`);
const editorBuild=await build({entryPoints:['extensions/editor/editor.ts'],bundle:true,format:'iife',platform:'browser',target:'safari17',outfile:'build/extensions/editor/editor.js',legalComments:'eof',minify:true,metafile:true});

const packages=new Set();
for(const input of Object.keys(editorBuild.metafile.inputs)){
 if(!input.startsWith('node_modules/'))continue;
 const parts=input.slice('node_modules/'.length).split('/');
 packages.add(parts[0].startsWith('@')?parts.slice(0,2).join('/'):parts[0]);
}
const notices=[];
for(const name of [...packages].sort()){
 const dir=`node_modules/${name}`,meta=JSON.parse(await readFile(`${dir}/package.json`,'utf8'));
 const licenses=(await readdir(dir)).filter(file=>/^licen[cs]e(?:\.|$)/i.test(file));
 if(!licenses.length)throw Error(`Missing license notice for ${name}`);
 notices.push(`${name} ${meta.version}\n${(await Promise.all(licenses.map(file=>readFile(`${dir}/${file}`,'utf8')))).join('\n')}`);
}
await writeFile('build/extensions/editor/THIRD-PARTY-NOTICES.txt',notices.join('\n\n---\n\n'));

const labOut='build/extensions/lab';
await build({entryPoints:['extensions/lab/part.ts'],bundle:true,platform:'browser',target:'safari17',minify:true,outfile:labOut+'/part.js'});
await copyFile('extensions/lab/part.css',labOut+'/part.css');
const layouts=JSON.parse(await readFile('extensions/lab/layout.json','utf8'));
for(const [scene,parts] of Object.entries(layouts)){
  for(const {key,role,title} of parts){
    await writeFile(labOut+'/'+scene+'-'+key+'.html',`<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="part.css"><body data-scene="${scene}" data-key="${key}" data-role="${role}"><main></main><output role="status"></output><script src="web.js"></script><script src="part.js"></script></body></html>`);
  }
  // Saved workspaces from the original single-pane demo can open the new canvas layout.
  await writeFile(labOut+'/'+scene+'.html',`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="part.css"><button>Open ${scene} panes</button><script src="web.js"></script><script>document.querySelector('button').onclick=()=>lithPanel.command('${scene}.open')</script>`);
}
await build({entryPoints:['extensions/lab/project/page.ts'],bundle:true,platform:'browser',target:'safari17',minify:true,outfile:labOut+'/project.js'});
const projectLayouts=JSON.parse(await readFile('extensions/lab/project/layout.json','utf8'));
await copyFile('extensions/lab/project/project.css',labOut+'/project.css');
for(const [key,part] of Object.values(projectLayouts).flatMap(Object.entries)){
  await writeFile(labOut+'/project-'+key+'.html',`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="part.css"><link rel="stylesheet" href="project.css"><body data-key="${key}" style="--part:var(--lith-${part.headerColor},var(--lith-surface))"><main></main><output role="status"></output><script src="web.js"></script><script src="project.js"></script></body></html>`);
}
