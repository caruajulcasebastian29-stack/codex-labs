import type {Shot} from '../../shared/src/types';
import type {StudiedWindow} from '../../shared/src/synchronization';
import {normalizedSpeech} from './visual-bindings';
export const STUDY_WINDOW_SECONDS=8;
export const frameTimes=(start:number,end:number)=>[start,(start+end)/2,end-Math.min(1/30,(end-start)/6)];
export type SceneWindow=Pick<StudiedWindow,'id'|'shotId'|'start'|'end'|'sampleTimes'>;
/** Every source shot is covered. Long shots are split so actions are not pooled. */
export function studyWindows(shots:Shot[],duration:number):SceneWindow[]{
 const result:SceneWindow[]=[];let cursor=0;
 for(const shot of shots){
  if(!Number.isFinite(shot.start)||!Number.isFinite(shot.end)||shot.start<cursor-.001||shot.end<=shot.start||shot.end>duration+.01)throw Error('La detección de planos no cubre una película válida. Analiza de nuevo sus imágenes.');
  if(shot.start>cursor+.05)throw Error('Faltan imágenes entre planos. Analiza la película completa antes de sincronizar.');
  for(let start=shot.start,n=0;start<shot.end-.001;start+=STUDY_WINDOW_SECONDS,n++){
   const end=Math.min(start+STUDY_WINDOW_SECONDS,shot.end);
   if(end-start<.04)continue;
   result.push({id:`${shot.id}:window-${n+1}`,shotId:shot.id,start,end,sampleTimes:frameTimes(start,end)});
  }
  cursor=shot.end;
 }
 if(!result.length||Math.abs(cursor-duration)>.05)throw Error('El estudio necesita los planos de toda la película, incluido su comienzo y final.');
 return result;
}
/** Splitting known text does not split or regenerate speech. */
export function spokenPhrases(text:string):string[]{
 const normalized=normalizedSpeech(text),sentences=Array.from(new Intl.Segmenter('es',{granularity:'sentence'}).segment(normalized),s=>s.segment.trim()).filter(Boolean),result:string[]=[];
 for(const sentence of sentences){
  const pieces=sentence.split(/(?<=[,;:])\s+/u);let current='';
  for(const piece of pieces){if(current&&(current+' '+piece).split(/\s+/u).length>24){result.push(current);current=piece;}else current+=(current?' ':'')+piece;}
  if(current)result.push(current);
 }
 if(normalizedSpeech(result.join(' '))!==normalized)throw Error('No se pudo separar el guion sin cambiar sus palabras.');
 return result;
}
const stop=new Set('a al algo ante como con contra cual cuando de del desde donde el ella ellas ellos en entre era es esa ese eso esta estaba este esto fue ha hacia hasta hay la las le les lo los mas me mi mis muy no nos o para pero por porque que quien se si sin sobre son su sus te tiene todo tu un una uno unos y ya'.split(' '));
const words=(s:string)=>s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[a-z0-9]{3,}/g)?.filter(w=>!stop.has(w)).map(w=>w.length>6?w.slice(0,-2):w)??[];
/** Retrieval is only a shortlist. The model must compare actual images later. */
export function rankSceneWindows(text:string,windows:StudiedWindow[],dialogue:(start:number,end:number)=>string,preferred?:{start:number;end:number}){
 const query=[...new Set(words(text))];
 return windows.map(w=>{
  const visual=words(w.description+' '+w.visibleText),spoken=words(dialogue(w.start,w.end));
  const score=query.reduce((n,q)=>n+(visual.includes(q)?3:0)+(spoken.includes(q)?1:0),0);
  const distance=preferred?Math.max(preferred.start-w.end,w.start-preferred.end,0):0;
  return {window:w,score,distance};
 }).sort((a,b)=>b.score-a.score||a.distance-b.distance||a.window.start-b.window.start).map(item=>item.window);
}
