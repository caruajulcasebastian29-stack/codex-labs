import {ProjectError} from './projects';
import type {TranscriptSegment} from '../../shared/src/types';

/** Import timing as supplied; never invent missing words or silently shift cues. */
export function parseSrt(content:string,duration:number):TranscriptSegment[]{
 if(Buffer.byteLength(content,'utf8')>2*1024*1024)throw new ProjectError('El SRT supera 2 MB.');
 const blocks=content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n[ \t]*\n+/);
 if(!content.trim()||blocks.length>15000)throw new ProjectError('El SRT está vacío o contiene demasiados fragmentos.');
 const clock=(h:string,m:string,s:string,ms:string)=>Number(h)*3600+Number(m)*60+Number(s)+Number(ms)/1000;
 let previous=-1;
 return blocks.map((block,index)=>{
  const lines=block.trim().split('\n');
  if(/^\d+$/.test(lines[0]))lines.shift();
  const match=lines.shift()?.match(/^(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})\s+-->\s+(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})\s*$/);
  if(!match)throw new ProjectError(`El fragmento ${index+1} no tiene tiempos SRT válidos.`);
  const start=clock(...match.slice(1,5) as [string,string,string,string]),end=clock(...match.slice(5,9) as [string,string,string,string]);
  if(start<previous||end<=start||end>duration)throw new ProjectError(`El fragmento ${index+1} está desordenado o fuera de la película. Comprueba que el SRT corresponde a esta versión.`);
  previous=start;
  const text=lines.join(' ').replace(/<\/?(?:i|b|u)>/gi,'').trim();
  if(!text||text.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text))throw new ProjectError(`El fragmento ${index+1} tiene texto vacío o no válido.`);
  return {id:`srt-${index+1}`,start,end,text,words:[],language:'und'};
 });
}
