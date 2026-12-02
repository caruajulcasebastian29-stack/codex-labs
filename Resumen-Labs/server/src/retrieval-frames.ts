import {readFile,rm} from 'node:fs/promises';
import {command} from './voices';
/** Fixed-size search input, bounded to its source window; never decode another scene. */
export async function searchFrame(ffmpeg:string,source:string,window:{start:number;end:number},time:number,file:string,signal:AbortSignal){
 if(![window.start,window.end,time].every(Number.isFinite)||window.start<0||window.end<=window.start||window.end-window.start>8.01||time<window.start||time>=window.end)throw Error('Fotograma de búsqueda fuera de su escena.');
 const remaining=window.end-time,span=Math.max(1e-6,time-window.start+1e-6);const filters='scale=224:224:flags=bilinear,format=rgb24';
 const attempts=[['-ss',String(time),'-t',String(remaining),'-i',source,'-vf',`trim=end=${remaining},${filters}`],['-ss',String(window.start),'-t',String(span),'-i',source,'-vf',`trim=end=${span}${time>window.start?',reverse':''},${filters}`]];let detail='sin fotograma';
 try{for(const args of attempts){signal.throwIfAborted();await rm(file,{force:true});try{await command(ffmpeg,['-v','error','-nostdin','-y','-threads','1','-protocol_whitelist','file,pipe',...args,'-map','0:V:0','-filter_threads','1','-frames:v','1','-threads:v','1','-f','rawvideo',file],signal,'',undefined,60000);const bytes=await readFile(file);if(bytes.length===224*224*3)return bytes.toString('base64');detail='dimensiones incompletas';}catch(e){signal.throwIfAborted();detail=(e as Error).message;}}throw Error('No se pudo extraer la muestra visual: '+detail.slice(0,400));}finally{await rm(file,{force:true});}
}
