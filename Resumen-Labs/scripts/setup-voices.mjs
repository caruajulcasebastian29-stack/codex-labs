import 'dotenv/config';
import {spawnSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const catalog=['es_ES-davefx-medium','es_ES-sharvard-medium','es_MX-claude-high','es_AR-daniela-high'];
const requested=process.argv.slice(2),models=requested.length?requested:catalog;
if(models.some(m=>!catalog.includes(m))){console.error('Modelo fuera del catálogo:',catalog.join(', '));process.exit(1);}
function run(exe,args){const r=spawnSync(exe,args,{stdio:'inherit',cwd:root,windowsHide:true});if(r.error||r.status!==0){console.error('No se completó la preparación de voces.');process.exit(1);}}
const python=process.env.PYTHON_PATH||(process.platform==='win32'?'python':'python3'),venv=path.join(root,'.venv-voices');
run(python,['-m','venv',venv]);const executable=path.join(venv,process.platform==='win32'?'Scripts/python.exe':'bin/python');
run(executable,['-m','pip','install','piper-tts==1.3.0']);
const data=process.env.RESUMEN_DATA_DIR||path.join(process.env.APPDATA||os.homedir(),'ResumenLabs'),voices=process.env.PIPER_VOICES_DIR||path.join(data,'models','voices');
run(executable,['server/python/prepare_voices.py','--directory',voices,...models]);
console.log('Voces preparadas. Pulsa Comprobar voces en Resumen Labs.');
