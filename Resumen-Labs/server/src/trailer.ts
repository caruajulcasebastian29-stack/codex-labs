import {z} from 'zod';
import {literalVisualQuery,normalizedSpeech} from './visual-bindings';

export type TrailerBeat={text:string;visualQuery:string};
export type TrailerPhrase={text:string;candidates:{id:string;text:string}[]};
const Phrase=z.object({text:z.string().trim().min(1).max(4000),candidates:z.array(z.object({id:z.string().min(1).max(160),text:z.string().trim().min(1).max(4000)}).strict()).min(1).max(32)}).strict();
/** Grammar supplies original spans. Generated responses can only choose an ID;
 * neither the spoken words nor their boundaries are authored by a model. */
export function validateTrailerPhrases(text:string,value:unknown):TrailerPhrase[]{
 const phrases=z.array(Phrase).min(1).max(12).parse(value);
 if(normalizedSpeech(phrases.map(p=>p.text).join(' '))!==normalizedSpeech(text))throw Error('El análisis del TRÁILER debe conservar todas las palabras del guion en su orden original.');
 for(const part of phrases){
  if(new Set(part.candidates.map(c=>c.id)).size!==part.candidates.length)throw Error('El análisis del TRÁILER repitió un identificador de búsqueda.');
  if(part.candidates.some(c=>!literalVisualQuery(part.text,c.text)||normalizedSpeech(c.text).split(' ').length>24))throw Error('La idea visual del TRÁILER debe ser un fragmento literal de su propia narración, de hasta 24 palabras.');
 }
 return phrases;
}
export {literalVisualQuery} from './visual-bindings';
