import {readFile,rm} from 'node:fs/promises';
import {command} from './voices';
import {JPEG_OUTPUT_ARGS} from './jpeg-output';

/** A successful FFmpeg exit may produce zero frames (notably near EOF/VFR).
 * Never publish such a path. The fallback decodes only this source window,
 * selecting its last frame at/before the requested time, never a later scene. */
export async function extractSceneFrame(ffmpeg:string,source:string,window:{start:number;end:number},time:number,output:string,signal:AbortSignal,run:typeof command=command){
 if(!Number.isFinite(time)||!Number.isFinite(window.start)||!Number.isFinite(window.end)||window.start<0||time<window.start||time>=window.end||window.end-window.start>8.01)throw Error('El fotograma debe pertenecer a un intervalo válido de la película.');
 const remaining=window.end-time,span=Math.min(window.end-window.start,Math.max(time-window.start+1e-6,Math.min(1/30,window.end-window.start)));
 const filters='scale=640:640:force_original_aspect_ratio=decrease:out_range=full';
 const attempts=[
  ['-ss',String(time),'-t',String(remaining),'-i',source,'-vf',`trim=end=${remaining},${filters}`],
  ['-ss',String(window.start),'-t',String(span),'-i',source,'-vf',`${filters},trim=end=${span}${time>window.start?',reverse':''}`],
 ];
 let detail='FFmpeg terminó sin producir una imagen JPEG.';
 for(const args of attempts){
  signal.throwIfAborted();await rm(output,{force:true});
  try{
   await run(ffmpeg,['-v','error','-nostdin','-y','-protocol_whitelist','file,pipe','-threads','1',...args,'-map','0:V:0','-filter_threads','1','-frames:v','1',...JPEG_OUTPUT_ARGS,output],signal,'',undefined,60000);
   const bytes=await readFile(output);
   if(bytes.length>=32&&bytes.length<=2*1024*1024&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes.at(-2)===0xff&&bytes.at(-1)===0xd9)return;
   detail='El archivo extraído no es un JPEG completo.';
  }catch(error){signal.throwIfAborted();detail=(error as NodeJS.ErrnoException).code==='ENOENT'?'FFmpeg terminó sin producir una imagen JPEG.':error instanceof Error?error.message:'No se pudo extraer la imagen.';}
 }
 await rm(output,{force:true});
 throw Error(`No se pudo extraer el fotograma de ${time.toFixed(2)} s dentro de ${window.start.toFixed(2)}–${window.end.toFixed(2)} s, ni con búsqueda directa ni con decodificación del fragmento. El estudio guardado se conserva. ${detail.slice(0,400)}`);
}
