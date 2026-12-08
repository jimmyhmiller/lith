#!/usr/bin/env node
// Build a standalone extension package from packages/NAME into build/packages/NAME.
//   --install  install it into the running Lith (which reloads extensions)
//   --watch    rebuild, and reinstall with --install, whenever the source changes
// Layout: index.ts is the worker entry; page.ts, if present, is bundled for the
// package's HTML as page.js; every other non-TypeScript file is copied as is.
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, readdirSync, rmSync, watch} from 'node:fs';
import {join} from 'node:path';

const args = process.argv.slice(2);
const name = args.find(arg => !arg.startsWith('--'));
const install = args.includes('--install'), watching = args.includes('--watch');
if (!name) throw Error('Usage: node scripts/package.mjs NAME [--install] [--watch]');
const source = join('packages', name), out = join('build/packages', name);
if (!existsSync(join(source, 'manifest.json'))) throw Error(`${source}/manifest.json does not exist`);

async function bundle() {
  rmSync(out, {recursive: true, force: true});
  mkdirSync(out, {recursive: true});
  await build({entryPoints: [join(source, 'index.ts')], bundle: true, format: 'iife', platform: 'neutral',
               target: 'es2022', outfile: join(out, 'index.js'), logLevel: 'warning'});
  if (existsSync(join(source, 'page.ts')))
    await build({entryPoints: [join(source, 'page.ts')], bundle: true, platform: 'browser', target: 'safari17',
                 minify: true, outfile: join(out, 'page.js'), logLevel: 'warning'});
  for (const file of readdirSync(source))
    if (!file.endsWith('.ts')) cpSync(join(source, file), join(out, file), {recursive: true});
  cpSync('sdk/web.js', join(out, 'web.js'));
  console.log(`built ${out}`);
}

function installIntoLith() {
  const cli = existsSync('build/lith') ? 'build/lith' : '/Applications/Lith.app/Contents/MacOS/lith-cli';
  let output;
  try { output = execFileSync(cli, ['install', out], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}); }
  catch (error) { throw Error(`Could not install ${name}: ${(error.stdout + error.stderr).trim() || error.message}`); }
  const reply = JSON.parse(output);
  if (reply.ok === false || reply.error) throw Error(`Lith refused ${out}: ${reply.error ?? JSON.stringify(reply)}`);
  console.log(`installed ${name} into the running Lith`);
}

async function once() {
  await bundle();
  if (install) installIntoLith();
}

await once();
if (watching) {
  let timer, running = Promise.resolve();
  console.log(`watching ${source}`);
  watch(source, {recursive: true}, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      running = running.then(once).catch(error => console.error(error.message));
    }, 150);
  });
}
