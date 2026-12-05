import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, rm, readdir, statfs, lstat, rmdir } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Request } from 'express';
import { MediaProjectSchema, type MediaProject } from '../../shared/src/types';
import type { Engine } from './engine';
import {sourceSignature} from './render-cache';
const run=promisify(execFile);
const formats='mov,matroska,webm,avi,mpegts,ogg,asf,mpeg';
const extensions=new Set(['.mp4','.m4v','.mov','.mkv','.webm','.avi','.ts','.ogg','.wmv','.mpg','.mpeg']);
const maxBytes=32*1024**3;
export class ProjectError extends Error { constructor(message:string,readonly status=400){super(message);} }
export class Projects {
 private importing=false;
 private legacyVideo=new Map<string,{signature:string;picture:Promise<{duration:number;videoStreamIndex:number}>}>();
 private async probe(source:string){
  const settings=await this.engine.settings();
  try{
   const {stdout}=await run(settings.ffprobePath,[
    '-v','error','-protocol_whitelist','file,pipe','-format_whitelist',formats,'-show_format','-show_streams','-of','json',source
   ],{timeout:120000,maxBuffer:4*1024**2,windowsHide:true});
   return JSON.parse(stdout);
  }catch(error){
   throw new ProjectError((error as NodeJS.ErrnoException).code==='ENOENT'?'FFprobe no está disponible. Revisa Configuración.':'No se pudo leer el video. Puede estar dañado, protegido o tener un formato incompatible.');
  }
 }
 private picture(meta:any){
  const streams=Array.isArray(meta.streams)?meta.streams:[];
  const video=streams.find((stream:any)=>stream.codec_type==='video'&&!stream.disposition?.attached_pic);
  const tagged=String(video?.tags?.DURATION??video?.tags?.duration??'').match(/^(\d+):(\d+):(\d+(?:\.\d+)?)$/);
  const trackDurations=[Number(video?.duration),tagged?Number(tagged[1])*3600+Number(tagged[2])*60+Number(tagged[3]):NaN,Number(meta.format?.duration)];
  const duration=trackDurations.find(value=>Number.isFinite(value)&&value>0);
  if(!video||!Number.isInteger(video.index)||video.index<0||!(video.width>0&&video.height>0)||duration===undefined)throw new ProjectError('El archivo no contiene una película con duración y dimensiones válidas.');
  return {video,streams,duration,videoStreamIndex:video.index as number};
 }
 private async legacyPicture(id:string,project:MediaProject){
  if(!project.sourceMediaId)throw new ProjectError('Archivo del proyecto inválido.',404);
  const source=path.join(this.folder(id),project.sourceMediaId);
  const signature=await sourceSignature(source);
  let cached=this.legacyVideo.get(id);
  if(cached?.signature!==signature){
   const picture=this.probe(source).then(meta=>{
    const {duration,videoStreamIndex}=this.picture(meta);
    return {duration,videoStreamIndex};
   });
   cached={signature,picture};
   this.legacyVideo.set(id,cached);
   if(this.legacyVideo.size>64)this.legacyVideo.delete(this.legacyVideo.keys().next().value!);
  }
  try{return await cached.picture;}
  catch(error){if(this.legacyVideo.get(id)===cached)this.legacyVideo.delete(id);throw error;}
 }
 constructor(private engine:Engine){}
 get root(){return path.join(this.engine.directory,'projects');}
 folder(id:string){if(!/^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(id))throw new ProjectError('Proyecto no encontrado.',404);return path.join(this.root,id);}
 async get(id:string):Promise<MediaProject>{try{const project=MediaProjectSchema.parse(JSON.parse(await readFile(path.join(this.folder(id),'project.json'),'utf8')));if(project.id!==id)throw new Error('Identidad inválida');if(project.videoStreamIndex!==undefined)return project;try{return {...project,...await this.legacyPicture(id,project)};}catch{return project;}}catch(e){if(e instanceof ProjectError)throw e;throw new ProjectError('No se pudo abrir el proyecto.',404);}}
 async list(){await mkdir(this.root,{recursive:true});const dirs=await readdir(this.root,{withFileTypes:true});const projects:MediaProject[]=[];let skipped=0;for(const d of dirs){if(d.isDirectory()&&!d.name.startsWith('.')){try{projects.push(await this.get(d.name));}catch{skipped++;}}}return {projects:projects.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)),skipped};}
 async import(req:Request){
  if(this.importing)throw new ProjectError('Ya hay una importación en curso. Espera a que termine.',409);
  this.importing=true;let temp='';
  try{
   if(req.get('content-type')!=='application/octet-stream')throw new ProjectError('Envía el archivo de video original.');
   let originalName:string;try{originalName=decodeURIComponent(req.get('x-file-name')||'');}catch{throw new ProjectError('El nombre del archivo no es válido.');}
   originalName=originalName.split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g,'').slice(0,240);
   const ext=path.extname(originalName).toLowerCase();if(!extensions.has(ext))throw new ProjectError('Formato no admitido. Usa MP4, MOV, MKV, WebM, AVI, TS, OGG, WMV o MPEG.');
   const size=Number(req.get('x-file-size'));
   if(!Number.isSafeInteger(size)||size<=0||size>maxBytes)throw new ProjectError('El archivo debe tener contenido y no superar 32 GB.',413);
   await mkdir(this.root,{recursive:true});const disk=await statfs(this.root);if(disk.bavail*disk.bsize<size+1024**3)throw new ProjectError('No hay espacio suficiente. Se necesita el tamaño de la película más 1 GB libre.',507);
   const id=randomUUID();temp=path.join(this.root,'.import-'+id);await mkdir(temp);const filename='source'+ext;const source=path.join(temp,filename);let received=0;
   const counter=new Transform({transform(chunk,_encoding,callback){received+=chunk.length;callback(received>size?new ProjectError('El tamaño recibido supera el declarado.',413):null,chunk);}});
   await pipeline(req,counter,createWriteStream(source,{flags:'wx'}));
   if(received!==size)throw new ProjectError('La transferencia quedó incompleta. Vuelve a seleccionar la película.');
   const meta=await this.probe(source);
   const {video,streams,duration,videoStreamIndex}=this.picture(meta);
   const [n,d]=String(video.avg_frame_rate||'0/1').split('/').map(Number);const fps=d&&Number.isFinite(n/d)?Math.round(n/d*1000)/1000:0;
   const timestamp=new Date().toISOString();const project:MediaProject={id,name:originalName.replace(/\.[^.]+$/,'')||'Película',originalName,sourceMediaId:filename,duration,videoStreamIndex,resolution:{width:video.width,height:video.height},fps,currentStage:2,createdAt:timestamp,updatedAt:timestamp,schemaVersion:1,sizeBytes:received,videoCodec:video.codec_name||'desconocido',container:meta.format?.format_name||'desconocido',audioTracks:streams.filter((s:any)=>s.codec_type==='audio').map((s:any)=>({index:s.index,codec:s.codec_name||'desconocido',channels:s.channels||0,language:!s.tags?.language||s.tags.language==='und'?'Sin indicar':s.tags.language}))};
   await writeFile(path.join(temp,'project.json'),JSON.stringify(project,null,2),{flag:'wx',mode:0o600});await rename(temp,this.folder(id));temp='';return project;
  }finally{if(temp)await rm(temp,{recursive:true,force:true});this.importing=false;}
 }
 async remove(id:string){
  const folder=this.folder(id);
  const directory=await lstat(folder).catch(error=>{
   if(error.code==='ENOENT')throw new ProjectError('El proyecto ya no está en la lista.',404);
   throw error;
  });
  if(!directory.isDirectory()||directory.isSymbolicLink())throw new ProjectError('No se pudo comprobar la carpeta del proyecto.',409);
  const project=await this.get(id);
  try{
   // Keep the record visible and retryable until the project files are gone.
   const entries=await readdir(folder);
   for(const name of entries){
    if(name==='project.json'||name===project.sourceMediaId)continue;
    await rm(path.join(folder,name),{recursive:true,force:true,maxRetries:3,retryDelay:150});
   }
   if(project.sourceMediaId)await rm(path.join(folder,project.sourceMediaId),{force:true,maxRetries:3,retryDelay:150});
   const metadata=path.join(folder,'project.json');
   const record=await readFile(metadata);
   await rm(metadata);
   try{await rmdir(folder);}catch(error){
    await writeFile(metadata,record,{flag:'wx',mode:0o600});
    throw error;
   }
   this.legacyVideo.delete(id);
   return {deleted:true};
  }catch{
   throw new ProjectError('La eliminación quedó incompleta y puede haber archivos del proyecto ya borrados. Cierra los archivos abiertos y vuelve a pulsar «Eliminar proyecto».',409);
  }
 }
 async media(id:string){const p=await this.get(id);if(!p.sourceMediaId||!/^source\.[a-z0-9]+$/.test(p.sourceMediaId))throw new ProjectError('Archivo del proyecto inválido.',404);return path.join(this.folder(id),p.sourceMediaId);}
}
