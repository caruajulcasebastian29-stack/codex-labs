import {createHash,randomUUID} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {mkdir,copyFile,rm,readdir,stat,utimes} from 'node:fs/promises';
import {replaceFile} from './atomic-files';
import path from 'node:path';
import type {MontageClip,MontageSettings} from './montage';
export async function hashRenderFile(file:string){
 const hash=createHash('sha256');
 for await(const chunk of createReadStream(file))hash.update(chunk);
 return hash.digest('hex');
}
export async function sourceSignature(file:string){const s=await stat(file);return JSON.stringify({file,size:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs});}
// Reading the whole source is required on a new path or file revision. Share
// the in-flight read between the editing and cuts services.
const contentReads=new Map<string,{signature:string;value:Promise<string>}>();
export async function sourceContentHash(file:string){
 const signature=await sourceSignature(file),cached=contentReads.get(file);
 if(cached?.signature===signature)return cached.value;
 const value=(async()=>{
  const hash=await hashRenderFile(file);
  if(await sourceSignature(file)!==signature)throw Error('La película cambió al verificar su contenido. Vuelve a preparar los cortes.');
  return hash;
 })();
 const entry={signature,value};
 contentReads.set(file,entry);
 if(contentReads.size>8)contentReads.delete(contentReads.keys().next().value!);
 try{return await value;}catch(error){if(contentReads.get(file)===entry)contentReads.delete(file);throw error;}
}
export function renderKey(source:string,encoder:string,clip:MontageClip,settings:MontageSettings){return createHash('sha256').update(JSON.stringify({version:3,...(clip.freeze?{freeze:true}:{}),source,encoder,start:clip.sourceStart.toFixed(6),frames:clip.frames,format:settings.format,resolution:settings.resolution,fit:settings.fit,profile:'h264-crf20-veryfast-yuv420p-limited-bf0-30fps-timescale15360'})).digest('hex');}
export async function pruneCache(folder:string,maxBytes=2*1024**3,maxFiles=1000){const entries=await readdir(folder,{withFileTypes:true}).catch(()=>[]);const files=[];for(const e of entries){if(!e.isFile()||!/^[a-f0-9]{64}\.mp4$/.test(e.name))continue;const file=path.join(folder,e.name);const s=await stat(file).catch(()=>null);if(s)files.push({file,size:s.size,time:s.mtimeMs});}files.sort((a,b)=>a.time-b.time);let size=files.reduce((n,f)=>n+f.size,0),count=files.length;for(const f of files){if(size<=maxBytes&&count<=maxFiles)break;await rm(f.file,{force:true});size-=f.size;count--;}}
export async function storeRender(folder:string,key:string,source:string){await mkdir(folder,{recursive:true});const dest=path.join(folder,key+'.mp4'),tmp=path.join(folder,'.'+randomUUID()+'.tmp');try{await copyFile(source,tmp);await replaceFile(tmp,dest);await pruneCache(folder);}finally{await rm(tmp,{force:true});}}
export async function touchRender(file:string){const now=new Date();await utimes(file,now,now).catch(()=>{});}
