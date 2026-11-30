import {presenterDelivery} from '../../shared/src/presenter-profiles';
import {alignNarration} from './audio-alignment';
import {normalizedSpeech,type ResolvedVisualBeat} from './visual-bindings';
import {replaceFile} from './atomic-files';
import {serializedFileAccess} from './file-access';
import type {SourceRange} from './source-ranges';
import {spawn} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {access,readdir,readFile,writeFile,mkdir,rename,rm,copyFile,statfs,lstat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import type {Engine} from './engine';
import {ProjectError,type Projects} from './projects';
import type {Scripts,ScriptResult} from './script';
import type {StoryJob} from './story';
import {NarrationStyleSchema,type NarrationStyle} from '../../shared/src/narration';
import {VOICE_CATALOG} from '../../shared/src/voice-catalog';
import type {ScriptSection,NarratorTurn} from '../../shared/src/duo';
const root=fileURLToPath(new URL('../..',import.meta.url));
const voiceId=z.string().regex(/^[a-zA-Z0-9_-]+~\d+$/).max(160);
export const VoiceOptions=z.object({revision:z.string().uuid(),voice:voiceId,cast:z.object({gato:voiceId.optional(),burro:voiceId.optional()}).strict().optional(),speed:z.number().min(.75).max(1.3),delivery:NarrationStyleSchema.default('storyteller'),characterDirection:z.boolean().default(false),overrides:z.array(z.object({segmentId:z.string().min(1).max(300),voice:voiceId}).strict()).max(480)}).strict();
export type VoiceOptionsType=z.input<typeof VoiceOptions>;
export const VoicePreviewOptions=z.object({voice:voiceId,speed:z.number().min(.75).max(1.3),delivery:NarrationStyleSchema.default('storyteller'),text:z.string().trim().min(1).max(600)}).strict();
export type VoicePreviewResult={version:1;previewId:string;duration:number;voice:string;delivery:NarrationStyle;text:string};
export type LocalVoice={id:string;name:string;language:string;modelPath:string;speaker:number};
export type VoiceTurnMetadata={section?:ScriptSection;parentId?:string;speaker?:NarratorTurn['speaker'];kind?:NarratorTurn['kind'];intent?:NarratorTurn['intent'];action?:NarratorTurn['action']};
export type ScriptVoiceUnit=VoiceTurnMetadata&{id:string;text:string;start:number;end:number;sourceRanges?:SourceRange[];visualBindings?:ResolvedVisualBeat[]};
export type VoiceParagraph=VoiceTurnMetadata&{id:string;text:string};
export type TimedVisualBeat=ResolvedVisualBeat&{start:number;end:number;holdLastFrame?:true};
export type VoiceSegment=VoiceTurnMetadata&{id:string;text:string;voice:string;start:number;end:number;sourceStart:number;sourceEnd:number;sourceRanges?:SourceRange[];visualBeats?:TimedVisualBeat[];visualTiming?:'measured-turn'|'whisper-cross-attention-dtw';cacheKey:string;samples:number;effectiveSpeed?:number;effectiveDelivery?:NarrationStyle};
// Source timing belongs to the parent event. Narration timing is measured only
// after each spoken turn has been synthesized, including its actual pauses.
export function flattenScriptUnits(script:Pick<ScriptResult,'segments'>):ScriptVoiceUnit[]{return script.segments.flatMap(segment=>{
 const source={start:segment.start,end:segment.end,...(segment.section?{section:segment.section}:{}),...(segment.sourceRanges?{sourceRanges:segment.sourceRanges}:{})};
 return segment.turns?.length?segment.turns.map(turn=>{
  const visualBindings=segment.visualBindings?.[turn.id];
  if(turn.visualBeats&&!visualBindings)throw new ProjectError('El mapa de imágenes necesita validarse de nuevo. Copia la guía actual y vuelve a insertar el guion con sus referencias.');
  if(visualBindings&&normalizedSpeech(visualBindings.map(b=>b.text).join(' '))!==normalizedSpeech(turn.text))throw new ProjectError('El texto cambió después de vincular sus imágenes. Revisa el mapa visual del turno.');
  return {id:`${segment.id}:${turn.id}`,parentId:segment.id,speaker:turn.speaker,kind:turn.kind,intent:turn.intent,action:turn.action,text:turn.text,...source,...(visualBindings?{visualBindings}:{})};
 }):[{id:segment.id,text:segment.text,...source}];
});}
// Version 1 results saved before delivery presets remain valid persisted data.
// New runs always receive z.output options and save the normalized default.
export type VoiceResult={version:1;projectId:string;runId:string;scriptRevision:string;createdAt:string;options:VoiceOptionsType;duration:number;segments:VoiceSegment[];reused:number};
export type VoiceState={job:StoryJob;result:VoiceResult|null;stale:boolean;scriptReady:boolean;scriptRevision:string|null;paragraphs:VoiceParagraph[]};
export function command(exe:string,args:string[],signal:AbortSignal,stdin='',cwd?:string,timeout=600000):Promise<string>{return new Promise((resolve,reject)=>{signal.throwIfAborted();const child=spawn(exe,args,{windowsHide:true,cwd,stdio:['pipe','pipe','pipe']});let out='',err='',done=false;const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(error)reject(error);else resolve(out);};const abort=()=>{child.kill('SIGKILL');finish(Error('Cancelado'));};const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Error('El procesamiento de voz excedió el tiempo disponible.'));},timeout);signal.addEventListener('abort',abort,{once:true});child.stdout.on('data',d=>{out=(out+d.toString()).slice(-65536);});child.stderr.on('data',d=>{err=(err+d.toString()).slice(-2000);});child.on('error',e=>finish(e));child.on('close',code=>finish(code===0?undefined:Error(err||'No se pudo generar el audio.')));child.stdin.on('error',()=>{});child.stdin.end(stdin);if(signal.aborted)abort();});}
function abortable<T>(promise:Promise<T>,signal:AbortSignal):Promise<T>{return new Promise((resolve,reject)=>{const abort=()=>reject(signal.reason||Error('Cancelado'));signal.addEventListener('abort',abort,{once:true});promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',abort));if(signal.aborted)abort();});}
export interface VoiceProvider {list():Promise<LocalVoice[]>;ready():Promise<boolean>;signature(voice:LocalVoice):Promise<string>;synthesize(voice:LocalVoice,text:string,speed:number,output:string,signal:AbortSignal,delivery?:NarrationStyle):Promise<void>}
export class PiperProvider implements VoiceProvider {
 constructor(private engine:Engine){}
 private directory(){return process.env.PIPER_VOICES_DIR||path.join(this.engine.directory,'models','voices');}
 private python(){return process.env.PIPER_PYTHON_PATH||path.join(root,'.venv-voices',process.platform==='win32'?'Scripts/python.exe':'bin/python');}
 async ready(){try{await command(this.python(),['-c','import piper; import onnxruntime'],new AbortController().signal,'',undefined,30000);return true;}catch{return false;}}
 async list(){const voices:LocalVoice[]=[];let files:string[];try{files=await readdir(this.directory());}catch{return voices;}for(const file of files.sort()){if(!/^[a-zA-Z0-9_-]+\.onnx$/.test(file))continue;try{const modelPath=path.join(this.directory(),file),config=JSON.parse(await readFile(modelPath+'.json','utf8'));const count=Number(config.num_speakers||1);if(!Number.isInteger(count)||count<1||count>1000||!config.audio?.sample_rate)continue;const basename=file.slice(0,-5);for(let speaker=0;speaker<count;speaker++){const label=Object.entries(config.speaker_id_map||{}).find(([,id])=>id===speaker)?.[0];voices.push({id:`${basename}~${speaker}`,name:(VOICE_CATALOG.find(v=>v.id===basename)?.name||basename)+(count>1?` · ${label||'Voz '+(speaker+1)}`:''),language:config.language?.code||'No indicado',modelPath,speaker});}}catch{continue;}}return voices;}
 async signature(voice:LocalVoice){const hash=createHash('sha256');for await(const part of createReadStream(voice.modelPath))hash.update(part);hash.update(await readFile(voice.modelPath+'.json'));hash.update(await command(this.python(),['-c','import importlib.metadata; print(importlib.metadata.version("piper-tts"))'],new AbortController().signal,'',undefined,30000));return hash.digest('hex');}
 async synthesize(voice:LocalVoice,text:string,speed:number,output:string,signal:AbortSignal,delivery:NarrationStyle='storyteller'){await access(voice.modelPath);await access(voice.modelPath+'.json');await command(this.python(),[path.join(root,'server','python','synthesize_voice.py'),'--model',voice.modelPath,'--output',output,'--speaker',String(voice.speaker),'--speed',String(speed),'--delivery',delivery],signal,text);}
}
// Version 2 changes sentence timing even for the default delivery. Keep old cache
// files, but never confuse them with synthesis produced by the current helper.
export function audioKey(text:string,voice:string,signature:string,speed:number,delivery:NarrationStyle='storyteller'){return createHash('sha256').update(JSON.stringify({version:2,text,voice,signature,speed,delivery,timing:'sentence-rhythm-v1',normalization:'mono48k-loudnorm-18-pad250ms'})).digest('hex');}
export function audioTimeline(items:Omit<VoiceSegment,'start'|'end'>[]):VoiceSegment[]{let cursor=0;return items.map(item=>{const start=cursor/48000;cursor+=item.samples;return {...item,start,end:cursor/48000};});}
export function narrationSrt(result:VoiceResult){const fmt=(n:number)=>{const ms=Math.round(n*1000);return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;};return result.segments.flatMap(s=>s.visualBeats?.map(b=>({text:b.text,start:s.start+b.start,end:s.start+b.end}))??[s]).map((s,i)=>`${i+1}\n${fmt(s.start)} --> ${fmt(s.end)}\n${s.text.replace(/\s+/g,' ').trim()}\n`).join('\n');}
export class Voices {
 private active:{id:string;kind:'narration'|'preview';job:StoryJob;controller:AbortController}|null=null;
 private starting=false;
 private terminalFailures=new Map<string,StoryJob>();
 private previews=new Map<string,VoicePreviewResult>();
 constructor(private engine:Engine,private projects:Projects,private scripts:Scripts,private provider:VoiceProvider=new PiperProvider(engine),private aligner:typeof alignNarration=alignNarration){}
 shutdown(){this.active?.controller.abort();}
 async capabilities(){const [ready,voices]=await Promise.all([this.provider.ready(),this.provider.list()]);return {ready:ready&&!!voices.length,voices:voices.map(({modelPath,...v})=>v),message:!ready?'El motor local de voz todavía no está preparado. Se incorporará al instalador final.':!voices.length?'No hay voces descargadas. Se prepararán desde el instalador final.':'Piper ajusta ritmo y pausas por frase; no ofrece actuación emocional ni control de entonación. Escucha una muestra para evaluar pronunciación y naturalidad.'};}
 private async read<T>(id:string,name:string):Promise<T|null>{try{return JSON.parse(await serializedFileAccess(path.join(this.projects.folder(id),name),()=>readFile(path.join(this.projects.folder(id),name),'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw new ProjectError('No se pudo leer la narración guardada.',500);}}
 private async write(id:string,name:string,data:unknown){const dest=path.join(this.projects.folder(id),name),temp=dest+'.'+randomUUID()+'.tmp';return serializedFileAccess(dest,async()=>{try{await writeFile(temp,JSON.stringify(data,null,2));await replaceFile(temp,dest);}finally{await rm(temp,{force:true});}});}
 async state(id:string):Promise<VoiceState>{await this.projects.get(id);const activeAtRead=this.active?.id===id?this.active:null;const [script,result,saved]=await Promise.all([this.scripts.state(id),this.read<VoiceResult>(id,'voice.json'),this.read<StoryJob>(id,'voice-job.json')]);if(activeAtRead&&this.active!==activeAtRead)return this.state(id);let job=this.active?.id===id?{...this.active.job}:this.terminalFailures.get(id)||saved||{status:'idle',progress:0,message:'Revisa el guion antes de generar su narración.'};if(job.status==='running'&&this.active?.id!==id)job={...job,status:'interrupted',message:'La narración se interrumpió. Puedes reiniciarla; se reutilizarán los párrafos ya terminados.'};const scriptReady=!!script.result?.reviewedAt&&!script.stale&&script.job.status!=='running';return {job,result,stale:!!result&&(!scriptReady||result.scriptRevision!==script.result?.revision),scriptReady,scriptRevision:script.result?.revision||null,paragraphs:script.result?flattenScriptUnits(script.result).map(({start:_start,end:_end,sourceRanges:_ranges,...paragraph})=>paragraph):[]};}
 async start(id:string,input:VoiceOptionsType){if(this.active||this.starting)throw new ProjectError('Ya hay una narración o muestra de voz en proceso.',409);const options=VoiceOptions.parse(input);this.starting=true;try{const state=await this.state(id);if(!state.scriptReady||state.scriptRevision!==options.revision)throw new ProjectError('Primero revisa y guarda la versión actual del guion.',409);const ids=new Set(options.overrides.map(o=>o.segmentId));if(ids.size!==options.overrides.length||options.overrides.some(o=>!state.paragraphs.some(s=>s.id===o.segmentId||s.parentId===o.segmentId)))throw new ProjectError('Hay asignaciones de voz repetidas o ajenas al guion.');const script=(await this.scripts.state(id)).result!;if(script.revision!==options.revision)throw new ProjectError('El guion cambió. Actualiza la vista.',409);const active={id,kind:'narration' as const,job:{status:'running',progress:0,message:'Preparando voces locales…'} as StoryJob,controller:new AbortController()};this.active=active;try{await this.write(id,'voice-job.json',active.job);this.terminalFailures.delete(id);}catch(e){this.active=null;throw e;}void this.run(active,script,options);return {job:{...active.job}};}finally{this.starting=false;}}
 async cancel(id:string){await this.projects.get(id);if(this.active?.id!==id||this.active.kind!=='narration')throw new ProjectError('No hay una narración activa.',409);this.active.controller.abort();return {message:'Cancelación solicitada.'};}
 async preview(id:string,input:z.input<typeof VoicePreviewOptions>):Promise<VoicePreviewResult>{
  if(this.active||this.starting)throw new ProjectError('Ya hay una narración o muestra de voz en proceso.',409);
  const options=VoicePreviewOptions.parse(input);this.starting=true;
  let active:NonNullable<Voices['active']>|undefined,temp:string|undefined,file:string|undefined,committed=false,timer:ReturnType<typeof setTimeout>|undefined;
  try{
   await this.projects.get(id);
   active={id,kind:'preview',job:{status:'running',progress:0,message:'Preparando una muestra de voz…'},controller:new AbortController()};this.active=active;this.starting=false;
   const signal=active.controller.signal;
   timer=setTimeout(()=>active!.controller.abort(Error('La muestra excedió el límite de 90 segundos de procesamiento.')),90000);
   if(!await abortable(this.provider.ready(),signal))throw Error('El motor local de voz no está preparado.');
   const voice=(await abortable(this.provider.list(),signal)).find(v=>v.id===options.voice);
   if(!voice)throw new ProjectError('La voz seleccionada no está instalada. Actualiza la lista.');
   const previewId=randomUUID(),folder=this.projects.folder(id);temp=path.join(folder,'.voice-preview-'+previewId);file=path.join(folder,`voice-preview-${previewId}.wav`);
   await mkdir(temp);signal.throwIfAborted();
   const raw=path.join(temp,'raw.wav'),normalized=path.join(temp,'preview.wav'),settings=await this.engine.settings();
   active.job={status:'running',progress:20,message:'Generando muestra con el ritmo y las pausas elegidos…'};
   await abortable(this.provider.synthesize(voice,options.text,options.speed,raw,signal,options.delivery),signal);signal.throwIfAborted();
   // Stop normalization just beyond the limit so an oversized result is rejected,
   // rather than silently returning a truncated sample or decoding minutes of audio.
   await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-i',raw,'-t','60.1','-af','loudnorm=I=-18:TP=-2:LRA=7,apad=pad_dur=0.25','-ar','48000','-ac','1','-c:a','pcm_s16le',normalized],signal);
   const samples=await this.samples(normalized,settings.ffprobePath,signal);
   if(samples>60*48000)throw new ProjectError('La muestra supera 60 segundos. Acorta el texto o aumenta la velocidad.');
   signal.throwIfAborted();await rename(normalized,file);
   const result:VoicePreviewResult={version:1,previewId,duration:samples/48000,voice:options.voice,delivery:options.delivery,text:options.text};
   signal.throwIfAborted();this.previews.set(id,result);committed=true;
   // UUID-only names belong to this feature; narration, source media, caches,
   // and unrecognized/manual files in the project are never part of this sweep.
   await this.cleanupPreviews(id,previewId).catch(()=>{});
   return result;
  }catch(error){if(active?.controller.signal.aborted)throw new ProjectError(active.controller.signal.reason instanceof Error&&active.controller.signal.reason.name!=='AbortError'?active.controller.signal.reason.message:'Muestra cancelada. Se conserva la narración anterior.',409);throw error;}
  finally{if(timer)clearTimeout(timer);try{if(temp)await rm(temp,{recursive:true,force:true});if(file&&!committed)await rm(file,{force:true});}finally{if(this.active===active)this.active=null;this.starting=false;}}
 }
 private async cleanupPreviews(id:string,keep:string){const folder=this.projects.folder(id);for(const name of await readdir(folder)){const match=/^(voice-preview-|\.voice-preview-)([0-9a-f-]{36})(\.wav)?$/.exec(name);if(!match||!z.string().uuid().safeParse(match[2]).success||match[2]===keep||(match[1]==='voice-preview-'?!match[3]:!!match[3]))continue;const file=path.join(folder,name),info=await lstat(file);if(info.isSymbolicLink())continue;if(match[1]==='voice-preview-'&&info.isFile())await rm(file,{force:true});else if(match[1]==='.voice-preview-'&&info.isDirectory())await rm(file,{recursive:true,force:true});}}
 async cancelPreview(id:string){await this.projects.get(id);if(this.active?.id!==id||this.active.kind!=='preview')throw new ProjectError('No hay una muestra de voz activa.',409);this.active.controller.abort();return {message:'Cancelación de muestra solicitada.'};}
 async previewMedia(id:string,previewId:string){await this.projects.get(id);if(!z.string().uuid().safeParse(previewId).success||this.previews.get(id)?.previewId!==previewId)throw new ProjectError('Esta muestra no está disponible. Genera otra muestra.',404);const file=path.join(this.projects.folder(id),`voice-preview-${previewId}.wav`);try{const info=await lstat(file);if(info.isSymbolicLink()||!info.isFile())throw Error();}catch{throw new ProjectError('No se encuentra la muestra de voz.',404);}return file;}
 private async samples(file:string,ffprobe:string,signal:AbortSignal){const raw=await command(ffprobe,['-v','error','-select_streams','a:0','-show_entries','stream=codec_name,sample_rate,channels,duration_ts,time_base','-of','json',file],signal);const s=JSON.parse(raw).streams?.[0];if(s?.codec_name!=='pcm_s16le'||s.sample_rate!=='48000'||s.channels!==1||s.time_base!=='1/48000'||!Number.isSafeInteger(s.duration_ts)||s.duration_ts<=0)throw Error('El audio generado no tiene un formato o una duración válidos.');return s.duration_ts as number;}
 private async run(active:NonNullable<Voices['active']>,script:ScriptResult,options:z.output<typeof VoiceOptions>){
  const signal=active.controller.signal,runId=randomUUID(),folder=this.projects.folder(active.id),temp=path.join(folder,'.voice-'+runId),cache=path.join(folder,'voice-cache');let terminal:StoryJob;let committed=false;
  try{
   const units=flattenScriptUnits(script);
   if(!units.length||new Set(units.map(unit=>unit.id)).size!==units.length)throw Error('El guion no contiene fragmentos de voz únicos. Revisa sus turnos.');
   if(!await abortable(this.provider.ready(),signal))throw Error('El motor local de voz no está preparado.');
   const voices=await abortable(this.provider.list(),signal),lookup=new Map(voices.map(v=>[v.id,v])),speakers=new Set(units.flatMap(unit=>unit.speaker?[unit.speaker]:[]));
   for(const speaker of speakers){
    const name=speaker==='gato'?'Max':'Rex',selected=options.cast?.[speaker];
    if(!selected)throw Error(`Prepara una voz para ${name} antes de generar la narración. Se conserva el audio anterior.`);
    if(!lookup.has(selected))throw Error(`La voz asignada a ${name} no está instalada. Prepara esa voz o elige otra. Se conserva el audio anterior.`);
   }
   if(speakers.size===2&&options.cast?.gato===options.cast?.burro)throw Error('Asigna voces distintas a Max y Rex para generar el dúo. Se conserva el audio anterior.');
   const overrides=new Map(options.overrides.map(override=>[override.segmentId,override.voice]));
   const assigned=units.map(unit=>({unit,voice:overrides.get(unit.id)||(unit.parentId?overrides.get(unit.parentId):undefined)||(unit.speaker?options.cast![unit.speaker]!:options.voice)}));
   const used=new Set(assigned.map(item=>item.voice));
   for(const id of used)if(!lookup.has(id))throw Error('Una voz seleccionada no está instalada. Actualiza la lista.');
   signal.throwIfAborted();await mkdir(temp);await mkdir(cache,{recursive:true});
   const disk=await statfs(folder);if(disk.bavail*disk.bsize<512*1024**2)throw Error('Libera al menos 512 MB para preparar el audio.');
   const settings=await this.engine.settings(),signatures=new Map<string,string>();
   for(const id of used)signatures.set(id,await abortable(this.provider.signature(lookup.get(id)!),signal));
   const items:Parameters<typeof audioTimeline>[0]=[],sketchSamples=new Map<string,number>();let reused=0,totalSamples=0;
   for(const [i,{unit:s,voice}] of assigned.entries()){
    signal.throwIfAborted();active.job={status:'running',progress:Math.floor(i/units.length*90),message:`Generando voz del fragmento ${i+1} de ${units.length}…`};await this.write(active.id,'voice-job.json',active.job);
    const directed=presenterDelivery(s.speaker,s.intent,options.speed,options.delivery,options.characterDirection);
    const key=audioKey(s.text,voice,signatures.get(voice)!,directed.speed,directed.delivery),cached=path.join(cache,key+'.wav');let samples=0;
    try{samples=await this.samples(cached,settings.ffprobePath,signal);reused++;}
    catch{
     signal.throwIfAborted();const raw=path.join(temp,'raw.wav'),normalized=path.join(temp,'normalized.wav');
     await abortable(this.provider.synthesize(lookup.get(voice)!,s.text,directed.speed,raw,signal,directed.delivery),signal);signal.throwIfAborted();
     await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-i',raw,'-t','900.1','-af','loudnorm=I=-18:TP=-2:LRA=7,apad=pad_dur=0.25','-ar','48000','-ac','1','-c:a','pcm_s16le',normalized],signal);
     samples=await this.samples(normalized,settings.ffprobePath,signal);await rename(normalized,cached);await rm(raw,{force:true});
    }
    if(s.kind==='sketch'){
     const parent=s.parentId||s.id,measured=(sketchSamples.get(parent)||0)+samples;
     if(measured>30*48000)throw Error('La intervención cómica supera 30 segundos de audio real. Acorta sus turnos y vuelve a generar. Se conserva la narración anterior.');
     sketchSamples.set(parent,measured);
    }
    totalSamples+=samples;if(totalSamples>900*48000)throw Error('La narración supera 15 minutos. Acorta el guion o aumenta ligeramente la velocidad.');
    await copyFile(cached,path.join(temp,`part-${i}.wav`));
    let visualBeats:TimedVisualBeat[]|undefined,visualTiming:VoiceSegment['visualTiming'];
    if(s.visualBindings?.length){
     if(s.visualBindings.length===1){visualBeats=[{...s.visualBindings[0],start:0,end:samples/48000}];visualTiming='measured-turn';}
     else{
      active.job={status:'running',progress:Math.floor(i/units.length*90),message:`Alineando las frases del fragmento ${i+1} con su audio real…`};await this.write(active.id,'voice-job.json',active.job);
      const localPython=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
      let python=process.env.PYTHON_PATH;if(!python){try{await access(localPython);python=localPython;}catch{python=process.platform==='win32'?'python':'python3';}}
      const aligned=await this.aligner({python,modelDirectory:process.env.WHISPER_MODEL_DIR||path.join(this.engine.directory,'models','small'),audioPath:cached,chunks:s.visualBindings.map((b,j)=>({id:String(j),text:b.text})),durationSeconds:samples/48000,signal,language:'es'});
      // Keep the image through silence up to the next measured phrase onset.
      // Speech is never split, stretched or timed by text length here.
      visualBeats=s.visualBindings.map((b,j)=>({...b,start:j===0?0:aligned.chunks[j].start,end:j===s.visualBindings!.length-1?samples/48000:aligned.chunks[j+1].start}));visualTiming='whisper-cross-attention-dtw';
     }
    }
    const {start:sourceStart,end:sourceEnd,visualBindings:_bindings,...unit}=s;items.push({...unit,voice,sourceStart,sourceEnd,cacheKey:key,samples,...(visualBeats?{visualBeats,visualTiming}:{}),...(options.characterDirection?{effectiveSpeed:directed.speed,effectiveDelivery:directed.delivery}:{})});
   }
   signal.throwIfAborted();active.job={status:'running',progress:94,message:'Uniendo fragmentos y comprobando duración real…'};
   const segments=audioTimeline(items);await writeFile(path.join(temp,'concat.txt'),items.map((_s,i)=>`file 'part-${i}.wav'`).join('\n'));
   await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','concat.txt','-c:a','copy','narracion.wav'],signal,'',temp);
   const measured=await this.samples(path.join(temp,'narracion.wav'),settings.ffprobePath,signal);if(measured!==totalSamples)throw Error('La duración del audio unido no coincide con sus fragmentos.');
   const current=await this.state(active.id);if(!current.scriptReady||current.scriptRevision!==options.revision)throw Error('El guion cambió durante la narración. Revisa el guion y vuelve a generar.');signal.throwIfAborted();
   const result:VoiceResult={version:1,projectId:active.id,runId,scriptRevision:options.revision,createdAt:new Date().toISOString(),options,duration:measured/48000,segments,reused};
   await rename(path.join(temp,'narracion.wav'),path.join(folder,`voice-${runId}.wav`));const previous=await this.read<VoiceResult>(active.id,'voice.json');await this.write(active.id,'voice.json',result);committed=true;
   if(previous?.runId&&z.string().uuid().safeParse(previous.runId).success)await rm(path.join(folder,`voice-${previous.runId}.wav`),{force:true}).catch(()=>{});
   terminal={status:'completed',progress:100,message:`Narración guardada. ${reused} de ${items.length} fragmentos reutilizados.`};
  }catch(e){terminal={...active.job,status:signal.aborted?'cancelled':'failed',message:signal.aborted?'Cancelado. Se conserva la narración anterior.':(e as Error).message.slice(0,500)};}
  try{await rm(temp,{recursive:true,force:true});if(!committed)await rm(path.join(folder,`voice-${runId}.wav`),{force:true});}catch(e){terminal={...terminal,status:'failed',message:'No se pudieron limpiar los archivos temporales de narración. '+(e as Error).message.slice(0,350)};}
  try{await this.write(active.id,'voice-job.json',terminal);}catch(e){terminal={...terminal,status:'failed',message:'No se pudo guardar el estado final de narración. Los archivos terminados se conservan. '+(e as Error).message.slice(0,300)};this.terminalFailures.set(active.id,terminal);}finally{active.job=terminal;this.active=null;}
 }

 async media(id:string,runId:string){if(!z.string().uuid().safeParse(runId).success)throw new ProjectError('Audio inválido.',404);const state=await this.state(id);if(state.result?.runId!==runId)throw new ProjectError('Esta narración ya no es la versión actual. Actualiza la vista.',404);const file=path.join(this.projects.folder(id),`voice-${runId}.wav`);try{await access(file);}catch{throw new ProjectError('No se encuentra el archivo de narración.',404);}return file;}
 async subtitles(id:string){const state=await this.state(id);if(!state.result||state.stale)throw new ProjectError('Genera una narración actualizada antes de descargar sus tiempos.',409);return narrationSrt(state.result);}
}
