import {afterEach,beforeEach,expect,it} from 'vitest';
import {spawn,spawnSync,type ChildProcess} from 'node:child_process';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';

const python=process.env.PYTHON_PATH||(process.platform==='win32'?'python':'python3');
const hasPython=spawnSync(python,['--version'],{windowsHide:true}).status===0;
const script=fileURLToPath(new URL('../server/python/prepare_voices.py',import.meta.url));
const voice='es_ES-davefx-medium';
let directory:string,fixtures:string,voices:string;
const children:ChildProcess[]=[];

beforeEach(async()=>{
 directory=await mkdtemp(path.join(os.tmpdir(),'voice-preparation-'));
 fixtures=path.join(directory,'fixtures');voices=path.join(directory,'voices');
 await mkdir(path.join(fixtures,'piper'),{recursive:true});await mkdir(voices);
 // Only downloads/model loading are controlled here. The shipped Python
 // preparation script, file operations, locking and killed process are real.
 await writeFile(path.join(fixtures,'sitecustomize.py'),String.raw`
import io, os, pathlib, urllib.request
def fixture_urlopen(url, timeout=None):
    root = pathlib.Path(os.environ['RESUMEN_VOICE_FIXTURE'])
    (root / 'card-requested').write_text(str(url))
    return io.BytesIO(b'Official voice card fixture')
urllib.request.urlopen = fixture_urlopen
`);
 await writeFile(path.join(fixtures,'piper','__init__.py'),String.raw`
import json, pathlib
class PiperVoice:
    @staticmethod
    def load(model):
        path = pathlib.Path(model)
        if path.read_bytes() != b'VALID MODEL':
            raise ValueError('Interrupted or invalid ONNX fixture')
        config = json.loads(pathlib.Path(str(path) + '.json').read_text())
        if config.get('voice') != path.name.removesuffix('.onnx'):
            raise ValueError('Invalid configuration fixture')
        return object()
`);
 await writeFile(path.join(fixtures,'piper','download_voices.py'),String.raw`
import json, os, pathlib, time
def download_voice(voice, download_dir):
    root = pathlib.Path(os.environ['RESUMEN_VOICE_FIXTURE'])
    mode = os.environ.get('VOICE_FIXTURE_MODE', 'success')
    (root / 'download-requested').write_text(str(download_dir))
    model = pathlib.Path(download_dir) / (voice + '.onnx')
    # Match Piper 1.3: a nonempty existing model is skipped, even if truncated.
    if not model.exists() or model.stat().st_size == 0:
        model.write_bytes(b'PARTIAL')
        if mode == 'wait':
            (root / 'download-started').write_text(str(model))
            while True:
                time.sleep(0.03)
        if mode == 'fail':
            raise RuntimeError('Fixture network interruption')
        model.write_bytes(b'BROKEN' if mode == 'invalid' else b'VALID MODEL')
    pathlib.Path(str(model) + '.json').write_text(json.dumps({'voice': voice}))
`);
});
afterEach(async()=>{
 for(const child of children.splice(0)){if(child.exitCode===null&&child.signalCode===null){child.kill('SIGKILL');await new Promise<void>(resolve=>child.once('close',()=>resolve()));}}
 await rm(directory,{recursive:true,force:true});
});

function run(mode='success'){
 const child=spawn(python,[script,'--directory',voices,voice],{windowsHide:true,env:{...process.env,PYTHONPATH:fixtures,PYTHONUTF8:'1',RESUMEN_VOICE_FIXTURE:fixtures,VOICE_FIXTURE_MODE:mode}});
 children.push(child);let output='';
 child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
 const result=new Promise<{code:number|null;output:string}>(resolve=>child.once('close',code=>resolve({code,output})));
 return {child,result};
}
async function waitFor(file:string,job:ReturnType<typeof run>){
 const deadline=Date.now()+15000;
 while(Date.now()<deadline){
  try{return await readFile(file,'utf8');}catch{}
  if(job.child.exitCode!==null||job.child.signalCode!==null){const result=await job.result;throw Error('The Python downloader exited before the interruption point: '+result.output.slice(-1000));}
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 throw Error('The real Python downloader did not reach the interruption point.');
}
async function oldFiles(){
 await writeFile(path.join(voices,voice+'.onnx'),'OLD PARTIAL');
 await writeFile(path.join(voices,voice+'.onnx.json'),JSON.stringify({voice,manual:'pronunciación editada'}));
 await writeFile(path.join(voices,voice+'.MODEL_CARD.txt'),'Mi nota de licencia');
 await writeFile(path.join(voices,'manual-project-notes.txt'),'conservar');
}

it.skipIf(!hasPython)('recupera una descarga terminada a la fuerza y conserva archivos anteriores y notas manuales',async()=>{
 await oldFiles();
 const first=run('wait'),partial=await waitFor(path.join(fixtures,'download-started'),first);
 expect(partial).toContain('.resumen-voice-preparation');
 expect(await readFile(path.join(voices,voice+'.onnx'),'utf8')).toBe('OLD PARTIAL');
 const concurrent=await run().result;
 expect(concurrent.code,concurrent.output).not.toBe(0);
 expect(concurrent.output).toContain('Ya hay una preparación');
 expect(await readFile(partial,'utf8')).toBe('PARTIAL');
 first.child.kill('SIGKILL');await first.result;
 // Unknown scratch content is never deleted as though it were our download.
 const manualStage=path.join(voices,'.resumen-voice-preparation','manual-folder');
 await mkdir(manualStage);await writeFile(path.join(manualStage,'keep.txt'),'manual');
 const resumed=await run().result;expect(resumed.code,resumed.output).toBe(0);
 expect(await readFile(path.join(voices,voice+'.onnx'),'utf8')).toBe('VALID MODEL');
 expect(await readdir(path.join(voices,'.resumen-voice-preparation'))).toEqual(['manual-folder']);
 expect(await readFile(path.join(manualStage,'keep.txt'),'utf8')).toBe('manual');
 const backups=path.join(voices,'.resumen-voice-backups');
 const [saved]=await readdir(backups);
 expect(await readFile(path.join(backups,saved,voice+'.onnx'),'utf8')).toBe('OLD PARTIAL');
 expect(JSON.parse(await readFile(path.join(backups,saved,voice+'.onnx.json'),'utf8')).manual).toBe('pronunciación editada');
 expect(await readFile(path.join(voices,voice+'.MODEL_CARD.txt'),'utf8')).toBe('Mi nota de licencia');
 expect(await readFile(path.join(voices,'manual-project-notes.txt'),'utf8')).toBe('conservar');
},30000);

it.skipIf(!hasPython)('reutiliza una voz cargable sin descargar ni sobrescribir su configuración editada',async()=>{
 await oldFiles();await writeFile(path.join(voices,voice+'.onnx'),'VALID MODEL');
 const before=await readFile(path.join(voices,voice+'.onnx.json'));
 const result=await run('invalid').result;expect(result.code,result.output).toBe(0);
 expect(await readFile(path.join(voices,voice+'.onnx.json'))).toEqual(before);
 await expect(readFile(path.join(fixtures,'download-requested'))).rejects.toMatchObject({code:'ENOENT'});
 await expect(readFile(path.join(fixtures,'card-requested'))).rejects.toMatchObject({code:'ENOENT'});
},30000);

it.skipIf(!hasPython)('un fallo de red conserva los archivos previos y el siguiente intento descarga de nuevo',async()=>{
 await oldFiles();const result=await run('fail').result;
 expect(result.code,result.output).not.toBe(0);
 expect(await readFile(path.join(voices,voice+'.onnx'),'utf8')).toBe('OLD PARTIAL');
 expect(await readdir(path.join(voices,'.resumen-voice-preparation'))).toEqual([]);
 const resumed=await run().result;expect(resumed.code,resumed.output).toBe(0);
 expect(await readFile(path.join(voices,voice+'.onnx'),'utf8')).toBe('VALID MODEL');
},30000);

it.skipIf(!hasPython)('rechaza un modelo que Piper no puede cargar sin publicarlo ni perder el anterior',async()=>{
 await oldFiles();const before=await readFile(path.join(voices,voice+'.onnx.json'));
 const result=await run('invalid').result;expect(result.code,result.output).not.toBe(0);
 expect(result.output).toContain('La voz descargada no pudo cargarse');
 expect(await readFile(path.join(voices,voice+'.onnx'),'utf8')).toBe('OLD PARTIAL');
 expect(await readFile(path.join(voices,voice+'.onnx.json'))).toEqual(before);
 expect(await readdir(path.join(voices,'.resumen-voice-preparation'))).toEqual([]);
},30000);
