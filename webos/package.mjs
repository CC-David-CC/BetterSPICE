// Build the installed editor and record every byte for the WebOS parent.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {cp, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../',import.meta.url));
const ui = path.join(root,'ui');
const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const out = path.resolve(process.argv[2]);
if (out.startsWith(root) || git('status','--porcelain')) throw Error('Use a committed checkout and a new external output directory.');
const pin = git('rev-parse','HEAD');
execFileSync('node',['../scripts/ensure-wasm.mjs'],{cwd:ui,stdio:'inherit',env:{...process.env,npm_lifecycle_event:'prebuild'}});
execFileSync('npm',['exec','--','tsc','--noEmit'],{cwd:ui,stdio:'inherit'});
execFileSync('npm',['exec','--','vite','build','--mode','webos'],{cwd:ui,stdio:'inherit'});
await mkdir(out);
await cp(path.join(ui,'dist-webos'),path.join(out,'native'),{recursive:true});
await cp(path.join(root,'webos/index.mjs'),path.join(out,'index.mjs'));
await cp(path.join(root,'LICENSE'),path.join(out,'native/LICENSE'));
const repo = 'https://github.com/CC-David-CC/BetterSPICE';
await writeFile(path.join(out,'native/source.html'),'<!doctype html><meta charset=utf-8><title>Analog Workbench source</title><h1>Analog Workbench</h1><p>Modified for WebOS. Based on BetterSPICE, <a href="https://github.com/arwidcool/BetterSPICE">https://github.com/arwidcool/BetterSPICE</a>.</p><p><a href="'+repo+'/archive/'+pin+'.tar.gz">Download the corresponding source</a> · <a href="./LICENSE">License</a> · <a href="./notices.html">Third-party notices</a></p>');
const files = [];
async function inventory(directory) {
  for (const entry of await readdir(path.join(out,directory),{withFileTypes:true})) {
    const name = path.posix.join(directory,entry.name);
    if (entry.isDirectory()) await inventory(name);
    else if (entry.isFile()) {
      const bytes = await readFile(path.join(out,name));
      files.push({path:name,bytes:bytes.length,sha256:sha(bytes)});
    } else throw Error('Unexpected package entry '+name);
  }
}
await inventory('');
if (!files.some(f=>f.path.endsWith('.wasm')) || git('rev-parse','HEAD')!==pin || git('status','--porcelain')) throw Error('Incomplete or changed source build.');
await writeFile(path.join(out,'component-build.json'),JSON.stringify({component:'analog-workbench',sourceCommit:pin,files}));
