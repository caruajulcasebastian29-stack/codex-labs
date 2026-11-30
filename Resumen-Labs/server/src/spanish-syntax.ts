import {runLocalNlp} from './local-nlp';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isAbsolute} from 'node:path';
import {z} from 'zod';

export const SYNTAX_METHOD='spacy-spanish-dependencies' as const;
const helper=fileURLToPath(new URL('../python/segment_spanish.py',import.meta.url));
const Text=z.string().trim().min(1).max(4000).refine(t=>!t.includes('\0')&&/[\p{L}\p{N}]/u.test(t),'El texto hablado no es válido.');
const Identity={schemaVersion:z.literal(1),method:z.literal(SYNTAX_METHOD),model:z.literal('es_core_news_sm'),modelVersion:z.literal('3.8.0')};
const Ready=z.object({...Identity,ready:z.literal(true)}).strict();
const Parsed=z.object({...Identity,textSha256:z.string().regex(/^[a-f0-9]{64}$/),wordCount:z.number().int().min(1).max(512),cuts:z.array(z.number().int().positive()).max(39)}).strict();
const WordBoundary=z.number().int().nonnegative();
const Candidate=z.object({id:z.string().regex(/^[a-z][a-z0-9-]{0,79}$/),startWord:WordBoundary,endWord:WordBoundary}).strict();
const TrailerParsed=z.object({...Identity,textSha256:z.string().regex(/^[a-f0-9]{64}$/),wordCount:z.number().int().min(1).max(512),units:z.array(z.object({startWord:WordBoundary,endWord:WordBoundary,candidates:z.array(Candidate).min(1).max(32)}).strict()).min(1).max(12)}).strict();
export type TrailerPhrase={text:string;candidates:{id:string;text:string}[]};
export interface SyntaxParser{assertReady(signal:AbortSignal):Promise<void>;segment(text:string,signal:AbortSignal):Promise<string[]>;trailer?(text:string,signal:AbortSignal):Promise<TrailerPhrase[]>;}
export type SyntaxRunner=(python:string,stdin:string,signal:AbortSignal)=>Promise<string>;
/** Parses syntax on CPU in a private environment, with no generative text or times. */
export class SpanishSyntax implements SyntaxParser{
 constructor(private runner:SyntaxRunner=(python,stdin,signal)=>runLocalNlp(python,helper,stdin,signal),private python:()=>string|undefined=()=>process.env.RESUMEN_SYNTAX_PYTHON){}
 private async request(value:unknown,signal:AbortSignal){
  signal.throwIfAborted();const python=this.python();
  if(!python||!isAbsolute(python)||python.includes('\0'))throw Error('Prepara el analizador gramatical desde «Preparar sincronización de imágenes».');
  const output=await this.runner(python,JSON.stringify(value),signal);signal.throwIfAborted();
  if(Buffer.byteLength(output)>32768)throw Error('El analizador devolvió demasiados datos.');
  try{return JSON.parse(output) as unknown;}catch{throw Error('El analizador gramatical no devolvió un resultado completo.');}
 }
 async assertReady(signal:AbortSignal){Ready.parse(await this.request({mode:'check'},signal));}
 async segment(text:string,signal:AbortSignal):Promise<string[]>{
  signal.throwIfAborted();const speech=Text.parse(text).replace(/\s+/gu,' '),words=speech.split(' ');
  if(words.length>512)throw Error('Divide la intervención en turnos más breves para separar sus acciones sin perder palabras.');
  if(words.length===1)return [speech];
  const result=Parsed.parse(await this.request({mode:'segment',text:speech},signal));
  if(result.textSha256!==createHash('sha256').update(speech).digest('hex')||result.wordCount!==words.length||result.cuts.some((cut,i)=>cut>=words.length||(i>0&&cut<=result.cuts[i-1])))throw Error('Las fronteras gramaticales no corresponden al texto actual.');
  const bounds=[0,...result.cuts,words.length];return bounds.slice(1).map((end,i)=>words.slice(bounds[i],end).join(' '));
 }
 async trailer(text:string,signal:AbortSignal):Promise<TrailerPhrase[]>{
  signal.throwIfAborted();const speech=Text.parse(text).replace(/\s+/gu,' '),words=speech.split(' ');
  if(words.length>512)throw Error('Divide la introducción en turnos más breves para conservar todas sus ideas.');
  const result=TrailerParsed.parse(await this.request({mode:'trailer',text:speech},signal));
  if(result.textSha256!==createHash('sha256').update(speech).digest('hex')||result.wordCount!==words.length)throw Error('Las ideas del TRÁILER no corresponden al texto actual.');
  let cursor=0;const ids=new Set<string>();
  const units=result.units.map(unit=>{
   if(unit.startWord!==cursor||unit.endWord<=unit.startWord||unit.endWord>words.length)throw Error('Las ideas gramaticales omitieron, repitieron o reordenaron palabras del TRÁILER.');
   cursor=unit.endWord;
   const candidates=unit.candidates.map(candidate=>{
    if(ids.has(candidate.id)||candidate.startWord<unit.startWord||candidate.endWord>unit.endWord||candidate.endWord<=candidate.startWord||candidate.endWord-candidate.startWord>24)throw Error('Una opción visual no pertenece literalmente a su idea del TRÁILER.');
    ids.add(candidate.id);return {id:candidate.id,text:words.slice(candidate.startWord,candidate.endWord).join(' ')};
   });
   return {text:words.slice(unit.startWord,unit.endWord).join(' '),candidates};
  });
  if(cursor!==words.length)throw Error('Las ideas gramaticales no cubren toda la introducción.');
  return units;
 }
}
