import 'dotenv/config';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
function run(program,args){const r=spawnSync(program,args,{stdio:'inherit',cwd:root,windowsHide:true});if(r.error||r.status!==0){console.error('No se completó la preparación:',r.error?.message||'revisa el error anterior.');process.exit(1);}}
const python=process.env.PYTHON_PATH||(process.platform==='win32'?'python':'python3');
const venv=path.join(root,'.venv');
console.log('Preparando el transcriptor local. Necesita Python 3.10 o superior e Internet para descargar el modelo.');
run(python,['-m','venv',venv]);
const executable=path.join(venv,process.platform==='win32'?'Scripts/python.exe':'bin/python');
run(executable,['-m','pip','install','-r','server/python/requirements.txt']);
const data=process.env.RESUMEN_DATA_DIR||path.join(process.env.APPDATA||os.homedir(),'ResumenLabs');
run(executable,['server/python/transcribe.py','--model-dir',process.env.WHISPER_MODEL_DIR||path.join(data,'models','small'),'--download','small']);
console.log('Modelo preparado. Reinicia Resumen Labs y comprueba el transcriptor.');
