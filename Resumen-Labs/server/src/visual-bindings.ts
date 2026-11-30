import type {AnalysisResult} from '../../shared/src/types';
import type {NarratorTurn,ScriptSection} from '../../shared/src/duo';
import {ProjectError} from './projects';
import {mergeRanges,type SourceRange} from './source-ranges';

export type ResolvedVisualBeat={text:string;visualQuery?:string;cueIds:string[];shotIds:string[];sourceRanges:SourceRange[]};
export const normalizedSpeech=(text:string)=>text.replace(/\s+/gu,' ').trim();
/** A trailer's visual query selects existing words, never a new instruction. */
export const literalVisualQuery=(text:string,query:string)=>{
 const speech=normalizedSpeech(text),part=normalizedSpeech(query);
 return !!part&&(` ${speech} `).includes(` ${part} `);
};
/** Resolve identifiers against this analysis; external timestamps are never trusted. */
export function resolveVisualBeats(turn:NarratorTurn,analysis:AnalysisResult,scene:{cueIds:string[];shotIds:string[];start:number;end:number;section?:ScriptSection}):ResolvedVisualBeat[]|undefined{
 if(!turn.visualBeats)return;
 if(normalizedSpeech(turn.visualBeats.map(b=>b.text).join(' '))!==normalizedSpeech(turn.text))throw new ProjectError('El mapa visual debe contener exactamente todo el texto del turno, en el mismo orden. No se ha cambiado el guion.');
 const cues=new Map(analysis.transcript.map(c=>[c.id,c])),shots=new Map(analysis.shots.map(s=>[s.id,s]));
 return turn.visualBeats.map((beat,i)=>{
  if(beat.visualQuery!==undefined){
   if(scene.section!=='trailer')throw new ProjectError(`Frase ${i+1}: visualQuery sólo se admite en la sección TRAILER.`);
   if(!literalVisualQuery(beat.text,beat.visualQuery))throw new ProjectError(`Frase ${i+1}: visualQuery debe ser un fragmento literal y continuo de palabras completas del texto de esa frase.`);
  }
  const cueIds=[...new Set(beat.cueIds)],shotIds=[...new Set(beat.shotIds)];
  const refs=cueIds.map(id=>{const c=cues.get(id);if(!c||!scene.cueIds.includes(id))throw new ProjectError(`Frase ${i+1}: el diálogo ${id} no pertenece a esta escena.`);return c;});
  const first=Math.min(...refs.map(c=>c.start)),last=Math.max(...refs.map(c=>c.end));
  const selected=shotIds.map(id=>{const s=shots.get(id);if(!s||!scene.shotIds.includes(id)||s.start>=last||s.end<=first)throw new ProjectError(`Frase ${i+1}: el plano ${id} no acompaña sus referencias. Revisa la imagen antes de vincularlo.`);return {start:s.start,end:s.end};});
  // An explicit shot narrows the image selection instead of being pooled with
  // every dialogue in the scene. Citations alone do not certify visual meaning.
  const sourceRanges=mergeRanges(selected.length?selected:refs.map(({start,end})=>({start,end})));
  if(!sourceRanges.length||sourceRanges.some(r=>!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end<=r.start))throw new ProjectError(`Frase ${i+1}: no hay un intervalo visual válido.`);
  return {text:beat.text,...(beat.visualQuery!==undefined?{visualQuery:beat.visualQuery}:{}),cueIds,shotIds,sourceRanges};
 });
}
