import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';

/** Known text is teacher-forced through Whisper cross-attention, never ASR. */
export const AUDIO_ALIGNMENT_METHOD='whisper-cross-attention-dtw' as const;
export const MAX_ALIGNMENT_SECONDS=30;
const MAX_BYTES=256*1024;
const MIN_MEAN=.25,MIN_CHUNK=.20;
const helper=fileURLToPath(new URL('../python/align_narration.py',import.meta.url));
const text=z.string().min(1).max(4000).refine(s=>/[\p{L}\p{N}]/u.test(s)&&!s.includes('\0')&&!/[\uD800-\uDFFF]/u.test(s),'El fragmento debe contener texto hablado válido.');
const Chunk=z.object({id:z.string().min(1).max(600).refine(s=>!!s.trim()&&!/[\x00-\x1f]/.test(s)),text}).strict();
export type NarrationTextChunk=z.infer<typeof Chunk>;
const Chunks=z.array(Chunk).min(1).max(128).refine(chunks=>new Set(chunks.map(c=>c.id)).size===chunks.length,'Los identificadores de frase deben ser únicos.').refine(chunks=>chunks.reduce((n,c)=>n+c.text.length,0)<=20000,'Divide el texto de la intervención.');
const Timing=Chunk.extend({start:z.number().finite().nonnegative(),end:z.number().finite().positive(),tokenStart:z.number().int().nonnegative(),tokenEnd:z.number().int().positive(),meanProbability:z.number().finite().min(0).max(1)}).strict();
const Result=z.object({schemaVersion:z.literal(1),method:z.literal(AUDIO_ALIGNMENT_METHOD),duration:z.number().finite().min(.1).max(MAX_ALIGNMENT_SECONDS),sampleRate:z.union([z.literal(16000),z.literal(22050),z.literal(24000),z.literal(44100),z.literal(48000)]),language:z.string().regex(/^[a-z]{2,3}$/),tokenCount:z.number().int().min(1).max(448),meanProbability:z.number().finite().min(0).max(1),chunks:z.array(Timing).min(1).max(128)}).strict();
export type NarrationAlignment=z.infer<typeof Result>;
export type AudioAlignmentRequest={python:string;modelDirectory:string;audioPath:string;durationSeconds:number;chunks:NarrationTextChunk[];signal:AbortSignal;language?:string;timeoutMs?:number};
export type AlignmentRunner=(python:string,args:string[],options:{stdin:string;signal:AbortSignal;timeoutMs:number})=>Promise<string>;

/** Reject mismatched/stale/partial timing; never fabricate a proportional map. */
export function validateNarrationAlignment(value:unknown,request:Pick<AudioAlignmentRequest,'chunks'|'durationSeconds'|'language'>):NarrationAlignment{
 const result=Result.parse(value),chunks=Chunks.parse(request.chunks),language=request.language||'es';
 if(Math.abs(result.duration-request.durationSeconds)>.001||result.language!==language)throw Error('La alineación no corresponde a la duración o al idioma del audio actual.');
 if(result.chunks.length!==chunks.length||result.meanProbability<MIN_MEAN)throw Error('La alineación del guion está incompleta o tiene demasiada incertidumbre.');
 let cursor=0,lastEnd=0,totalProbability=0;
 for(const [i,chunk] of result.chunks.entries()){
  if(chunk.id!==chunks[i].id||chunk.text!==chunks[i].text)throw Error('Los tiempos no corresponden exactamente a los fragmentos del guion actual.');
  if(chunk.tokenStart!==cursor||chunk.tokenEnd<=chunk.tokenStart||chunk.tokenEnd>result.tokenCount)throw Error('La alineación omitió o repitió parte del texto conocido.');
  if(chunk.start<lastEnd-1e-6||chunk.end>result.duration+1e-6||chunk.end-chunk.start<.04-1e-6)throw Error('La alineación contiene intervalos fuera del audio, superpuestos o sin duración válida.');
  if(chunk.meanProbability<MIN_CHUNK)throw Error('Una frase no coincide con suficiente confianza con el audio. Revisa el texto antes de montar.');
  totalProbability+=(chunk.tokenEnd-chunk.tokenStart)*chunk.meanProbability;cursor=chunk.tokenEnd;lastEnd=chunk.end;
 }
 if(cursor!==result.tokenCount||Math.abs(totalProbability/cursor-result.meanProbability)>1e-5)throw Error('La alineación no acredita todos los tokens del guion.');
 return result;
}

async function runPython(python:string,args:string[],{stdin,signal,timeoutMs}:Parameters<AlignmentRunner>[2]):Promise<string>{
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const child=spawn(python,args,{windowsHide:true,stdio:['pipe','pipe','pipe']}),output:Buffer[]=[],errors:Buffer[]=[];let bytes=0,errorBytes=0,done=false;
  const finish=(failure?:Error)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);failure?reject(failure):resolve(Buffer.concat(output).toString('utf8'));};
  const stop=(error:Error)=>{child.kill('SIGKILL');finish(error);};
  const abort=()=>stop(signal.reason instanceof Error?signal.reason:Error('Alineación cancelada. El audio existente se conserva.'));
  const timer=setTimeout(()=>stop(Error('La alineación excedió el tiempo disponible. Revisa o divide la intervención; el audio existente se conserva.')),timeoutMs);
  signal.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',(data:Buffer)=>{bytes+=data.length;if(bytes>MAX_BYTES){stop(Error('El alineador devolvió demasiados datos.'));return;}output.push(data);});
  child.stderr.on('data',(data:Buffer)=>{if(errorBytes<8192){errors.push(data.subarray(0,8192-errorBytes));errorBytes+=data.length;}});
  child.once('error',error=>finish(error));
  child.once('close',code=>{if(code===0){finish();return;}let message='No se pudo alinear el audio con el guion conocido. El audio existente se conserva.';try{const reply=JSON.parse(Buffer.concat(output).toString('utf8'));if(typeof reply.error==='string')message=reply.error.slice(0,700);}catch{const detail=Buffer.concat(errors).toString('utf8').trim();if(detail)message+=' '+detail.slice(-700);}finish(Error(message));});
  child.stdin.on('error',()=>{});child.stdin.end(stdin);if(signal.aborted)abort();
 });
}

/**
 * Align one already measured mono PCM16 WAV (0.1–30 s) with known text chunks.
 * The local small model and pinned ASR runtime must already exist. Token limits,
 * missing models and uncertain correspondence fail explicitly. This does not
 * certify pronunciation, acting or model quality. There is no ASR/proportional
 * fallback and this function never modifies or re-synthesizes the source WAV.
 * The injected runner is only a controlled-test seam; production uses Python.
 */
export async function alignNarration(request:AudioAlignmentRequest,runner:AlignmentRunner=runPython):Promise<NarrationAlignment>{
 request.signal.throwIfAborted();
 if(!Number.isFinite(request.durationSeconds)||request.durationSeconds<.1||request.durationSeconds>MAX_ALIGNMENT_SECONDS)throw Error('Divide la intervención en fragmentos de hasta 30 segundos; el audio existente se conserva.');
 const chunks=Chunks.parse(request.chunks),language=request.language||'es';
 if(!/^[a-z]{2,3}$/.test(language))throw Error('El idioma de alineación no es válido.');
 if(!request.python?.trim()||request.python.includes('\0')||!path.isAbsolute(request.modelDirectory)||!path.isAbsolute(request.audioPath)||request.modelDirectory.includes('\0')||request.audioPath.includes('\0'))throw Error('Las rutas del motor y del audio para alinear no son válidas.');
 const timeoutMs=request.timeoutMs??180000;
 if(!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>600000)throw Error('El límite de tiempo de alineación no es válido.');
 const stdin=JSON.stringify({schemaVersion:1,audioPath:request.audioPath,durationSeconds:request.durationSeconds,language,chunks});
 if(Buffer.byteLength(stdin,'utf8')>MAX_BYTES)throw Error('La solicitud de alineación es demasiado grande. Divide la intervención.');
 const output=await runner(request.python,[helper,'--model-dir',request.modelDirectory],{stdin,signal:request.signal,timeoutMs});
 request.signal.throwIfAborted();
 if(Buffer.byteLength(output,'utf8')>MAX_BYTES)throw Error('El alineador devolvió demasiados datos.');
 let value:unknown;try{value=JSON.parse(output);}catch{throw Error('El alineador no devolvió un resultado JSON completo; no se usarán tiempos aproximados.');}
 if(value&&typeof value==='object'&&'error'in value)throw Error(String(value.error).slice(0,700));
 return validateNarrationAlignment(value,{chunks,durationSeconds:request.durationSeconds,language});
}
