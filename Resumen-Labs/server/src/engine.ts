import {replaceFile} from './atomic-files';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, statfs, unlink, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SettingsSchema, type EngineSettings, type Health, type Check } from '../../shared/src/types';
import {getAppVersion} from './version';
const run=promisify(execFile);
export function defaultDirectory(){return process.env.RESUMEN_DATA_DIR||path.join(process.env.APPDATA||os.homedir(),'ResumenLabs');}
export class Engine {
 readonly directory:string;
 constructor(directory=defaultDirectory()){this.directory=path.resolve(directory);}
 async settings():Promise<EngineSettings>{
  try{return SettingsSchema.parse(JSON.parse(await readFile(path.join(this.directory,'settings.json'),'utf8')));}
  catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw new Error('No se pudo leer la configuración. Revisa settings.json en la carpeta de trabajo.');return {ffmpegPath:process.env.FFMPEG_PATH||'ffmpeg',ffprobePath:process.env.FFPROBE_PATH||'ffprobe'};}
 }
 async save(settings:EngineSettings){
  const value=SettingsSchema.parse(settings);await mkdir(this.directory,{recursive:true});
  const dest=path.join(this.directory,'settings.json'),temp=dest+'.'+randomUUID()+'.tmp';
  // El reemplazo se realiza después de escribir el archivo completo.
  try{await writeFile(temp,JSON.stringify(value,null,2),{mode:0o600});await replaceFile(temp,dest);return value;}finally{await rm(temp,{force:true});}
 }
 async binary(executable:string):Promise<Check>{
  try {const {stdout}=await run(executable,['-version'],{timeout:5000,maxBuffer:128*1024,windowsHide:true});const version=stdout.split('\n')[0].trim();if(!/ffmpeg|ffprobe/i.test(version))return {ok:false,message:'El programa seleccionado no parece ser FFmpeg o FFprobe.'};return {ok:true,version,message:'Disponible para procesamiento local.'};}
  catch(e){return {ok:false,message:(e as NodeJS.ErrnoException).code==='ENOENT'?'No encontrado. Instálalo o indica la ruta del ejecutable en Configuración.':'No se pudo ejecutar. Comprueba la ruta y los permisos del archivo.'};}
 }
 async health():Promise<Health>{
  const settings=await this.settings();const [ffmpeg,ffprobe]=await Promise.all([this.binary(settings.ffmpegPath),this.binary(settings.ffprobePath)]);
  let storage:Check={ok:false,message:'No se pudo escribir en la carpeta de trabajo.'};let freeDiskGB:number|null=null;
  const probe=path.join(this.directory,'.write-check-'+randomUUID());
  try{await mkdir(this.directory,{recursive:true});await writeFile(probe,'ok',{flag:'wx'});await unlink(probe);const disk=await statfs(this.directory);freeDiskGB=Math.round(disk.bavail*disk.bsize/1024**3*10)/10;storage={ok:freeDiskGB>=1,message:freeDiskGB>=1?'Lectura y escritura verificadas.':'Queda menos de 1 GB libre. Libera espacio antes de continuar.'};}catch{await unlink(probe).catch(()=>{});}
  return {app:'Resumen Labs',version:getAppVersion(),checkedAt:new Date().toISOString(),ready:ffmpeg.ok&&ffprobe.ok&&storage.ok,checks:{ffmpeg,ffprobe,storage},system:{platform:os.platform(),cpu:os.cpus()[0]?.model||'No identificado',cores:os.cpus().length,memoryGB:Math.round(os.totalmem()/1024**3*10)/10,freeMemoryGB:Math.round(os.freemem()/1024**3*10)/10,freeDiskGB,dataDirectory:this.directory},settings,scope:'Datos del equipo donde se está ejecutando el motor local.'};
 }
}
