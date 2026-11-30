import {RETRIEVAL_ARTIFACTS} from './retrieval-artifacts';
import {replaceFile} from './atomic-files';
import {spawn,execFile,type ChildProcess} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {access,mkdir,readFile,writeFile,rename,rm,stat,statfs,open} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import type {Engine} from './engine';
import {ProjectError} from './projects';
import {ComponentName,LOCAL_WRITER_MODEL,type ComponentJob,type ComponentsState} from '../../shared/src/components';
import {VoiceModelId} from '../../shared/src/voice-catalog';
import {EVIDENCE_ARTIFACTS} from './visual-entailment';

const appRoot=fileURLToPath(new URL('../..',import.meta.url));
const extractionScript=fileURLToPath(new URL('../powershell/extract-archive.ps1',import.meta.url));
const idling=():ComponentJob=>({status:'idle',component:null,phase:'idle',message:'Prepara los componentes desde estos botones. No necesitas abrir una terminal.',progress:null,bytes:0,totalBytes:null});
const SavedJob=z.object({status:z.enum(['idle','running','completed','failed','cancelled','interrupted']),component:z.union([ComponentName,z.literal('studio')]).nullable(),phase:z.string(),message:z.string(),progress:z.number().min(0).max(100).nullable(),bytes:z.number().nonnegative(),totalBytes:z.number().nonnegative().nullable()});
const Artifact=z.object({version:z.string(),url:z.string().url().refine(v=>{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password;}),sha256:z.string().regex(/^[a-fA-F0-9]{64}$/),filename:z.string().regex(/^[a-zA-Z0-9._+-]+$/),archive:z.enum(['zip','exe']),extractDirectory:z.string(),executable:z.string()}).passthrough();
const Catalog=z.object({schemaVersion:z.literal(1),components:z.record(z.string(),Artifact),models:z.object({story:z.string().regex(/^[a-z0-9][a-z0-9._/-]*:[a-z0-9._-]+$/),writer:z.literal(LOCAL_WRITER_MODEL).default(LOCAL_WRITER_MODEL),vision:z.string().regex(/^[a-z0-9][a-z0-9._/-]*:[a-z0-9._-]+$/)})});
type Artifact=z.infer<typeof Artifact>;
type Catalog=z.infer<typeof Catalog>;
export type DownloadProgress={bytes:number;totalBytes:number|null};
const writerRuntimeSupported=(version:string|null)=>{const match=version?.match(/^v?(\d+)\.(\d+)\.(\d+)(?:\+[^\s]+)?$/);return !!match&&(Number(match[1])>0||Number(match[2])>=9);};
const writerRuntimeMessage='El redactor opcional necesita Ollama 0.9.0 o posterior. Cierra Ollama desde su icono junto al reloj y vuelve a pulsar Preparar este componente para usar el motor privado de la aplicación.';

export async function fileSha256(file:string){const hash=createHash('sha256');for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest('hex');}

/** Bounded-memory HTTPS download. Partial files are reusable, but never trusted before SHA256 succeeds. */
export async function downloadVerified(url:string,expectedSha256:string,destination:string,signal:AbortSignal,onProgress:(p:DownloadProgress)=>void=()=>{},request:typeof fetch=fetch):Promise<string>{
 const address=new URL(url);
 if(address.protocol!=='https:'||address.username||address.password||!/^[a-f0-9]{64}$/i.test(expectedSha256))throw Error('La descarga no tiene un origen HTTPS o una huella válida.');
 signal.throwIfAborted();await mkdir(path.dirname(destination),{recursive:true});
 try{if(await fileSha256(destination)===expectedSha256.toLowerCase())return destination;await rm(destination,{force:true});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const partial=destination+'.part';let offset=0;
 try{offset=(await stat(partial)).size;if(await fileSha256(partial)===expectedSha256.toLowerCase()){await rename(partial,destination);return destination;}}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
 const response=await request(url,{headers:{'Accept-Encoding':'identity',...(offset?{Range:`bytes=${offset}-`}:{})},signal});
 if(!response.ok||!response.body){if(response.status===416)await rm(partial,{force:true});throw Error(`No se pudo descargar el componente (HTTP ${response.status}). Comprueba Internet y vuelve a intentarlo.`);}
 if(response.url){const redirected=new URL(response.url);if(redirected.protocol!=='https:'||redirected.username||redirected.password){await response.body.cancel();throw Error('El servidor intentó cambiar la descarga a una conexión sin TLS o con credenciales incrustadas.');}}
 let rangeTotal:number|null=null;
 if(response.status===206){const range=response.headers.get('Content-Range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);if(!range||Number(range[1])!==offset||Number(range[2])<offset||Number(range[2])>=Number(range[3])||!range.slice(1).every(v=>Number.isSafeInteger(Number(v)))){await response.body.cancel();throw Error('El servidor respondió con un intervalo de descarga incoherente.');}rangeTotal=Number(range[3]);}
 else offset=0;
 const length=Number(response.headers.get('Content-Length')),totalBytes=rangeTotal??(length>0&&Number.isSafeInteger(length)?offset+length:null);
 let bytes=offset;onProgress({bytes,totalBytes});
 const output=await open(partial,offset?'a':'w');
 try{
  const reader=response.body.getReader();
  try{while(true){signal.throwIfAborted();const part=await reader.read();if(part.done)break;await output.writeFile(part.value);bytes+=part.value.byteLength;onProgress({bytes,totalBytes});}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 }finally{await output.close();}
 signal.throwIfAborted();
 if(await fileSha256(partial)!==expectedSha256.toLowerCase()){await rm(partial,{force:true});throw Error('La descarga no coincide con su huella SHA256. No se instaló; vuelve a intentarlo.');}
 await rename(partial,destination);return destination;
}

export function safeArchivePath(root:string,relative:string){
 if(path.win32.parse(relative).root||path.posix.isAbsolute(relative)||relative.includes(':')||relative.includes('\0')||relative.split(/[\\/]/).includes('..'))throw Error('El catálogo contiene una ruta de componente inválida.');
 return path.join(root,...relative.split(/[\\/]/).filter(Boolean));
}
type Options={platform?:NodeJS.Platform;catalogPath?:string;request?:typeof fetch};

/** Prepares only application-owned runtimes and publicly distributed local models. */
export class Components {
 private active:{controller:AbortController;job:ComponentJob;child?:ChildProcess}|null=null;
 private ownedOllama:ChildProcess|null=null;
 private terminal:ComponentJob=idling();
 private loadedJob=false;
 private persistence:Promise<void>=Promise.resolve();
 private lastCheckpoint=0;
 private cached:{at:number;items:ComponentsState['items']}|null=null;
 private readinessRevision=0;
 private readonly platform:NodeJS.Platform;
 private readonly request:typeof fetch;
 constructor(private engine:Engine,private options:Options={}){this.platform=options.platform??process.platform;this.request=options.request??fetch;}
 isRunning(){return this.active!==null;}
 private runtime(name:string){return path.join(this.engine.directory,'runtimes',name);}
 private python(){return path.join(this.runtime('ai'),'Scripts','python.exe');}
 private syntaxPython(){return path.join(this.runtime('syntax'),'Scripts','python.exe');}
 private syntaxCheck(){return ['-c','import spacy, es_core_news_sm, onnxruntime, tokenizers; assert spacy.__version__ == "3.8.7" and es_core_news_sm.__version__ == "3.8.0" and onnxruntime.__version__ == "1.31.1" and tokenizers.__version__ == "0.21.4"; spacy.load("es_core_news_sm", disable=["ner","lemmatizer","attribute_ruler"])'];}
 private async evidenceReady(){try{return (await Promise.all(EVIDENCE_ARTIFACTS.map(async artifact=>await fileSha256(path.join(this.model('semantic-evidence'),artifact.filename))===artifact.sha256))).every(Boolean);}catch{return false;}}
 private model(name:string){return path.join(this.engine.directory,'models',name);}
 private async exists(file:string){try{await access(file);return true;}catch{return false;}}
 private async catalog(){try{return Catalog.parse(JSON.parse(await readFile(this.options.catalogPath||path.join(appRoot,'desktop','runtime-catalog.json'),'utf8')));}catch{throw Error('No se pudo leer el catálogo de componentes. Repara la aplicación con una copia actualizada del instalador. Tus proyectos se conservan.');}}
 private persistJob(job:ComponentJob){
  // Snapshot before queuing: a slow disk must never save older progress over a final result.
  const snapshot={...job};
  this.persistence=this.persistence.catch(()=>{}).then(async()=>{
   await mkdir(this.engine.directory,{recursive:true});const file=path.join(this.engine.directory,'components-job.json'),temp=file+'.'+randomUUID()+'.tmp';
   try{await writeFile(temp,JSON.stringify(snapshot,null,2),{mode:0o600});await replaceFile(temp,file);}finally{await rm(temp,{force:true});}
  });
  return this.persistence;
 }
 private async loadJob(){
  if(this.loadedJob)return;this.loadedJob=true;
  try{this.terminal=SavedJob.parse(JSON.parse(await readFile(path.join(this.engine.directory,'components-job.json'),'utf8')));if(this.terminal.status==='running')this.terminal={...this.terminal,status:'interrupted',progress:null,message:'La preparación se interrumpió al cerrar el motor. Puedes pulsar Preparar otra vez; los componentes completos y las descargas compatibles se conservan.'};}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')this.terminal={...idling(),status:'failed',message:'No se pudo leer el último estado de preparación. Los proyectos y los componentes guardados no se han borrado.'};}
 }
 private job(patch:Partial<ComponentJob>){
  if(!this.active)return;
  const phaseChanged=patch.phase!==undefined&&patch.phase!==this.active.job.phase;
  Object.assign(this.active.job,patch);
  if(phaseChanged||Date.now()-this.lastCheckpoint>=1000){this.lastCheckpoint=Date.now();void this.persistJob(this.active.job).catch(()=>{});}
 }
 private kill(child:ChildProcess){if(!child.pid)return;if(this.platform==='win32'&&process.platform==='win32'){execFile('taskkill.exe',['/PID',String(child.pid),'/T','/F'],{windowsHide:true},()=>{});}else child.kill('SIGKILL');}
 shutdown(){if(this.active){this.active.controller.abort();if(this.active.child)this.kill(this.active.child);}if(this.ownedOllama)this.kill(this.ownedOllama);}
 private async command(executable:string,args:string[],signal:AbortSignal,timeout=30*60*1000){
  signal.throwIfAborted();
  return new Promise<string>((resolve,reject)=>{
   const child=spawn(executable,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});if(this.active)this.active.child=child;
   let output='',error='',ended=false;
   const finish=(failure?:Error)=>{if(ended)return;ended=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(this.active?.child===child)this.active.child=undefined;failure?reject(failure):resolve(output);};
   const abort=()=>{this.kill(child);finish(Error('Preparación cancelada. Puedes retomarla.'));};
   const timer=setTimeout(()=>{this.kill(child);finish(Error('El componente tardó demasiado en responder. Comprueba la conexión y vuelve a intentarlo.'));},timeout);
   signal.addEventListener('abort',abort,{once:true});
   if(signal.aborted)abort();
   child.stdout.on('data',chunk=>{output=(output+chunk.toString()).slice(-8000);});child.stderr.on('data',chunk=>{error=(error+chunk.toString()).slice(-2000);});
   child.once('error',e=>finish(e));child.once('close',code=>finish(code===0?undefined:Error(error||'No se pudo preparar el componente local.')));
  });
 }
 private async probe(executable:string,args:string[],timeout=10000){try{await this.command(executable,args,AbortSignal.timeout(timeout),timeout);return true;}catch{return false;}}
 private async json(endpoint:string,body?:unknown,signal?:AbortSignal){const r=await this.request('http://127.0.0.1:11434/api/'+endpoint,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined,signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(1500)});if(!r.ok)throw Error('El motor de modelos locales no respondió.');return r.json();}
 private async ollamaVersion(){try{const result=await this.json('version');return typeof result.version==='string'?result.version:null;}catch{return null;}}
 private async ollamaReady(){return !!await this.ollamaVersion();}
 private async models(signal?:AbortSignal){try{const result=await this.json('tags',undefined,signal);return (result.models||[]).map((m:{name?:string})=>m.name).filter((v:unknown):v is string=>typeof v==='string'&&!/cloud/i.test(v));}catch{return [];}}
 async initializeRuntime(){
  if(this.platform!=='win32')return;
  // Narration text and JSON travel through UTF-8 pipes from Node. Windows'
  // legacy ANSI code page would otherwise change Spanish names and accents.
  process.env.PYTHONUTF8='1';process.env.PYTHONIOENCODING='utf-8';
  if(await this.exists(this.python())){process.env.PYTHON_PATH=this.python();process.env.PIPER_PYTHON_PATH=this.python();}
  if(await this.exists(this.syntaxPython()))process.env.RESUMEN_SYNTAX_PYTHON=this.syntaxPython();
  process.env.RESUMEN_EVIDENCE_MODEL_DIR=this.model('semantic-evidence');process.env.RESUMEN_RETRIEVAL_MODEL_DIR=this.model('script-retrieval');
  process.env.WHISPER_MODEL_DIR ||=this.model('small');process.env.PIPER_VOICES_DIR ||=this.model('voices');
  if(await this.exists(path.join(this.runtime('ollama'),'ollama.exe')))void this.serveOllama(new AbortController().signal).catch(()=>{});
 }
 async state():Promise<ComponentsState>{
  await this.loadJob();
  const supported=this.platform==='win32',revision=this.readinessRevision,activeAtRead=this.active;
  const job=activeAtRead?{...activeAtRead.job}:{...this.terminal};
  let items:ComponentsState['items'];
  if(!supported)items=[['python','Motor de inteligencia artificial'],['whisper','Diálogos de la película'],['voice','Voz española de narración'],['ollama','Motor de comprensión local'],['story-model','Modelo para comprender y escribir'],['writer-model','Redactor para Max y Rex · opcional'],['vision-model','Sincronización de imágenes']].map(([id,label])=>({id:id as ComponentsState['items'][number]['id'],label,ready:false,message:'La preparación automática de esta entrega está destinada a Windows 10/11 de 64 bits.'}));
  // Do not import packages while pip/model preparation is changing them or
  // competing for CPU. Such probes can return false and finish after the job,
  // mixing old 'not ready' items with a new 'completed' status.
  else if(activeAtRead)items=this.cached?.items??(['python','whisper','voice','ollama','story-model','writer-model','vision-model'] as const).map(id=>({id,label:{python:'Motor de inteligencia artificial',whisper:'Diálogos de la película',voice:'Voz española de narración',ollama:'Motor de comprensión local','story-model':'Modelo para comprender y escribir','writer-model':'Redactor para Max y Rex · opcional','vision-model':'Sincronización de imágenes'}[id],ready:false,message:'La detección se actualizará al terminar la preparación.'}));
  else if(this.cached&&Date.now()-this.cached.at<10000)items=this.cached.items;
  else{
   const python=await this.probe(this.python(),['--version']);
   const [packages,voicePackages,ollamaVersion,models,syntaxReady,evidenceReady]=await Promise.all([python?this.probe(this.python(),['-c','import faster_whisper; import numpy']):false,python?this.probe(this.python(),['-c','import piper; import onnxruntime']):false,this.ollamaVersion(),this.models(),this.probe(this.syntaxPython(),this.syntaxCheck()),this.evidenceReady()]);
   const ollama=!!ollamaVersion;
   let catalog:Catalog|null=null;try{catalog=await this.catalog();}catch{}
   const whisper=packages&&(await Promise.all(['model.bin','config.json','tokenizer.json'].map(name=>this.exists(path.join(this.model('small'),name))))).every(Boolean);
   const voice=voicePackages&&await this.exists(path.join(this.model('voices'),'es_ES-davefx-medium.onnx'))&&await this.exists(path.join(this.model('voices'),'es_ES-davefx-medium.onnx.json'));
   const make=(id:ComponentsState['items'][number]['id'],label:string,ready:boolean,message:string)=>({id,label,ready,message:ready?'Detectado localmente. Su precisión y calidad necesitan comprobarse con una película real.':message});
   items=[make('python','Motor de inteligencia artificial',python,'Necesita descargar un motor privado de la aplicación; no modifica el Python del sistema.'),make('whisper','Diálogos de la película',whisper,'Descarga el transcriptor y su modelo multilingüe. Puede ocupar varios cientos de MB.'),make('voice','Voz española de narración',voice,'Descarga Piper y una voz española. La naturalidad necesita escucharse.'),make('ollama','Motor de comprensión local',ollama,'Descarga e inicia Ollama en este equipo; puede ocupar varios GB.'),make('story-model','Modelo para comprender y escribir',!!catalog&&models.includes(catalog.models.story),'Descarga un modelo local de varios GB. No necesita una API de pago.'),make('writer-model','Redactor para Max y Rex · opcional',!!catalog&&writerRuntimeSupported(ollamaVersion)&&models.includes(catalog.models.writer),ollama&&!writerRuntimeSupported(ollamaVersion)?writerRuntimeMessage:'Descarga por separado un redactor local de varios GB. Es experimental: hay que revisar su fidelidad y su humor.'),make('vision-model','Sincronización de imágenes',!!catalog&&syntaxReady&&evidenceReady&&models.includes(catalog.models.vision),'Prepara el observador visual y el analizador local del guion. No identifica continuamente todos los personajes.')];
   items.push(make('script-matcher','Buscar escenas para el guion',!!catalog&&syntaxReady&&evidenceReady&&models.includes(catalog.models.vision)&&(await Promise.all(RETRIEVAL_ARTIFACTS.map(a=>this.exists(path.join(this.model('script-retrieval'),a.filename))))).every(Boolean),'Prepara SigLIP 2 para buscar candidatas y Qwen-VL para comprobar sus imágenes.'));
   if(revision!==this.readinessRevision)return this.state();
   this.cached={at:Date.now(),items};
  }
  if(['writer-model','vision-model','script-matcher'].includes(this.terminal.component??'')&&['failed','cancelled','interrupted'].includes(this.terminal.status))items=items.map(item=>item.id===this.terminal.component?{...item,ready:false,message:this.terminal.message}:item);
  const studioReady=items.filter(item=>['python','whisper','voice'].includes(item.id)).every(item=>item.ready)&&supported&&await this.exists(path.join(this.model('voices'),'es_MX-claude-high.onnx'))&&await this.exists(path.join(this.model('voices'),'es_MX-claude-high.onnx.json'));
  const catalog=await this.catalog().catch(()=>null);
  if(revision!==this.readinessRevision)return this.state();
  return {supported,studioReady,recommendations:{transcription:'Whisper small · multilingüe',max:'Piper Davefx',rex:'Piper Claude · español de México',writer:catalog?.models.writer??null,vision:catalog?.models.vision??null},job,items,downloadScope:'Solo se descargan componentes y modelos públicos. Las películas y los guiones no se suben. Preparar modelos necesita Internet y varios GB; la calidad narrativa debe validarse por separado.'};
 }
 async startStudio(){return this.startJob('studio');}
 async start(input:ComponentName){
  return this.startJob(ComponentName.parse(input));
 }
 async prepareVoice(input:string){
  const parsed=VoiceModelId.safeParse(input);
  if(!parsed.success)throw new ProjectError('Selecciona una voz del catálogo de preparación.',400);
  return this.startJob('voice',parsed.data);
 }
 private async startJob(name:ComponentName|'studio',voiceId:VoiceModelId='es_ES-davefx-medium'){
  if(this.platform!=='win32')throw new ProjectError('La preparación automática está disponible en el instalador para Windows 10/11 de 64 bits.');
  if(this.active)throw new ProjectError('Ya se está preparando un componente. Espera o cancela ese proceso.',409);
  const active={controller:new AbortController(),job:{...idling(),status:'running',component:name,phase:'checking',message:'Comprobando recursos y componentes existentes…'} satisfies ComponentJob};
  this.readinessRevision++;this.cached=null;this.active=active;
  try{await this.persistJob(active.job);}catch{this.active=null;throw new ProjectError('No se pudo guardar el estado de preparación. Comprueba el espacio y los permisos de la carpeta de datos.',500);}
  void this.run(name,active,voiceId).catch(()=>{});return {job:{...active.job}};
 }
 cancel(){if(!this.active)throw new ProjectError('No hay una preparación en curso.',409);this.active.controller.abort();if(this.active.child)this.kill(this.active.child);return {message:'Cancelación solicitada. Los archivos completos se conservan y las descargas parciales se pueden retomar.'};}
 private async artifact(name:'python'|'ollama',catalog:Catalog,signal:AbortSignal){
  const item=catalog.components[name];if(!item)throw Error('El instalador no contiene un catálogo completo. Vuelve a descargar la versión actual.');
  if(item.archive!=='zip')throw Error('El catálogo no contiene un archivo ZIP compatible para este componente. Repara la aplicación con el instalador actualizado.');
  const dest=path.join(this.engine.directory,'downloads',item.sha256.slice(0,16)+'-'+item.filename);
  this.job({phase:'downloading',message:`Descargando ${name==='python'?'el motor de inteligencia artificial':'Ollama'} con comprobación de integridad…`,progress:0,bytes:0,totalBytes:null});
  const file=await downloadVerified(item.url,item.sha256,dest,signal,({bytes,totalBytes})=>this.job({bytes,totalBytes,progress:totalBytes?Math.min(99,Math.floor(bytes/totalBytes*100)):null}),this.request);
  this.job({phase:'extracting',message:'Verificando y preparando archivos locales…',progress:null,bytes:0,totalBytes:null});
  const stage=this.runtime('.'+name+'-'+randomUUID());await mkdir(stage,{recursive:true});
  try{
   await this.command('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',extractionScript,'-Archive',file,'-Destination',stage],signal);
   const extracted=safeArchivePath(stage,item.extractDirectory),executable=safeArchivePath(extracted,item.executable);await access(executable);
   const destination=this.runtime(name),backup=destination+'.previous-'+randomUUID();
   let previous=false;try{await rename(destination,backup);previous=true;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   try{await rename(extracted,destination);}catch(e){if(previous)await rename(backup,destination);throw e;}
   if(previous)await rm(backup,{recursive:true,force:true});
   return destination;
  }finally{await rm(stage,{recursive:true,force:true});}
 }
 private async ensurePython(catalog:Catalog,signal:AbortSignal){
  // A cancelled venv creation can leave python.exe present while ensurepip never finished.
  if(await this.probe(this.python(),['-m','pip','--version']))return;
  const base=path.join(this.runtime('python'),'python.exe');
  if(!await this.exists(base))await this.artifact('python',catalog,signal);
  this.job({phase:'preparing-python',message:'Preparando un entorno privado para los modelos…',progress:null});
  await mkdir(this.runtime(''),{recursive:true});await this.command(base,['-m','venv',this.runtime('ai')],signal);
  if(!await this.probe(this.python(),['-m','pip','--version']))throw Error('El motor de Python no pudo completar su preparación. No se ha marcado como preparado.');
  await this.initializeRuntime();
 }
 private async packages(catalog:Catalog,signal:AbortSignal){
  await this.ensurePython(catalog,signal);
  this.job({phase:'packages',message:'Descargando los componentes del transcriptor y la voz. Esta etapa puede tardar varios minutos…',progress:null,bytes:0,totalBytes:null});
  const lock=path.join(appRoot,'server','python','requirements-windows.lock');
  if(!await this.exists(lock))throw Error('El instalador está incompleto: falta la lista verificada de componentes. Repara la aplicación con el instalador actualizado.');
  const args=['-m','pip','install','--disable-pip-version-check','--no-input','--require-hashes','--only-binary=:all:','-r',lock];
  await this.command(this.python(),args,signal);
  if(!await this.probe(this.python(),['-c','import faster_whisper; import piper; import onnxruntime']))throw Error('Los componentes de transcripción y voz no pudieron cargarse. Puedes reintentar sin perder proyectos.');
 }
 private async prepareSyntax(catalog:Catalog,signal:AbortSignal){
  await this.ensurePython(catalog,signal);
  if(!await this.probe(this.syntaxPython(),['-m','pip','--version']))await this.command(this.python(),['-m','venv',this.runtime('syntax')],signal);
  this.job({phase:'syntax-model',message:'Preparando el analizador gramatical español en un entorno separado de las voces…',progress:null,bytes:0,totalBytes:null});
  const lock=path.join(appRoot,'server','python','requirements-syntax-windows.lock');
  if(!await this.exists(lock))throw Error('Falta el catálogo verificado del analizador gramatical. Repara la aplicación con el instalador actualizado.');
  if(!await this.probe(this.syntaxPython(),this.syntaxCheck()))await this.command(this.syntaxPython(),['-m','pip','install','--disable-pip-version-check','--no-input','--require-hashes','--only-binary=:all:','-r',lock],signal);
  await this.command(this.syntaxPython(),this.syntaxCheck(),signal,30000);
  await this.initializeRuntime();
 }
 private async prepareEvidence(signal:AbortSignal){
  for(const artifact of EVIDENCE_ARTIFACTS){
   this.job({phase:'image-evidence',message:'Preparando la comprobación entre el guion y las imágenes…',progress:null,bytes:0,totalBytes:null});
   await downloadVerified(artifact.url,artifact.sha256,path.join(this.model('semantic-evidence'),artifact.filename),signal,p=>this.job({bytes:p.bytes,totalBytes:p.totalBytes,progress:p.totalBytes?p.bytes/p.totalBytes*100:null}),this.request);
  }
  this.job({phase:'checking-image-evidence',message:'Comprobando que la revisión de imágenes pueda ejecutarse localmente…',progress:null});
  await this.command(this.syntaxPython(),[fileURLToPath(new URL('../python/verify_visual_evidence.py',import.meta.url)),'--model-dir',this.model('semantic-evidence'),'--check'],signal,30000);
 }
 private async whisper(catalog:Catalog,signal:AbortSignal){
  await this.packages(catalog,signal);this.job({phase:'whisper-model',message:'Descargando el modelo multilingüe de diálogos. No se envía ninguna película…',progress:null,bytes:0,totalBytes:null});
  await this.command(this.python(),[path.join(appRoot,'server','python','transcribe.py'),'--model-dir',this.model('small'),'--download','small'],signal);
  const result=await this.command(this.python(),[path.join(appRoot,'server','python','transcribe.py'),'--model-dir',this.model('small'),'--check'],signal,30000);
  if(!result.split(/[\r\n]+/).some(line=>{try{return JSON.parse(line).ready===true;}catch{return false;}}))throw Error('El modelo de diálogos no pasó la comprobación de archivos. Vuelve a intentar su preparación.');
  this.job({phase:'checking-whisper',message:'Comprobando que el modelo de diálogos puede cargarse en este equipo…',progress:null});
  await this.command(this.python(),['-c','import sys; from faster_whisper import WhisperModel; WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=2, local_files_only=True)',this.model('small')],signal,120000);
 }
 private async voice(catalog:Catalog,signal:AbortSignal,voiceId:VoiceModelId){
  await this.packages(catalog,signal);this.job({phase:'voice-model',message:'Descargando una voz de narración en español y su ficha de origen…',progress:null,bytes:0,totalBytes:null});
  await this.command(this.python(),[path.join(appRoot,'server','python','prepare_voices.py'),'--directory',this.model('voices'),voiceId],signal);
  await access(path.join(this.model('voices'),voiceId+'.onnx'));await access(path.join(this.model('voices'),voiceId+'.onnx.json'));
  this.job({phase:'checking-voice',message:'Comprobando que la voz española puede cargarse. Después conviene escuchar una narración de prueba…',progress:null});
  await this.command(this.python(),['-c','import sys; from piper import PiperVoice; PiperVoice.load(sys.argv[1])',path.join(this.model('voices'),voiceId+'.onnx')],signal,120000);
 }
 private async serveOllama(signal:AbortSignal){
  if(await this.ollamaReady())return;
  if(!this.ownedOllama){
   const executable=path.join(this.runtime('ollama'),'ollama.exe');await access(executable);
   const logs=path.join(this.engine.directory,'logs');await mkdir(logs,{recursive:true});
   const child=spawn(executable,['serve'],{windowsHide:true,env:{...process.env,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_MODELS:this.model('ollama'),OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_LOADED_MODELS:'1'},stdio:['ignore','ignore','pipe']});
   // Keep only a bounded diagnostic tail. Never accumulate a log of a movie
   // in memory or let logging failure prevent the local engine from running.
   let tail='',logging=false,dirty=false;
   const flush=()=>{if(logging||!dirty)return;logging=true;dirty=false;void writeFile(path.join(logs,'ollama-error.log'),tail,{mode:0o600}).catch(()=>{}).finally(()=>{logging=false;flush();});};
   child.stderr?.on('data',(chunk:Buffer)=>{tail=(tail+chunk.toString('utf8')).slice(-64000);dirty=true;flush();});
   child.stderr?.on('error',()=>{});
   this.ownedOllama=child;child.once('error',()=>{if(this.ownedOllama===child)this.ownedOllama=null;});child.once('exit',()=>{if(this.ownedOllama===child)this.ownedOllama=null;});
  }
  for(let i=0;i<60;i++){signal.throwIfAborted();if(await this.ollamaReady())return;await new Promise(resolve=>setTimeout(resolve,500));}
  throw Error('Ollama no pudo iniciarse en este equipo. Comprueba los componentes antes de descargar modelos.');
 }
 private async ensureOllama(catalog:Catalog,signal:AbortSignal){
  if(await this.ollamaReady())return;
  if(!await this.exists(path.join(this.runtime('ollama'),'ollama.exe')))await this.artifact('ollama',catalog,signal);
  this.job({phase:'starting-ollama',message:'Iniciando el motor de modelos en este equipo…',progress:null});await this.serveOllama(signal);
 }
 private async prepareWriter(catalog:Catalog,signal:AbortSignal){
  await this.ensureOllama(catalog,signal);
  if(!writerRuntimeSupported(await this.ollamaVersion()))throw Error(writerRuntimeMessage);
  await this.pull(catalog.models.writer,catalog,signal);
 }
 private async pull(model:string,catalog:Catalog,signal:AbortSignal){
  await this.ensureOllama(catalog,signal);if((await this.models()).includes(model)){await this.checkModel(model,signal);return;}
  this.job({phase:'model',message:`Descargando ${model}. Son varios GB; puedes cancelar y retomar…`,progress:null,bytes:0,totalBytes:null});
  const response=await this.request('http://127.0.0.1:11434/api/pull',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:true}),signal});
  if(!response.ok||!response.body)throw Error('El motor no pudo iniciar la descarga del modelo.');
  const reader=response.body.getReader(),decoder=new TextDecoder();let pending='',success=false;
  const event=(line:string)=>{if(!line.trim())return;const value=JSON.parse(line);if(value.error)throw Error(String(value.error));if(value.status==='success')success=true;const bytes=Number(value.completed)||0,totalBytes=Number(value.total)||null;this.job({bytes,totalBytes,progress:totalBytes?Math.min(99,Math.floor(bytes/totalBytes*100)):null});};
  try{while(true){signal.throwIfAborted();const chunk=await reader.read();if(chunk.done)break;pending+=decoder.decode(chunk.value,{stream:true});if(pending.length>1024*1024)throw Error('El motor devolvió un estado de descarga demasiado grande.');const lines=pending.split('\n');pending=lines.pop()||'';for(const line of lines)event(line);}if(pending)event(pending);}finally{reader.releaseLock();}
  signal.throwIfAborted();
  if(!success)throw Error('La descarga no envió su confirmación final. Los archivos se conservan; puedes retomar desde este botón.');
  // A catalog probe immediately after a multi-GB pull may time out or precede
  // registration. Use bounded fresh reads (5 s each), not the 1.5 s UI probe.
  let registered=false;
  for(let attempt=0;attempt<3;attempt++){
   signal.throwIfAborted();registered=(await this.models(signal)).includes(model);signal.throwIfAborted();
   if(registered)break;
   if(attempt<2)await new Promise(resolve=>setTimeout(resolve,350));
  }
  if(!registered)throw Error('Ollama confirmó la descarga, pero no se pudo verificar el modelo en su catálogo tras tres comprobaciones. Los archivos se conservan para reintentar.');
  await this.checkModel(model,signal);
 }
 private async checkModel(model:string,signal:AbortSignal){
  this.job({phase:'checking-model',message:`Comprobando que ${model} puede cargarse y responder. Esto no evalúa todavía su calidad narrativa…`,progress:null,bytes:0,totalBytes:null});
  const response=await this.request('http://127.0.0.1:11434/api/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,prompt:'Responde con una palabra.',stream:false,keep_alive:0,...(model===LOCAL_WRITER_MODEL?{think:false}:{}),options:{num_ctx:model===LOCAL_WRITER_MODEL?8192:1024,num_predict:1}}),signal:AbortSignal.any([signal,AbortSignal.timeout(180000)])});
  if(!response.ok)throw Error('El modelo se descargó, pero no pudo cargarse en este equipo. Puede faltar memoria; los archivos se conservan para reintentar.');
  const result=await response.json();
  if(result.error||result.done!==true||typeof result.response!=='string')throw Error('El modelo está guardado, pero no confirmó una respuesta completa. No se ha marcado como preparado.');
 }
 private async run(name:ComponentName|'studio',active:NonNullable<Components['active']>,voiceId:VoiceModelId){
  try{
   await mkdir(this.engine.directory,{recursive:true});const disk=await statfs(this.engine.directory);if(disk.bavail*disk.bsize<2*1024**3)throw Error('Se necesitan al menos 2 GB libres para preparar componentes. Los modelos completos pueden necesitar bastante más espacio.');
   const catalog=await this.catalog(),signal=active.controller.signal;
   if(name==='python')await this.ensurePython(catalog,signal);
   if(name==='whisper'||name==='all'||name==='studio')await this.whisper(catalog,signal);
   if(name==='voice'||name==='all'||name==='studio')await this.voice(catalog,signal,voiceId);
   if(name==='studio')await this.voice(catalog,signal,'es_MX-claude-high');
   if(name==='ollama')await this.ensureOllama(catalog,signal);
   if(name==='story-model'||name==='all')await this.pull(catalog.models.story,catalog,signal);
   if(name==='writer-model')await this.prepareWriter(catalog,signal);
   if(name==='script-matcher'){await this.prepareSyntax(catalog,signal);await this.prepareEvidence(signal);for(const artifact of RETRIEVAL_ARTIFACTS){this.job({phase:'script-retrieval',message:'Descargando el índice visual SigLIP 2 con hash verificado…',progress:null});await downloadVerified(artifact.url,artifact.sha256,path.join(this.model('script-retrieval'),artifact.filename),signal,p=>this.job({bytes:p.bytes,totalBytes:p.totalBytes,progress:p.totalBytes?p.bytes/p.totalBytes*100:null}),this.request);}await this.pull(catalog.models.vision,catalog,signal);await this.initializeRuntime();}
   if(name==='vision-model'){await this.prepareSyntax(catalog,signal);await this.prepareEvidence(signal);await this.pull(catalog.models.vision,catalog,signal);}
   signal.throwIfAborted();this.terminal={...active.job,status:'completed',phase:'done',progress:100,message:name==='studio'?'Diálogos y dos voces preparados. Ya puedes continuar con tu película.':name==='all'?'Preparación principal terminada. El modelo visual es opcional y se prepara por separado. Comprueba el estudio y revisa una película real.':'Componente preparado. Su detección no certifica precisión ni calidad narrativa.'};
  }catch(e){this.terminal={...active.job,status:active.controller.signal.aborted?'cancelled':'failed',message:active.controller.signal.aborted?'Preparación cancelada. Se conservan los proyectos, componentes completos y descargas parciales para retomar.':(e as Error).message.slice(0,1500),progress:null};}
  finally{try{await this.persistJob(this.terminal);}catch{this.terminal={...this.terminal,status:'failed',message:'No se pudo guardar el estado final de preparación. Los componentes completos y proyectos se conservan; comprueba el espacio de almacenamiento.'};}this.readinessRevision++;this.cached=null;this.active=null;}
 }
}
