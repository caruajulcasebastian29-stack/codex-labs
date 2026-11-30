import {JPEG_OUTPUT_ARGS} from './jpeg-output';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {command} from './voices';
/** All supplied frames remain visible in chronological, equal-sized panels.
 * One encoded filmstrip avoids running the vision encoder once per frame. */
export class VisualEvidence {
 private cache=new Map<string,string>();
 constructor(private ffmpeg:()=>Promise<string>){}
 clear(){this.cache.clear();}
 async pack(images:string[],signal:AbortSignal){
  signal.throwIfAborted();if(images.length===1)return images[0];
  if(images.length<1||images.length>3)throw Error('La evidencia visual admite entre uno y tres fotogramas por plano.');
  const key=createHash('sha256').update(JSON.stringify({recipe:1,images,panel:'384x216'})).digest('hex'),cached=this.cache.get(key);if(cached)return cached;
  const folder=await mkdtemp(path.join(os.tmpdir(),'resumen-filmstrip-'));
  try{
   const inputs:string[]=[];for(const [i,image] of images.entries()){const file=path.join(folder,'frame-'+i+'.jpg');await writeFile(file,Buffer.from(image,'base64'));inputs.push('-i',file);}
   const filters=images.map((_image,i)=>`[${i}:v]scale=384:216:force_original_aspect_ratio=decrease:out_range=full,format=yuvj420p,pad=384:216:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1[v${i}]`);
   filters.push(images.map((_image,i)=>`[v${i}]`).join('')+`hstack=inputs=${images.length}[strip]`);
   const output=path.join(folder,'strip.jpg');await command(await this.ffmpeg(),['-v','error','-nostdin','-y','-filter_complex_threads','1','-threads','1',...inputs,'-filter_complex',filters.join(';'),'-map','[strip]','-frames:v','1',...JPEG_OUTPUT_ARGS,output],signal,'',undefined,30000);
   const data=await readFile(output);if(data.length<32||data.length>2*1024*1024)throw Error('No se pudo conservar una tira visual válida.');signal.throwIfAborted();
   const packed=data.toString('base64');if(this.cache.size>=64)this.cache.delete(this.cache.keys().next().value!);this.cache.set(key,packed);return packed;
  }finally{await rm(folder,{recursive:true,force:true});}
 }
}
