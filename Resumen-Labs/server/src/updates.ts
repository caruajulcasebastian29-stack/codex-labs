import {spawn,type ChildProcess} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {access,lstat,mkdir,open,readFile,rm,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {Engine} from './engine';
import {ProjectError} from './projects';
import {replaceFile} from './atomic-files';
import {getAppVersion} from './version';
import {UPDATE_FEED_URL,UPDATE_PUBLIC_KEY,UPDATE_SITE_URL} from '../../shared/src/update-key';
import type {UpdateJob,UpdateState} from '../../shared/src/updates';
import {MAX_UPDATE_BYTES,compareVersions,inspectUpdatePackage,verifyAndExtractUpdate,verifyEnvelope,type UpdateManifest} from './update-package';

const Job=z.object({status:z.enum(['idle','checking','available','current','downloading','ready','applying','completed','failed','cancelled']),message:z.string().max(2000),progress:z.number().min(0).max(100).nullable(),bytes:z.number().int().nonnegative(),totalBytes:z.number().int().nonnegative().nullable(),version:z.string().optional(),workerPid:z.number().int().positive().optional(),updatedAt:z.string().optional()});
type Candidate={envelope:unknown;manifest:UpdateManifest};
type StoredUpdateJob=UpdateJob&{workerPid?:number;updatedAt?:string};
type Options={distribution?:'private-file'|'online';platform?:NodeJS.Platform;installDirectory?:string;currentVersion?:string;publicKey?:string;request?:typeof fetch;launch?:(executable:string,args:string[])=>Promise<number>};
const idle=():UpdateJob=>({status:'idle',message:'Elige un archivo de actualización de Resumen Labs. No necesitas publicar una web ni pagar alojamiento. Tus proyectos y modelos permanecen en este equipo.',progress:null,bytes:0,totalBytes:null});
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');

/** Downloads only signed application bundles, never runtimes, models or remote scripts. */
export class Updates {
 private job:StoredUpdateJob=idle();
 private candidate:Candidate|null=null;
 private active:{controller:AbortController;kind:'check'|'prepare'}|null=null;
 private initialized=false;
 private persistence:Promise<void>=Promise.resolve();
 private watcher:ReturnType<typeof setInterval>|null=null;
 private watching=false;
 private lastProgress=0;
 private readonly request:typeof fetch;
 private readonly publicKey:string;
 private readonly currentVersion:string;
 private readonly platform:NodeJS.Platform;
 private readonly installDirectory:string|null;
 private readonly distribution:'private-file'|'online';
 constructor(private engine:Engine,private options:Options={}){
  this.request=options.request??fetch;this.publicKey=options.publicKey??UPDATE_PUBLIC_KEY;this.currentVersion=options.currentVersion??getAppVersion();this.platform=options.platform??process.platform;
  this.installDirectory=options.installDirectory??process.env.RESUMEN_INSTALL_DIR??null;
  this.distribution=options.distribution??'private-file';
 }
 private file(name:string){return path.join(this.engine.directory,'updates',name);}
 private async atomic(file:string,value:unknown){await mkdir(path.dirname(file),{recursive:true});const temporary=file+'.'+randomUUID()+'.tmp';try{await writeFile(temporary,JSON.stringify(value,null,2),{mode:0o600});await replaceFile(temporary,file);}finally{await rm(temporary,{force:true});}}
 private persist(){const snapshot={...this.job};this.persistence=this.persistence.catch(()=>{}).then(()=>this.atomic(this.file('status.json'),snapshot));return this.persistence;}
 private async transition(patch:Partial<StoredUpdateJob>){this.job={...this.job,...patch};await this.persist();}
 private async readCandidate():Promise<Candidate|null>{
  try{const envelope=JSON.parse(await readFile(this.file('release.json'),'utf8')),manifest=verifyEnvelope(envelope,this.publicKey);return {envelope,manifest};}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return null;throw error;}
 }
 private async supported(){
  if(this.platform!=='win32'||!this.installDirectory)return false;
  try{
   const item=await lstat(this.installDirectory);if(!item.isDirectory()||item.isSymbolicLink())return false;
   const marker=JSON.parse(await readFile(path.join(this.installDirectory,'installation.json'),'utf8'));
   if(marker.appId!=='resumen-labs-local-v1'||marker.schemaVersion!==1||marker.launcherProtocol!==2)return false;
   for(const name of ['apply-update.ps1','update-tools.mjs']){const file=await lstat(path.join(this.installDirectory,name));if(!file.isFile()||file.isSymbolicLink())return false;}
   return true;
  }catch{return false;}
 }
 private async ensureSupported(){if(!await this.supported())throw new ProjectError('Este motor necesita prepararse una vez con el instalador de escritorio para aceptar actualizaciones firmadas. Tus datos se conservan.',409);}
 private ensureIdle(){if(this.isRunning())throw new ProjectError('Ya hay una actualización en curso. Espera a que termine o cancela su descarga.',409);}
 async initialize(){
  if(this.initialized)return;this.initialized=true;
  try{this.job=Job.parse(JSON.parse(await readFile(this.file('status.json'),'utf8')));}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')this.job={...idle(),status:'failed',message:'No se pudo leer el estado de la última actualización. Tus proyectos y modelos no se han modificado.'};}
  if(['checking','downloading'].includes(this.job.status)){
   this.job={...this.job,status:'failed',progress:null,message:'La descarga de la actualización se interrumpió. Puedes volver a comprobarla; los proyectos y modelos se conservan.'};await this.persist();
  }
  try{this.candidate=await this.readCandidate();}catch{this.candidate=null;}
  if(this.distribution==='private-file'&&this.job.status==='failed'&&/HTTP 404|canal web|publicación web/.test(this.job.message)){this.job=idle();await this.persist();}
  if(this.job.status==='applying')this.watchWorker();
 }
 private watchWorker(){
  if(this.watcher)return;
  this.watcher=setInterval(()=>{if(!this.watching){this.watching=true;void this.refreshWorker().catch(()=>{}).finally(()=>{this.watching=false;});}},1000);
  this.watcher.unref();
 }
 private stopWatching(){if(this.watcher)clearInterval(this.watcher);this.watcher=null;}
 private async refreshWorker(){
  if(this.active)return;
  try{
   const file=this.file('status.json'),saved=Job.parse(JSON.parse(await readFile(file,'utf8')));
   if(saved.status==='applying'){
    const modified=(await stat(file)).mtimeMs;
    if(Date.now()-modified>10*60*1000){
     let workerPid=saved.workerPid;
     try{
      const handoff=JSON.parse(await readFile(this.file('handoff.json'),'utf8'));
      if(handoff.version===saved.version&&saved.updatedAt&&Date.parse(handoff.createdAt)>=Date.parse(saved.updatedAt))workerPid??=handoff.workerPid;
     }catch{}
     let alive=Number.isSafeInteger(workerPid)&&workerPid!>0;
     if(alive){try{process.kill(workerPid!,0);}catch(error){alive=(error as NodeJS.ErrnoException).code!=='ESRCH';}}
     // A crash can occur between persisting "applying" and recording a PID.
     // The grace period exceeds all bounded worker stages; no PID is not a
     // reason to block every future edit permanently.
     if(!alive){this.job={...saved,status:'failed',message:'La actualización se interrumpió. Tus proyectos y modelos se conservan. Vuelve a comprobar el estudio antes de reintentar.',progress:null};await this.persist();this.stopWatching();return;}
    }
   }
   this.job=saved;
   if(saved.status==='applying')this.watchWorker();else this.stopWatching();
  }catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
 }
 isRunning(){return !!this.active||this.job.status==='applying';}
 shutdown(){this.active?.controller.abort();this.stopWatching();/* A detached applying worker must finish or roll back. */}
 async state():Promise<UpdateState>{
  await this.initialize();if(!this.active)await this.refreshWorker();
  const supported=await this.supported(),release=this.candidate?.manifest;
  return {distribution:this.distribution,supported,currentVersion:this.currentVersion,availableVersion:release&&compareVersions(release.version,this.currentVersion)>0?release.version:null,siteUrl:this.distribution==='online'?UPDATE_SITE_URL:'',job:supported?{...this.job}:{...idle(),message:'Prepara una vez el motor con el instalador de escritorio. Después podrás aplicar archivos de actualización sin reinstalar los modelos.'},...(release?{release:{version:release.version,sourceCommit:release.sourceCommit,createdAt:release.createdAt}}:{})};
 }
 private async boundedBody(response:Response,maximum:number,signal:AbortSignal){
  if(response.status===404)throw Error('El canal web de actualizaciones todavía no está disponible (HTTP 404). La versión instalada sigue funcionando. Es necesario revisar la publicación web; repetir la comprobación no la publica.');
  if(!response.ok||!response.body)throw Error(`No se pudo comprobar la actualización (HTTP ${response.status}). Vuelve a intentarlo.`);
  if(response.url&&response.url!==UPDATE_FEED_URL)throw Error('La web intentó cambiar el origen de las actualizaciones. No se descargó nada.');
  const declared=Number(response.headers.get('content-length'));if(declared>maximum)throw Error('El anuncio de actualización supera el tamaño permitido.');
  const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
  const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
  try{while(true){signal.throwIfAborted();const next=await reader.read();signal.throwIfAborted();if(next.done)break;size+=next.value.byteLength;if(size>maximum)throw Error('El anuncio de actualización supera el tamaño permitido.');parts.push(next.value);}}
  finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();}
  return Buffer.concat(parts);
 }
 async check(){
  await this.initialize();await this.ensureSupported();this.ensureIdle();
  if(this.distribution==='private-file')return this.state();
  const active={controller:new AbortController(),kind:'check' as const};this.active=active;this.candidate=null;
  try{
   await this.transition({...idle(),status:'checking',message:'Comprobando las actualizaciones publicadas…'});
   const signal=AbortSignal.any([active.controller.signal,AbortSignal.timeout(30000)]),response=await this.request(UPDATE_FEED_URL,{signal,redirect:'error',cache:'no-store',headers:{Accept:'application/json'}});
   const envelope=JSON.parse((await this.boundedBody(response,32000,signal)).toString('utf8')),manifest=verifyEnvelope(envelope,this.publicKey);signal.throwIfAborted();
   this.candidate={envelope,manifest};await this.atomic(this.file('release.json'),envelope);
   const newer=compareVersions(manifest.version,this.currentVersion)>0;
   await this.transition({...idle(),status:newer?'available':'current',message:newer?`Está disponible Resumen Labs ${manifest.version}. Puedes descargar la actualización sin reinstalar tus modelos.`:'El estudio ya tiene la versión publicada más reciente.',version:manifest.version});
  }catch(error){await this.transition({status:active.controller.signal.aborted?'cancelled':'failed',message:active.controller.signal.aborted?'Comprobación cancelada. Tus datos se conservan.':this.errorMessage(error),progress:null});}
  finally{this.active=null;}
  return this.state();
 }
 private errorMessage(error:unknown){return (error instanceof Error?error.message:'No se pudo completar la actualización.').replace(/https?:\/\/\S+/g,'[fuente de actualización]').slice(0,1500);}
 private paths(release:UpdateManifest){const folder=this.file(path.join('packages',release.package.sha256));return {folder,packagePath:path.join(folder,'application.zip'),envelopePath:path.join(folder,'release.json')};}
 private async download(release:UpdateManifest,destination:string,signal:AbortSignal){
  try{const item=await lstat(destination);if(item.isFile()&&!item.isSymbolicLink()&&item.size===release.package.bytes&&digest(await readFile(destination))===release.package.sha256)return;}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  await mkdir(path.dirname(destination),{recursive:true});
  const temporary=destination+'.partial-'+randomUUID();
  const response=await this.request(release.package.url,{signal,redirect:'error',cache:'no-store',headers:{'Accept-Encoding':'identity'}});
  if(!response.ok||!response.body)throw Error(`No se pudo descargar la actualización (HTTP ${response.status}). Vuelve a intentarlo.`);
  if(response.url&&response.url!==release.package.url){await response.body.cancel();throw Error('La descarga intentó cambiar a otra dirección. No se actualizó la aplicación.');}
  const length=response.headers.get('content-length');if(length!==null&&Number(length)!==release.package.bytes){await response.body.cancel();throw Error('El tamaño anunciado no coincide con la actualización firmada.');}
  const reader=response.body.getReader(),hash=createHash('sha256');let bytes=0;const output=await open(temporary,'wx',0o600);
  const abort=()=>{void reader.cancel().catch(()=>{});};signal.addEventListener('abort',abort,{once:true});
  try{
   while(true){signal.throwIfAborted();const chunk=await reader.read();signal.throwIfAborted();if(chunk.done)break;bytes+=chunk.value.byteLength;if(bytes>release.package.bytes||bytes>MAX_UPDATE_BYTES)throw Error('La descarga supera el tamaño de la actualización firmada.');await output.writeFile(chunk.value);hash.update(chunk.value);
    this.job={...this.job,bytes,totalBytes:release.package.bytes,progress:Math.floor(bytes/release.package.bytes*95)};
    if(Date.now()-this.lastProgress>350){this.lastProgress=Date.now();void this.persist().catch(()=>{});}
   }
   if(bytes!==release.package.bytes||hash.digest('hex')!==release.package.sha256)throw Error('La descarga no coincide con su huella SHA256. No se actualizó la aplicación.');
   await output.close();await replaceFile(temporary,destination);
  }finally{signal.removeEventListener('abort',abort);await reader.cancel().catch(()=>{});reader.releaseLock();await output.close().catch(()=>{});await rm(temporary,{force:true});}
 }
 async prepare(){
  await this.initialize();await this.ensureSupported();this.ensureIdle();
  if(this.distribution==='private-file')throw new ProjectError('Elige el archivo .rlupdate de la actualización privada para comprobarlo.',409);
  this.candidate??=await this.readCandidate();const candidate=this.candidate;
  if(!candidate||compareVersions(candidate.manifest.version,this.currentVersion)<=0)throw new ProjectError('Comprueba primero si hay una versión nueva para este estudio.',409);
  const active={controller:new AbortController(),kind:'prepare' as const};this.active=active;
  const {manifest:release,envelope}=candidate,files=this.paths(release),stage=this.file('verify-'+randomUUID());
  try{
   await this.transition({status:'downloading',message:`Descargando y comprobando Resumen Labs ${release.version}…`,progress:0,bytes:0,totalBytes:release.package.bytes,version:release.version});
   await this.download(release,files.packagePath,AbortSignal.any([active.controller.signal,AbortSignal.timeout(120000)]));active.controller.signal.throwIfAborted();await this.atomic(files.envelopePath,envelope);
   await verifyAndExtractUpdate(files.packagePath,files.envelopePath,stage,this.publicKey);active.controller.signal.throwIfAborted();
   await this.transition({status:'ready',message:`La versión ${release.version} está comprobada. Puedes actualizar y reabrir el estudio; tus proyectos y modelos se conservan.`,progress:100,bytes:release.package.bytes,totalBytes:release.package.bytes,version:release.version});
  }catch(error){await this.transition({status:active.controller.signal.aborted?'cancelled':'failed',message:active.controller.signal.aborted?'Descarga cancelada. Tus proyectos y modelos se conservan.':this.errorMessage(error),progress:null});}
  finally{await rm(stage,{recursive:true,force:true});this.active=null;}
  return this.state();
 }
 async importPackage(bytes:Buffer){
  await this.initialize();await this.ensureSupported();this.ensureIdle();
  const active={controller:new AbortController(),kind:'prepare' as const};this.active=active;
  const stage=this.file('verify-'+randomUUID());
  try{
   await this.transition({...idle(),status:'downloading',message:'Comprobando el archivo de actualización privada…',progress:0});
   if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>=23*1024*1024)throw Error('El archivo de actualización está vacío o supera el tamaño admitido.');
   const container=z.object({kind:z.literal('resumen-labs-private-update-v1'),envelope:z.unknown(),package:z.string().min(1).max(Math.ceil(MAX_UPDATE_BYTES/3)*4)}).strict().parse(JSON.parse(bytes.toString('utf8')));
   const release=verifyEnvelope(container.envelope,this.publicKey);
   if(compareVersions(release.version,this.currentVersion)<=0)throw Error('Este archivo no contiene una versión más reciente del estudio.');
   const archive=Buffer.from(container.package,'base64');
   if(archive.length>MAX_UPDATE_BYTES||archive.toString('base64')!==container.package)throw Error('El archivo contiene un paquete incompleto o con una codificación no admitida.');
   inspectUpdatePackage(archive,release);active.controller.signal.throwIfAborted();
   const files=this.paths(release);await mkdir(files.folder,{recursive:true});
   const temporary=files.packagePath+'.'+randomUUID()+'.tmp';
   try{await writeFile(temporary,archive,{flag:'wx',mode:0o600});await replaceFile(temporary,files.packagePath);}finally{await rm(temporary,{force:true});}
   await this.atomic(files.envelopePath,container.envelope);
   await verifyAndExtractUpdate(files.packagePath,files.envelopePath,stage,this.publicKey);active.controller.signal.throwIfAborted();
   this.candidate={manifest:release,envelope:container.envelope};await this.atomic(this.file('release.json'),container.envelope);
   await this.transition({status:'ready',message:`La versión ${release.version} está comprobada. Puedes aplicarla y reabrir el estudio; tus proyectos y modelos se conservan.`,progress:100,bytes:archive.length,totalBytes:archive.length,version:release.version});
  }catch(error){await this.transition({status:active.controller.signal.aborted?'cancelled':'failed',message:active.controller.signal.aborted?'Comprobación cancelada. Tus proyectos y modelos se conservan.':this.errorMessage(error),progress:null});}
  finally{await rm(stage,{recursive:true,force:true});this.active=null;}
  return this.state();
 }
 private async launch(executable:string,args:string[]):Promise<number>{
  if(this.options.launch)return this.options.launch(executable,args);
  // WinPS ConsoleHost can exit successfully without running -File when
  // CREATE_DETACHED_PROCESS removes its console. unref() still lets the
  // worker outlive Node. Keep its cwd outside app so Windows can swap app.
  return new Promise((resolve,reject)=>{const child:ChildProcess=spawn(executable,args,{cwd:this.installDirectory!,windowsHide:true,detached:false,stdio:'ignore'});child.once('error',reject);child.once('spawn',()=>{if(!child.pid){reject(Error('No se pudo iniciar la actualización.'));return;}child.unref();resolve(child.pid);});});
 }
 async apply(){
  await this.initialize();await this.ensureSupported();this.ensureIdle();
  if(this.job.status!=='ready')throw new ProjectError('Descarga y comprueba primero la actualización disponible.',409);
  const candidate=this.candidate??await this.readCandidate();
  if(!candidate||compareVersions(candidate.manifest.version,this.currentVersion)<=0)throw new ProjectError('Esta actualización no es más reciente que el estudio instalado.',409);
  const files=this.paths(candidate.manifest),envelope=JSON.parse(await readFile(files.envelopePath,'utf8')),release=verifyEnvelope(envelope,this.publicKey);
  if(release.package.sha256!==candidate.manifest.package.sha256||release.version!==candidate.manifest.version)throw new ProjectError('Cambió la actualización preparada. Compruébala de nuevo.',409);
  const item=await lstat(files.packagePath);if(!item.isFile()||item.isSymbolicLink()||item.size>MAX_UPDATE_BYTES)throw new ProjectError('La actualización preparada no es un archivo válido.',409);
  inspectUpdatePackage(await readFile(files.packagePath),release);
  await rm(this.file('handoff.json'),{force:true});
  await this.transition({status:'applying',message:'Guardando el estudio, aplicando la actualización y reabriendo la conexión…',progress:null,version:release.version,workerPid:undefined,updatedAt:new Date().toISOString()});
  try{
   const executable=path.join(process.env.WINDIR||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
   const args=['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-WindowStyle','Hidden','-File',path.join(this.installDirectory!,'apply-update.ps1'),'-InstallDir',this.installDirectory!,'-DataDirectory',this.engine.directory,'-Port',String(Number(process.env.ENGINE_PORT)||3711),'-PackagePath',files.packagePath,'-EnvelopePath',files.envelopePath];
   if(process.env.RESUMEN_LAUNCH_NO_TRAY==='1')args.push('-NoTray');
   const workerPid=await this.launch(executable,args);await this.atomic(this.file('handoff.json'),{workerPid,createdAt:new Date().toISOString(),version:release.version});this.watchWorker();
  }catch(error){await this.transition({status:'failed',message:this.errorMessage(error),progress:null});throw error;}
  return this.state();
 }
 async cancel(){
  if(!this.active)throw new ProjectError(this.job.status==='applying'?'La actualización ya se está aplicando. Espera a que el estudio se reabra.':'No hay una descarga de actualización en curso.',409);
  this.active.controller.abort();return this.state();
 }
}
