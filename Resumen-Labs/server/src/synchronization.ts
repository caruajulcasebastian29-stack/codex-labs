import {SearchCheckpoint} from './search-checkpoint';
import {OllamaHttpError} from './ollama-http';
import {extractSceneFrame} from './frame-extraction';
import {createHash,randomUUID} from 'node:crypto';
import {access,mkdir,readFile,rm,writeFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {SynchronizationOptions,type SynchronizationResult,type SynchronizationState,type StudiedWindow,type SynchronizedPhrase,type StudyProgress,type VisualCheck,type SearchProgress} from '../../shared/src/synchronization';
import type {AnalysisResult} from '../../shared/src/types';
import type {Analysis} from './analysis';
import type {Engine} from './engine';
import {ProjectError,type Projects} from './projects';
import {replaceFile} from './atomic-files';
import {sourceSignature} from './render-cache';
import {serializedFileAccess} from './file-access';
import {fingerprint,InvalidModelAnswerError,type StoryJob} from './story';
import {command,type VoiceResult,type Voices,type TimedVisualBeat} from './voices';
import {alignNarration} from './audio-alignment';
import {OllamaSemanticModel,type SemanticModel,type SceneSampleInput} from './semantic-model';
import {rankSceneWindows,spokenPhrases,studyWindows,type SceneWindow,STUDY_WINDOW_SECONDS,frameTimes} from './scene-search';
import {normalizedSpeech} from './visual-bindings';
import {literalVisualQuery} from './trailer';
import {StudyJournal,STUDY_BATCH_SIZE} from './study-journal';
import {EVIDENCE_POLICY} from './visual-entailment';
const root=fileURLToPath(new URL('../..',import.meta.url));
/** Bounds for the phrase search. A whole movie has hundreds of scenes; checking
 * every one for every phrase meant thousands of uninterrupted image readings
 * and a local engine that eventually crashed (HTTP 500) or never advanced. */
export const SEARCH_LIMITS={
 /** Only the best-ranked scenes (dialogue range first) are checked per phrase. */
 candidates:12,
 /** Long scripts are searched in two parts with a pause and a model release. */
 splitMinPhrases:40,
 /** Unload the vision model after this many image checks, like the study. */
 releaseEvery:24,
 /** Wait before retrying a check after an engine failure. */
 retryDelayMs:8000,
 /** Consecutive candidates lost to engine failures before stopping safely. */
 maxEngineFailures:4,
};
const RECOVERABLE_ENGINE_CODES=new Set(['OLLAMA_TIMEOUT','OLLAMA_TRUNCATED_RESPONSE','OLLAMA_INVALID_JSON','OLLAMA_CONNECTION_FAILED','ECONNRESET','ECONNREFUSED','EPIPE','ECONNABORTED']);
/** Crashes, resets and timeouts of the local engine are worth one fresh retry. */
export function recoverableEngineFailure(error:unknown){return error instanceof OllamaHttpError&&(/^OLLAMA_HTTP_5\d\d$/u.test(error.code)||RECOVERABLE_ENGINE_CODES.has(error.code));}
type SearchParts={version:1;key:string;completed:number[]};
type Index={version:1;recipe:2;analysisHash:string;sourceSignature:string;model:string;complete:boolean;detectedStart?:number;windows:StudiedWindow[];progress?:StudyProgress;refinements?:string[];pending?:{id:string;start:number;end:number;reason:string}[];journalId?:string};
type PartialIndex=Omit<Index,'recipe'|'windows'>&{recipe:2|3;windows?:StudiedWindow[];journalId?:string};
/** «paused» marks the saved end of the first part of a long search. */
type SearchJob=Omit<StoryJob,'status'>&{status:StoryJob['status']|'paused';searchProgress?:SearchProgress};
type Active={id:string;controller:AbortController;job:SearchJob;snapshot?:SynchronizationState};
export class Synchronization {
 private active:Active|null=null;
 private starting=false;
 private changing=false;
 private correction:{id:string;controller:AbortController}|null=null;
 private terminalFailures=new Map<string,SearchJob>();
 private capabilityRequest:Promise<{at:number;models:string[];recommendedModel:string|null}>|null=null;
 private indexCache=new Map<string,{stamp:string;value:unknown}>();
 private capabilitiesCache:{at:number;models:string[];recommendedModel:string|null}|null=null;
 constructor(private engine:Engine,private projects:Projects,private analysis:Analysis,private voices:Voices,private model:SemanticModel=new OllamaSemanticModel(undefined,async()=>(await engine.settings()).ffmpegPath),private aligner:typeof alignNarration=alignNarration){}
 isRunning(){return !!this.active||this.starting||this.changing;}
 shutdown(){this.active?.controller.abort();this.correction?.controller.abort();}
 private file(id:string,name:string){return path.join(this.projects.folder(id),name);}
 private async read<T>(id:string,name:string):Promise<T|null>{const file=this.file(id,name);try{return await serializedFileAccess(file,async()=>{
  if(name==='semantic-study.json'){
   const info=await stat(file),stamp=info.mtimeMs+':'+info.size,cached=this.indexCache.get(file);if(cached?.stamp===stamp)return cached.value as T;
   const value=JSON.parse(await readFile(file,'utf8'));if(!this.indexCache.has(file))this.indexCache.clear();this.indexCache.set(file,{stamp,value});return value as T;
  }
  return JSON.parse(await readFile(file,'utf8')) as T;
 });}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async write(id:string,name:string,data:unknown){const file=this.file(id,name);this.indexCache.delete(file);return serializedFileAccess(file,async()=>{const temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(data,null,2));await replaceFile(temp,file);this.indexCache.delete(file);}finally{await rm(temp,{force:true});}});}
 private async capabilities(force=false):Promise<{at:number;models:string[];recommendedModel:string|null}>{
  if((!force&&this.capabilitiesCache&&Date.now()-this.capabilitiesCache.at<30000)||(this.active&&this.capabilitiesCache))return this.capabilitiesCache!;
  if(this.capabilityRequest)return this.capabilityRequest;
  const request=(async()=>{
   let models:string[]=[];try{models=await this.model.models();}catch{}
   let preferred='';try{preferred=JSON.parse(await readFile(path.join(root,'desktop/runtime-catalog.json'),'utf8')).models.vision;}catch{}
   const recommendedModel=models.find(m=>m===preferred)??models.find(m=>m.split(':')[0]===preferred.split(':')[0])??models[0]??null;
   return this.capabilitiesCache={at:Date.now(),models,recommendedModel};
  })();
  this.capabilityRequest=request;try{return await request;}finally{if(this.capabilityRequest===request)this.capabilityRequest=null;}
 }
 async jobState(id:string):Promise<SearchJob>{
  if(this.active?.id===id)return {...this.active.job};
  await this.projects.get(id);
  if(this.correction?.id===id)return {status:'running',progress:70,message:'Comprobando las imágenes elegidas para esta frase…'};
  if(this.active?.id===id)return {...this.active.job};
  const job=this.terminalFailures.get(id)??await this.read<SearchJob>(id,'synchronization-job.json')??{status:'idle',progress:0,message:'Estudia las imágenes para sincronizarlas con el guion.'};
  return job.status==='running'?{...job,status:'interrupted',message:'El estudio se interrumpió. Puedes retomarlo; se conservan las imágenes ya guardadas y la voz.'}:job;
 }
 async state(id:string):Promise<SynchronizationState>{
  // Active progress must remain readable while inference saturates the disk
  // or CPU. Runtime current() checks still validate source/voice before writes.
  if(this.active?.id===id&&this.active.snapshot)return {...this.active.snapshot,job:{...this.active.job},searchProgress:this.active.job.searchProgress};
  const project=await this.projects.get(id),activeAtRead=this.active?.id===id?this.active:null;
  const [source,voice,result,saved,index,partial,cap]=await Promise.all([this.analysis.state(id),this.voices.state(id),this.read<SynchronizationResult>(id,'synchronization.json'),this.read<SearchJob>(id,'synchronization-job.json'),this.read<Index>(id,'semantic-study.json'),this.read<PartialIndex>(id,'semantic-study-progress.json'),this.capabilities()]);
  if(activeAtRead&&activeAtRead!==this.active)return this.state(id);
  const voiceReady=!!voice.result&&!voice.stale&&voice.job.status!=='running',hash=source.result?fingerprint(source.result):null;
  const signature=await sourceSignature(await this.projects.media(id));
  const stale=!!result&&(result.evidencePolicy!==EVIDENCE_POLICY||result.sourceSignature!==signature||!voiceReady||voice.result?.runId!==result.voiceRunId||result.analysisHash!==hash||source.job.status==='running');
  let job=activeAtRead?{...activeAtRead.job}:this.terminalFailures.get(id)??saved??{status:'idle',progress:0,message:'Estudia las imágenes y encuentra el momento que corresponde a cada frase del guion.'};
  if(job.status==='running'&&!activeAtRead)job={...job,status:'interrupted',message:'El estudio se interrumpió. Puedes retomarlo; se conservan las imágenes ya estudiadas y la voz.'};
  if(this.correction?.id===id)job={status:'running',progress:70,message:'Comprobando las imágenes elegidas para esta frase…'};
  const visibleWindows=index?.complete&&index.analysisHash===hash&&index.sourceSignature===signature&&(!result||index.model===result.model)?index.windows.filter(w=>!result||w.end>result.storyStart&&w.start<result.storyEnd).map(w=>{const start=result?Math.max(w.start,result.storyStart):w.start,end=result?Math.min(w.end,result.storyEnd):w.end;return {...w,start,end,sampleTimes:frameTimes(start,end)};}):[];
  const studyProgress=(partial?.recipe===2||partial?.recipe===3)&&partial.analysisHash===hash&&partial.sourceSignature===signature?partial.progress??null:null;
  const searchProgress=saved?.searchProgress&&saved.searchProgress.voiceRunId===voice.result?.runId&&saved.searchProgress.analysisHash===hash&&saved.searchProgress.sourceHash===createHash('sha256').update(signature).digest('hex')?saved.searchProgress:undefined;
  return {job,result,stale,voiceReady,searchProgress,voiceRunId:voice.result?.runId??null,duration:project.duration,windows:visibleWindows,models:cap.models,recommendedModel:cap.recommendedModel,studyProgress};
 }
 async start(id:string,input:unknown){
  if(this.isRunning())throw new ProjectError('Ya se está estudiando una película. Espera o cancela esa tarea.',409);
  const options=SynchronizationOptions.parse(input);this.starting=true;
  try{
   const [state,source,cap]=await Promise.all([this.state(id),this.analysis.state(id),this.capabilities(true)]);
   if(!state.voiceReady||state.voiceRunId!==options.voiceRunId)throw new ProjectError('Primero genera la narración actual del guion. Se conservará sin volver a sintetizarla.',409);
   if(!source.result?.shots.length||source.job.status==='running')throw new ProjectError('Termina primero el análisis de planos de la película completa.',409);
   const model=options.model??cap.recommendedModel;
   if(!model||!cap.models.includes(model))throw new ProjectError('Prepara el modelo visual local desde «Preparar equipo». La sincronización por contenido necesita estudiar las imágenes; no se usará un reparto por duración.',409);
   if((options.storyStart??0)>=(options.storyEnd??state.duration)||(options.storyEnd??state.duration)>state.duration)throw new ProjectError('El inicio y el final de la historia deben estar dentro de la película.');
   const voice=(await this.voices.state(id)).result!;
   const active:Active={id,controller:new AbortController(),job:{status:'running',progress:0,message:'Preparando el estudio de la película completa…'},snapshot:{...state,searchProgress:undefined,studyProgress:state.studyProgress?{...state.studyProgress,current:undefined}:state.studyProgress,models:cap.models,recommendedModel:cap.recommendedModel}};
   this.active=active;this.terminalFailures.delete(id);await this.write(id,'synchronization-job.json',active.job);void this.run(active,source.result,voice,{...options,model}).catch(()=>{
    this.terminalFailures.set(id,{status:'failed',progress:active.job.progress,message:'El estudio se interrumpió de forma inesperada. Se conserva el avance guardado; vuelve a retomarlo.'});
    if(this.active===active)this.active=null;
   });return {job:active.job};
  }catch(e){this.active=null;throw e;}finally{this.starting=false;}
 }
 async cancel(id:string){if(this.correction?.id===id){this.correction.controller.abort();return {message:'Corrección cancelada. Se conserva la selección anterior.'};}if(this.active?.id!==id)throw new ProjectError('No hay una sincronización en curso.',409);this.active.controller.abort();return {message:'Cancelando el estudio. La voz y el último video se conservan.'};}
 private async updateSearch(active:Active,searchProgress:SearchProgress){active.controller.signal.throwIfAborted();active.job={...active.job,searchProgress};await this.write(active.id,'synchronization-job.json',active.job);}
 private async update(active:Active,progress:number,message:string){active.controller.signal.throwIfAborted();active.job={...(progress>=60&&active.job.searchProgress?{searchProgress:active.job.searchProgress}:{}),status:'running',progress:Math.max(0,Math.min(99,Math.round(progress))),message};await this.write(active.id,'synchronization-job.json',active.job);}
 private async current(id:string,hash:string,voiceRunId:string,signature?:string){const [a,v]=await Promise.all([this.analysis.state(id),this.voices.state(id)]);if((signature&&await sourceSignature(await this.projects.media(id))!==signature)||a.job.status==='running'||!a.result||fingerprint(a.result)!==hash||v.stale||v.job.status==='running'||v.result?.runId!==voiceRunId)throw new ProjectError('Cambió la película, el guion o la narración durante el estudio. Se conserva el resultado anterior; sincroniza la versión actual.',409);}
 private async samples(id:string,window:SceneWindow,signal:AbortSignal):Promise<SceneSampleInput>{
  const source=await this.projects.media(id),settings=await this.engine.settings();
  const folder=this.file(id,'semantic-frames');await mkdir(folder,{recursive:true});
  const images:string[]=[];
  for(const time of window.sampleTimes){
   const key=createHash('sha256').update(JSON.stringify({version:2,source:await sourceSignature(source),id:window.id,time})).digest('hex'),file=path.join(folder,key+'.jpg');
   try{await access(file);}catch{
    const temp=file+'.'+randomUUID()+'.jpg';try{await extractSceneFrame(settings.ffmpegPath,source,window,time,temp,signal);signal.throwIfAborted();await replaceFile(temp,file);}finally{await rm(temp,{force:true});}
   }
   const image=await readFile(file);if(image.length<32||image.length>2*1024*1024)throw Error('No se pudo leer una muestra visual completa.');images.push(image.toString('base64'));
  }
  return {id:window.id,start:window.start,end:window.end,sampleTimes:window.sampleTimes,images};
 }
 private async study(active:Active,analysis:AnalysisResult,model:string,voiceRunId:string,force=false):Promise<StudiedWindow[]>{
  const signature=await sourceSignature(await this.projects.media(active.id)),hash=fingerprint(analysis),duration=(await this.projects.get(active.id)).duration,base=studyWindows(analysis.shots,duration),cached=await this.read<Index>(active.id,'semantic-study.json');
  if(!force&&cached?.version===1&&cached.recipe===2&&cached.complete&&cached.sourceSignature===signature&&cached.analysisHash===hash&&cached.model===model){
   await this.write(active.id,'semantic-study-progress.json',{version:1,recipe:3,analysisHash:hash,sourceSignature:signature,model,complete:true,journalId:cached.journalId,refinements:cached.refinements,progress:{total:base.length,completed:base.length,pending:0,pass:1,maxPasses:2},pending:[]});return cached.windows;
  }
  const previous=await this.read<PartialIndex>(active.id,'semantic-study-progress.json');
  const reusable=!force&&previous?.sourceSignature===signature&&previous.analysisHash===hash&&previous.model===model&&(previous.recipe===2||previous.recipe===3);
  const details=(w:SceneWindow):SceneWindow[]=>{const rows:SceneWindow[]=[];for(let start=w.start,n=0;start<w.end-.04;start+=2,n++){const end=Math.min(start+2,w.end);rows.push({id:w.id+':detail-'+n,shotId:w.shotId,start,end,sampleTimes:frameTimes(start,end)});}return rows;};
  const allowed=new Map(base.flatMap(w=>[w,...details(w)]).map(w=>[w.id,w]));
  const journal=new StudyJournal(this.projects.folder(active.id),{analysisHash:hash,sourceSignature:signature,model},reusable&&previous.recipe===3?previous.journalId:undefined);
  const retained=reusable?(previous.recipe===3?await journal.load(allowed):previous.windows??[]):[];
  const entries=new Map(retained.filter(w=>{const expected=allowed.get(w.id);return expected&&expected.start===w.start&&expected.end===w.end&&expected.shotId===w.shotId;}).map(w=>[w.id,w]));
  if(reusable&&previous.recipe===2)for(const entry of entries.values())await journal.save(entry);
  const failures=new Map<string,{id:string;start:number;end:number;reason:string}>();
  const refinements=new Set(reusable?previous.refinements??[]:[]);
  // Older partial indexes saved unclear parents and their valid children
  // without a refinement marker. Retain those detailed observations on resume.
  for(const w of base)if(entries.get(w.id)?.kind==='unclear'&&w.end-w.start>2.1)refinements.add(w.id);
  const complete=(w:SceneWindow)=>{if(refinements.has(w.id))return details(w).every(child=>entries.has(child.id));const found=entries.get(w.id);return !!found&&(found.kind!=='unclear'||w.end-w.start<=2.1||details(w).every(child=>entries.has(child.id)));};
  const activity={attempted:0,saved:0,rejected:0} as NonNullable<StudyProgress['activity']>;
  let consecutiveStalls=0;
  let pass=1,lastPass=1,current:StudyProgress['current'],lastSavedAt=reusable?previous.progress?.lastSavedAt:undefined;
  let batchNumber=reusable&&previous.progress?.batch?previous.progress.batch.number+1:1,batchReadings=0,batchPhase:'reading'|'saved'|'releasing'='reading';
  const progress=():StudyProgress=>{const completed=base.filter(complete).length;return {total:base.length,completed,pending:base.length-completed,pass,maxPasses:2,activity:{...activity},...(lastSavedAt?{lastSavedAt}:{}),batch:{size:STUDY_BATCH_SIZE,number:batchNumber,completed:batchReadings,saved:entries.size,phase:batchPhase},...(current?{current}:{})};};
  const snapshot=():PartialIndex=>({version:1,recipe:3,analysisHash:hash,sourceSignature:signature,model,complete:false,journalId:journal.id,progress:progress(),refinements:[...refinements],pending:[...failures.values()]});
  const store=()=>{const saved=snapshot();if(active.snapshot)active.snapshot={...active.snapshot,studyProgress:saved.progress??null};return this.write(active.id,'semantic-study-progress.json',saved);};
  const finishBatch=async()=>{
   if(!batchReadings)return;
   batchPhase='saved';current=undefined;await store();
   await this.update(active,5+44*progress().completed/Math.max(1,base.length),`Grupo ${batchNumber}: ${batchReadings} lecturas terminadas y ${entries.size} observaciones guardadas. Liberando memoria antes de continuar…`);
   batchPhase='releasing';await store();await this.model.releaseBatch?.(model,active.controller.signal);
   batchPhase='saved';await store();
   await new Promise<void>(resolve=>setImmediate(resolve));
  };
  // Commit each window immediately. A later invalid reply cannot discard the
  // valid first half of a batch, and a fresh attempt reuses every saved window.
  const describe=async(w:SceneWindow)=>{
   if(entries.has(w.id))return entries.get(w.id)!;
   if(batchPhase==='saved'){batchNumber++;batchReadings=0;batchPhase='reading';}
   const onAttempt=async(attempt:number,maxAttempts:number,stage:'images'|'model'='model',frame?:{number:number;total:number})=>{
    current={start:w.start,end:w.end,attempt,maxAttempts,stage,...(frame?{frame}:{}),startedAt:new Date().toISOString()};const p=progress();
    await this.update(active,5+44*p.completed/Math.max(1,p.total),`Grupo ${batchNumber}: lectura ${batchReadings+1} de ${STUDY_BATCH_SIZE}. Fragmentos estudiados: ${p.completed} de ${p.total}. Leyendo ${w.start.toFixed(1)}–${w.end.toFixed(1)} s${attempt>1?`; reintento ${attempt} de ${maxAttempts}`:''}. Pasada ${pass} de 2…`);await store();
   };
   activity.attempted++;
   try{
    await onAttempt(1,3,'images');
    const input=await this.samples(active.id,w,active.controller.signal),answers=await this.model.describe(model,[{...input,...(reusable&&retained.length?{readIndividually:true}:{})}],active.controller.signal,(a,total,frame)=>onAttempt(a,total,'model',frame));
    active.controller.signal.throwIfAborted();
    if(answers.length!==1||answers[0]?.id!==w.id)throw new InvalidModelAnswerError('La descripción visual no corresponde al fragmento solicitado.');
    const observed={...w,...answers[0]};await journal.save(observed);entries.set(w.id,observed);activity.saved++;lastSavedAt=new Date().toISOString();current=undefined;await store();return observed;
   }catch(error){
    activity.rejected++;activity.lastIssue={start:w.start,end:w.end,reason:(error instanceof Error?error.message:'No se obtuvo una observación válida.').slice(0,1000)};throw error;
   }finally{
    batchReadings++;await store();
    if(batchReadings>=STUDY_BATCH_SIZE&&!active.controller.signal.aborted)await finishBatch();
   }
  };
  const studyWindow=async(w:SceneWindow)=>{
   if(!refinements.has(w.id)){
    try{const found=await describe(w);if(found.kind!=='unclear'||w.end-w.start<=2.1)return;}
    catch(error){if(pass<2||w.end-w.start<=2.1||!(error instanceof InvalidModelAnswerError))throw error;}
    // A difficult long window gets a closer reading, never a fabricated
    // description. Only its independently observed children can be published.
    refinements.add(w.id);await store();
    await this.update(active,5+44*progress().completed/Math.max(1,base.length),`Estudiando con más detalle ${w.start.toFixed(1)}–${w.end.toFixed(1)} s en fragmentos de dos segundos…`);
   }
   let invalid:InvalidModelAnswerError|undefined;
   for(const child of details(w)){
    try{await describe(child);}catch(error){active.controller.signal.throwIfAborted();if(!(error instanceof InvalidModelAnswerError))throw error;invalid??=error;}
   }
   if(invalid)throw invalid;
  };
  await store();let remaining=base.filter(w=>!complete(w));
  for(pass=1;pass<=2&&remaining.length;pass++){
   lastPass=pass;
   for(const w of remaining){
    await this.current(active.id,hash,voiceRunId,signature);
    const savedBefore=entries.size;
    try{
     await studyWindow(w);
     failures.delete(w.id);
    }catch(error){
     active.controller.signal.throwIfAborted();
     // Unavailable engines, I/O and resource failures stop safely. Only an
     // invalid model answer is deferred while other independent scenes advance.
     if(!(error instanceof InvalidModelAnswerError))throw error;
     failures.set(w.id,{id:w.id,start:w.start,end:w.end,reason:error.message.slice(0,300)});
     const p=progress();await this.update(active,5+44*p.completed/Math.max(1,p.total),`El fragmento ${w.start.toFixed(1)}–${w.end.toFixed(1)} s necesita otra lectura. Se guarda el avance y se continúa con los demás.`);
    }
    consecutiveStalls=entries.size>savedBefore?0:consecutiveStalls+1;
    await store();
    if(consecutiveStalls>=5)throw Error(`El modelo no produjo observaciones válidas en cinco lecturas seguidas. Se conservaron ${progress().completed} de ${base.length} fragmentos y toda la narración. Último problema: ${activity.lastIssue?.reason??'No se pudo completar la lectura.'}`);
   }
   remaining=base.filter(w=>!complete(w));
  }
  if(batchPhase==='reading'&&batchReadings)await finishBatch();else if(!batchReadings)batchPhase='saved';
  pass=lastPass;current=undefined;await store();
  if(remaining.length){const p=progress();throw new InvalidModelAnswerError(`Se estudiaron ${p.completed} de ${p.total} fragmentos. ${p.pending===1?'Queda 1 pendiente':`Quedan ${p.pending} pendientes`} tras los reintentos. Pulsa «Retomar estudio y sincronización» para continuar desde el avance guardado. La narración se conserva.`);}
  const windows=base.flatMap(w=>refinements.has(w.id)?details(w).map(child=>entries.get(child.id)!):[entries.get(w.id)!]);
  await this.current(active.id,hash,voiceRunId,signature);active.controller.signal.throwIfAborted();
  await this.write(active.id,'semantic-study.json',{...snapshot(),recipe:2,complete:true,windows,pending:[]});return windows;
 }
 private async phrases(active:Active,voice:VoiceResult,model:string,force=false):Promise<SynchronizedPhrase[]>{
  const timingSignature=createHash('sha256').update(JSON.stringify(voice.segments.map(s=>({id:s.id,text:s.text,start:s.start,end:s.end,section:s.section,visualTiming:s.visualTiming,visualBeats:s.visualBeats})))).digest('hex');
  const cache=await this.read<{recipe:10;voiceRunId:string;model:string;timingSignature:string;phrases:SynchronizedPhrase[]}>(active.id,'semantic-timing.json');
  if(!force&&cache?.recipe===10&&cache.voiceRunId===voice.runId&&cache.model===model&&cache.timingSignature===timingSignature)return cache.phrases.map(p=>({...p,match:null,reviewed:false,reason:''}));
  const audio=await this.voices.media(active.id,voice.runId),settings=await this.engine.settings(),temp=this.file(active.id,'.sync-timing-'+randomUUID());await mkdir(temp);
  const result:SynchronizedPhrase[]=[];
  try{
   for(const [i,segment] of voice.segments.entries()){
    await this.update(active,50+10*i/voice.segments.length,`${segment.section==='trailer'?'Separando las ideas visuales del TRÁILER':'Separando las acciones del guion'} y midiendo su audio: intervención ${i+1} de ${voice.segments.length}…`);
    const trailer=segment.section==='trailer',measured=trailer&&segment.visualBeats?.length?segment.visualBeats:undefined;
    let parts:{text:string;visualQuery?:string}[];
    if(measured)parts=measured.map(b=>({text:b.text,...(b.visualQuery?{visualQuery:b.visualQuery}:{})}));
    else if(trailer){
     if(!this.model.planTrailer)throw new ProjectError('El modelo necesita preparar las ideas visuales del TRÁILER. Actualiza el motor o añade visualBeats con sus referencias en la guía del guion. La narración se conserva.');
     parts=await this.model.planTrailer(model,segment.text,active.controller.signal);
     if(!parts.length||parts.length>12)throw Error('El TRÁILER necesita entre una y doce ideas visuales completas por intervención.');
     if(parts.some(p=>!p.visualQuery))throw Error('Falta la idea visual de una parte del TRÁILER.');
    }else parts=(this.model.segment?await this.model.segment(model,segment.text,active.controller.signal):spokenPhrases(segment.text)).map(text=>({text}));
    const texts=parts.map(p=>p.text),duration=segment.end-segment.start;
    if(!texts.length||texts.some(text=>!text.trim())||normalizedSpeech(texts.join(' '))!==normalizedSpeech(segment.text))throw Error('La separación de acciones cambió palabras del guion. No se utilizará una sincronización incompleta.');
    if(parts.some(p=>p.visualQuery&&!literalVisualQuery(p.text,p.visualQuery)))throw Error('La búsqueda visual del TRÁILER debe conservar palabras consecutivas de su propia narración. No se inventará una imagen ajena al guion.');
    let starts=[0];
    if(measured){
     if(measured.length>1&&segment.visualTiming!=='whisper-cross-attention-dtw'||measured.length===1&&!segment.visualTiming)throw Error('El TRÁILER necesita sus tiempos medidos en la voz real. Vuelve a preparar el mapa visual de la narración.');
     if(measured.some((b,n)=>!Number.isFinite(b.start)||!Number.isFinite(b.end)||b.end<=b.start||b.start<0||b.end>duration+.001||Math.abs(b.start-(n?measured[n-1].end:0))>.001)||Math.abs(measured.at(-1)!.end-duration)>.001)throw Error('Los tiempos del TRÁILER no cubren exactamente su audio. La narración se conserva.');
     starts=measured.map(b=>b.start);
    }else if(texts.length>1){
     if(duration>30)throw Error(`La intervención ${i+1} supera 30 segundos. Divídela en turnos más breves para medir cada acción sin cambiar su contenido. La narración se conserva.`);
     const wav=path.join(temp,'turn.wav');await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-ss',String(segment.start),'-i',audio,'-t',String(duration),'-ar','16000','-ac','1','-c:a','pcm_s16le',wav],active.controller.signal);
     let python=process.env.PYTHON_PATH;const local=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');if(!python){try{await access(local);python=local;}catch{python=process.platform==='win32'?'python':'python3';}}
     const aligned=await this.aligner({python,modelDirectory:process.env.WHISPER_MODEL_DIR||path.join(this.engine.directory,'models','small'),audioPath:wav,chunks:texts.map((text,n)=>({id:String(n),text})),durationSeconds:duration,language:'es',signal:active.controller.signal});starts=aligned.chunks.map((p,n)=>n?p.start:0);
    }
    if(starts.length!==parts.length||starts.some((start,n)=>!Number.isFinite(start)||start<0||start>=duration||(n>0&&start<=starts[n-1])))throw Error('No se pudieron medir todos los cambios de imagen en el audio. No se calcularán por la longitud del texto.');
    for(const [n,part] of parts.entries())result.push({id:`${segment.id}:action-${n+1}`,segmentId:segment.id,...part,...(segment.section?{section:segment.section}:{}),start:segment.start+starts[n],end:n===texts.length-1?segment.end:segment.start+starts[n+1],kind:segment.kind,match:null,reviewed:false,reason:''});
   }
   await this.write(active.id,'semantic-timing.json',{recipe:10,voiceRunId:voice.runId,model,timingSignature,phrases:result});return result;
  }finally{await rm(temp,{recursive:true,force:true});}
 }
 private visualText(phrase:SynchronizedPhrase){return phrase.section==='trailer'&&phrase.visualQuery?phrase.visualQuery:phrase.text;}
 private dialogue(analysis:AnalysisResult,start:number,end:number){return analysis.transcript.filter(t=>t.start<end&&t.end>start).map(t=>t.text).join(' ').slice(0,650);}
 private async verify(id:string,model:string,text:string,window:StudiedWindow,duration:number,signal:AbortSignal,analysis?:AnalysisResult,sourceDialogue?:string,onChecked?:(check:VisualCheck)=>void,onStage?:(stage:'images'|'verification',crop:{start:number;end:number})=>Promise<void>){
  signal=AbortSignal.any([signal,AbortSignal.timeout(30*60*1000)]);
  const facts=analysis??(await this.analysis.state(id)).result!;
  const length=Math.min(window.end-window.start,Math.min(6,duration)),points:number[]=[];
  for(let from=window.start;from+length<window.end+.001;from+=2)points.push(from);
  if(!points.length||window.end-length-points.at(-1)!>.1)points.push(Math.max(window.start,window.end-length));
  // Keep the initial playable crops unchanged. If none verifies, inspect one
  // shorter, centered crop independently. Only that shorter range can be used;
  // the montage holds its last frame for the remaining measured speech.
  const crops=points.map(start=>({start,end:Math.min(start+length,window.end)}));
  if(length>2.1){const start=window.start+(length-2)/2;crops.push({start,end:start+2});}
  for(const [n,{start,end}] of crops.entries()){
   const sample:SceneWindow={id:window.id+':verify-'+n,shotId:window.shotId,start,end,sampleTimes:frameTimes(start,end)};
   await onStage?.('images',{start,end});const input=await this.samples(id,sample,signal);await onStage?.('verification',{start,end});
   const answer=await this.model.verify(model,text,{...input,dialogue:this.dialogue(facts,start,end),sourceDialogue:sourceDialogue??this.dialogue(facts,window.start,window.end)},signal);
   const accepted=answer.matches&&answer.kind==='story';
   onChecked?.({windowId:window.id,start,end,accepted,kind:answer.kind,reason:answer.reason.slice(0,1000)});
   if(accepted)return {windowId:window.id,start,end,description:window.description,reason:answer.reason,verification:'model' as const};
  }
  return null;
 }
 private async beginning(active:Active,windows:StudiedWindow[],model:string){
  const cached=await this.read<Index>(active.id,'semantic-study.json');if(cached?.detectedStart!==undefined)return cached.detectedStart;
  const first=windows.find(w=>w.kind==='story');if(!first)throw Error('No se identificó el comienzo de la historia.');
  // A coarse window may contain the end of a title card. Inspect the actual
  // first displayed frame on a fine grid instead of accepting its whole start.
  const from=first.start;
  for(let start=from;start<first.end;start+=.5){
   await this.update(active,49,`Comprobando el comienzo narrativo y excluyendo presentaciones: ${start.toFixed(1)} s…`);
   const end=Math.min(start+.5,first.end),sample:SceneWindow={id:first.id+':opening-'+Math.round(start*1000),shotId:first.shotId,start,end,sampleTimes:[start]};
   const input=await this.samples(active.id,sample,active.controller.signal),answer=await this.model.describe(model,[input],active.controller.signal);
   if(answer[0]?.id!==sample.id)throw Error('La comprobación del inicio no corresponde a esta película.');
   if(answer[0].kind==='story'){if(cached)await this.write(active.id,'semantic-study.json',{...cached,detectedStart:start});return start;}
  }
  throw Error('No se pudo comprobar el primer fotograma narrativo. Indica el inicio de la historia tras revisar el original y vuelve a sincronizar.');
 }
 private async run(active:Active,analysis:AnalysisResult,voice:VoiceResult,options:SynchronizationResult['options']&{model:string}){
  const signal=active.controller.signal,hash=fingerprint(analysis);let signature='',job:SearchJob;
  try{
   // Cold Python/parser/ONNX startup is real work, not a short HTTP capability
   // probe. Acknowledge the job first and complete ALL checks before frames.
   await this.update(active,0,'Comprobando el observador visual y el analizador de texto locales…');
   const readiness=AbortSignal.any([signal,AbortSignal.timeout(75000)]);
   try{await this.model.assertReady?.(options.model,readiness);}
   catch(error){
    signal.throwIfAborted();
    if(readiness.aborted)throw Error('La comprobación de los componentes locales superó 75 segundos. El estudio y la narración se conservan; no se han empezado a analizar imágenes.');
    throw Error('No se pudo comprobar el observador visual y el analizador de texto locales: '+(error instanceof Error?error.message:'El componente no respondió.'));
   }
   signal.throwIfAborted();
   signature=await sourceSignature(await this.projects.media(active.id));
   const windows=await this.study(active,analysis,options.model,voice.runId,options.forceStudy);await this.current(active.id,hash,voice.runId,signature);
   const first=windows.find(w=>w.kind==='story');if(!first)throw Error('El estudio no identificó imágenes de la historia con suficiente claridad. Revisa las imágenes y el modelo visual. No se montarán créditos como sustituto.');
   const storyStart=options.storyStart??await this.beginning(active,windows,options.model),storyEnd=options.storyEnd??(await this.projects.get(active.id)).duration;
   const allowed=windows.filter(w=>w.kind==='story'&&w.end>storyStart&&w.start<storyEnd).map(w=>({...w,start:Math.max(w.start,storyStart),end:Math.min(w.end,storyEnd)})).filter(w=>w.end-w.start>=.04);
   const searchIndexHash=createHash('sha256').update(JSON.stringify(allowed)).digest('hex');
   const phrases=await this.phrases(active,voice,options.model,options.forceStudy),previous=await this.read<SynchronizationResult>(active.id,'synchronization.json'),partialResult=await this.read<SynchronizationResult>(active.id,'synchronization-progress.json').catch(error=>{if(error instanceof SyntaxError)return null;throw error;});
   const result:SynchronizationResult={version:1,revision:randomUUID(),projectId:active.id,analysisHash:hash,sourceSignature:signature,voiceRunId:voice.runId,createdAt:new Date().toISOString(),model:options.model,evidencePolicy:EVIDENCE_POLICY,storyStart,storyEnd,options,coverage:{studied:windows.length,total:windows.length,sampledFrames:windows.reduce((n,w)=>n+w.sampleTimes.length,0),maxWindowSeconds:STUDY_WINDOW_SECONDS},phrases,reviewedAt:null};
   // A partial from the same completed run must not override its final policy
   // or later human review. Only a genuinely newer interrupted run is resumed.
   const recentPartial=partialResult&&(!previous||Date.parse(partialResult.createdAt)>Date.parse(previous.createdAt))?partialResult:null;
   // Two parts for long scripts: the first half ends in a saved pause and a
   // released model; «Continuar» searches the rest, reusing every saved match
   // and every fully checked negative of the first half.
   const partsKey=createHash('sha256').update(JSON.stringify({version:1,signature,hash,voiceRunId:voice.runId,model:options.model,policy:EVIDENCE_POLICY,storyStart,storyEnd,phrases:phrases.map(p=>p.id)})).digest('hex');
   const savedParts=options.forceStudy?null:await this.read<SearchParts>(active.id,'synchronization-parts.json').catch(error=>{if(error instanceof SyntaxError)return null;throw error;});
   const split=phrases.length>=SEARCH_LIMITS.splitMinPhrases?Math.ceil(phrases.length/2):phrases.length;
   const firstPartDone=split<phrases.length&&savedParts?.version===1&&savedParts.key===partsKey&&savedParts.completed.includes(1)&&!savedParts.completed.includes(2);
   const end=split<phrases.length&&!firstPartDone?split:phrases.length;
   const part=split<phrases.length?{number:firstPartDone?2:1,total:2,from:firstPartDone?split+1:1,to:end}:undefined;
   if(part?.number===1)await this.write(active.id,'synchronization-parts.json',{version:1,key:partsKey,completed:[]} satisfies SearchParts);
   const partLabel=part?`Parte ${part.number} de 2 · `:'';
   let checksSinceRelease=0,engineFailures=0;
   const engineMessage=(error:unknown)=>(error instanceof Error?error.message:'El motor local no respondió.').slice(0,400);
   const release=async(message:string)=>{
    active.job={...active.job,message};await this.write(active.id,'synchronization-job.json',active.job);
    try{await this.model.releaseBatch?.(options.model,AbortSignal.any([signal,AbortSignal.timeout(30000)]));}catch{signal.throwIfAborted();}
    checksSinceRelease=0;
   };
   const wait=(ms:number)=>new Promise<void>((resolve,reject)=>{const onAbort=()=>{clearTimeout(timer);reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',onAbort);resolve();},ms);signal.addEventListener('abort',onAbort,{once:true});});
   // Every image check runs here: the model is unloaded periodically, and a
   // crashed/reset engine is released and retried once before giving up.
   const checkImages=async<T>(check:()=>Promise<T>):Promise<T>=>{
    if(checksSinceRelease>=SEARCH_LIMITS.releaseEvery)await release(`${partLabel}Liberando la memoria del modelo visual antes de seguir comprobando imágenes…`);
    for(let attempt=1;;attempt++){
     try{checksSinceRelease++;const value=await check();engineFailures=0;return value;}
     catch(error){
      signal.throwIfAborted();if(!recoverableEngineFailure(error)||attempt>=2)throw error;
      await release(`${partLabel}El motor local falló (${engineMessage(error)}). Se libera el modelo y se reintenta en unos segundos…`);await wait(SEARCH_LIMITS.retryDelayMs);
     }
    }
   };
   const engineGaveUp=(error:unknown,phrase:number)=>{
    engineFailures++;
    if(engineFailures>=SEARCH_LIMITS.maxEngineFailures)return Error(`El motor local (Ollama) falló ${engineFailures} veces seguidas al comprobar imágenes, incluso después de liberar el modelo y reintentar. Se conservó todo el avance. Cierra Ollama desde la bandeja (o reinicia el equipo) y pulsa «Retomar»: continuará desde la frase ${phrase}. Último error: ${engineMessage(error).slice(0,300)}`);
    return null;
   };
   for(const [i,p] of phrases.entries()){
    if(i>=end)break;
    active.job={...active.job,searchProgress:undefined};
    await this.current(active.id,hash,voice.runId,signature);await this.update(active,60+39*i/phrases.length,`${partLabel}Buscando y comprobando imágenes para la frase ${i+1} de ${phrases.length}: ${p.text.slice(0,100)}`);
    const old=!options.forceStudy?[previous,recentPartial].filter(saved=>saved?.version===1&&saved.evidencePolicy===EVIDENCE_POLICY&&saved.sourceSignature===signature&&saved.analysisHash===hash&&saved.voiceRunId===voice.runId&&saved.model===options.model&&saved.storyStart===storyStart&&saved.storyEnd===storyEnd).flatMap(saved=>Array.isArray(saved?.phrases)?saved.phrases:[]).find(o=>o.match&&o.id===p.id&&o.text===p.text&&o.section===p.section&&o.visualQuery===p.visualQuery&&o.start===p.start&&o.end===p.end):undefined;
    if(old?.match&&allowed.some(w=>w.id===old.match!.windowId)&&old.match.start>=storyStart&&old.match.end<=storyEnd){p.match=old.match;p.reason=old.reason;p.reviewed=old.reviewed;}
    else{
     const segment=voice.segments.find(s=>s.id===p.segmentId)!,ranked=rankSceneWindows(this.visualText(p),allowed,(s,e)=>this.dialogue(analysis,s,e),{start:segment.sourceStart,end:segment.sourceEnd});
     const identity={recipe:1,sourceSignature:signature,analysisHash:hash,voiceRunId:voice.runId,model:options.model,policy:EVIDENCE_POLICY,storyStart,storyEnd,index:searchIndexHash,phrase:{id:p.id,text:p.text,query:this.visualText(p),start:p.start,end:p.end,section:p.section}};
     // Earlier versions saved negatives beyond the shortlist; they stay valid.
     const memo=new SearchCheckpoint(this.projects.folder(active.id),identity),checked=options.forceStudy?new Set<string>():await memo.load(new Set(ranked.map(w=>w.id))),uncertain=new Set<string>();
     if(options.forceStudy)await memo.save(checked);
     const shortlist=ranked.slice(0,SEARCH_LIMITS.candidates),rankedPending=shortlist.filter(w=>!checked.has(w.id));
     const report=async(stage:SearchProgress['stage'],candidate?:{start:number;end:number})=>this.updateSearch(active,{voiceRunId:voice.runId,analysisHash:hash,sourceHash:createHash('sha256').update(signature).digest('hex'),phrase:i+1,phrases:phrases.length,query:this.visualText(p),checked:shortlist.filter(w=>checked.has(w.id)).length+(p.match?1:0),total:shortlist.length,uncertain:uncertain.size,stage,startedAt:new Date().toISOString(),...(part?{part}:{}),...(candidate?{candidate:{start:candidate.start,end:candidate.end}}:{})});
     // Four full descriptions fit the bounded selector context. Retrieval is
     // optional: only independent image verification can approve a match.
     for(let from=0;from<rankedPending.length&&!p.match;from+=4){
      const done=shortlist.filter(w=>checked.has(w.id)).length;
      await this.update(active,60+39*(i+done/Math.max(1,shortlist.length))/phrases.length,`${partLabel}Frase ${i+1} de ${phrases.length}: ${done} de ${shortlist.length} escenas más probables comprobadas…`);
      let choices=rankedPending.slice(from,from+4),textAbstained=false;
      while(choices.length&&!p.match){
       await report('selection');let choice:{id:string|null;reason:string}={id:null,reason:p.reason};
       if(!textAbstained)try{choice=await this.model.match(options.model,this.visualText(p),choices.map(w=>({id:w.id,description:w.description,dialogue:this.dialogue(analysis,w.start,w.end)})),signal);}
       catch(error){signal.throwIfAborted();if(!(error instanceof InvalidModelAnswerError)&&!(error instanceof OllamaHttpError&&['OLLAMA_TIMEOUT','OLLAMA_HTTP_500'].includes(error.code)))throw error;textAbstained=true;choice.reason='Se comprobarán las imágenes directamente porque la selección textual no se completó.';}
       if(!choice.id){textAbstained=true;if(!p.reason)p.reason=choice.reason;}
       const window=choice.id?choices.find(w=>w.id===choice.id):choices[0];if(!window)throw Error('El buscador eligió un fragmento ajeno a esta película.');
       await this.current(active.id,hash,voice.runId,signature);
       try{
        p.match=await checkImages(()=>this.verify(active.id,options.model,this.visualText(p),window,p.end-p.start,signal,analysis,this.dialogue(analysis,segment.sourceStart,segment.sourceEnd),check=>{p.checks??=[];p.checks.push(check);if(p.checks.length>24)p.checks.splice(12,1);if(!check.accepted)p.reason='La comprobación visual no aceptó la coincidencia: '+check.reason;},(stage,crop)=>report(stage,crop)));
        await this.current(active.id,hash,voice.runId,signature);
        // Positives live in the interrupted result; only completed negatives
        // enter the cursor. Incomplete model replies are never cached as facts.
        if(p.match){p.reason=p.match.reason;await this.write(active.id,'synchronization-progress.json',result);}
        else{checked.add(window.id);await memo.save(checked);}
       }catch(error){
        signal.throwIfAborted();
        // An engine crash is not evidence: the candidate stays unchecked and
        // is retried on resume. Only repeated crashes stop the search.
        if(recoverableEngineFailure(error)){const stop=engineGaveUp(error,i+1);if(stop)throw stop;uncertain.add(window.id);p.reason='El motor local falló al comprobar este candidato; se volverá a intentar al retomar. '+engineMessage(error);}
        else if(error instanceof InvalidModelAnswerError){uncertain.add(window.id);p.reason='No se pudo confirmar este candidato: '+error.message;}
        else throw error;
       }
       choices=choices.filter(w=>w.id!==window.id);await report('saved',window);
      }
     }
     if(p.match)p.reason=p.match.reason;
    else{
     p.reason=p.reason||'No se encontró una imagen que muestre esta acción con suficiente claridad. Revisa el guion o elige un momento pertinente; no se añadió otra escena para rellenar.';
     if(ranked.length>SEARCH_LIMITS.candidates)p.reason=`${p.reason} Se revisaron las ${SEARCH_LIMITS.candidates} escenas más probables de ${ranked.length}; puedes elegir otro momento en la revisión.`.slice(0,1500);
    }
    }
    signal.throwIfAborted();await this.write(active.id,'synchronization-progress.json',result);
   }
   if(end<phrases.length){
    await this.write(active.id,'synchronization-parts.json',{version:1,key:partsKey,completed:[1]} satisfies SearchParts);
    const found=phrases.slice(0,end).filter(p=>p.match).length;
    job={status:'paused',progress:Math.round(60+39*end/phrases.length),message:`Parte 1 de 2 terminada: ${found} de ${end} frases ya tienen imagen. Se guardó todo el avance y se liberó el modelo visual. Pulsa «Continuar con la parte 2» para buscar las ${phrases.length-end} frases restantes.`,...(active.job.searchProgress?{searchProgress:active.job.searchProgress}:{})};
   }else{
   // An introduction can reference an image that a later dialogue finds in a
   // shorter playable crop. Recheck pending claims against those actual crops;
   // never copy another phrase's acceptance or rely on its spoken words.
   const verified=[...new Map(phrases.flatMap(p=>p.match?.verification==='model'?[[JSON.stringify([p.match.windowId,p.match.start,p.match.end]),p.match] as const]:[])).values()];
   for(const p of phrases.filter(p=>!p.match)){
    active.job={...active.job,searchProgress:undefined};
    await this.current(active.id,hash,voice.runId,signature);
    await this.update(active,99,'Comprobando las frases pendientes con los fragmentos encontrados en el resto del guion…');
    const clips=verified.flatMap(clip=>{const window=allowed.find(w=>w.id===clip.windowId);return window?[{...window,start:clip.start,end:clip.end}]:[];});
    const rankedClips=rankSceneWindows(this.visualText(p),clips,(s,e)=>this.dialogue(analysis,s,e)).slice(0,8);let done=0,uncertain=0;
    const report=async(stage:SearchProgress['stage'],candidate?:{start:number;end:number})=>this.updateSearch(active,{voiceRunId:voice.runId,analysisHash:hash,sourceHash:createHash('sha256').update(signature).digest('hex'),phrase:phrases.indexOf(p)+1,phrases:phrases.length,query:this.visualText(p),checked:done,total:rankedClips.length,uncertain,stage,startedAt:new Date().toISOString(),...(part?{part}:{}),...(candidate?{candidate:{start:candidate.start,end:candidate.end}}:{})});
    for(const window of rankedClips){
     await report('recheck',window);
     try{p.match=await checkImages(()=>this.verify(active.id,options.model,this.visualText(p),window,p.end-p.start,signal,analysis,undefined,check=>{p.checks??=[];p.checks.push(check);if(p.checks.length>24)p.checks.splice(12,1);if(!check.accepted)p.reason='La comprobación visual no aceptó la coincidencia: '+check.reason;},(stage,crop)=>report(stage,crop)));done++;}
     catch(error){
      signal.throwIfAborted();
      if(recoverableEngineFailure(error)){const stop=engineGaveUp(error,phrases.indexOf(p)+1);if(stop)throw stop;uncertain++;p.reason='El motor local falló al comprobar este candidato; se volverá a intentar al retomar. '+engineMessage(error);}
      else if(error instanceof InvalidModelAnswerError){uncertain++;p.reason='No se pudo confirmar este candidato: '+error.message;}
      else throw error;
     }
     await report('saved',window);if(p.match){p.reason=p.match.reason;break;}
    }
    signal.throwIfAborted();await this.write(active.id,'synchronization-progress.json',result);
   }
   await this.current(active.id,hash,voice.runId,signature);signal.throwIfAborted();await this.write(active.id,'synchronization.json',result);
   if(part)await this.write(active.id,'synchronization-parts.json',{version:1,key:partsKey,completed:[1,2]} satisfies SearchParts);
   const unmatched=phrases.filter(p=>!p.match).length;job={status:'completed',progress:100,message:unmatched?`Estudio terminado: ${unmatched} frases necesitan una imagen pertinente. Puedes elegirla en la revisión; no se rellenaron con planos ajenos.`:'Imágenes propuestas por contenido y medidas con el audio. Revisa cada frase antes de preparar los cortes.'};
   }
  }catch(e){job={...active.job,status:signal.aborted?'cancelled':'failed',message:signal.aborted?'Estudio cancelado. La voz, el video anterior y las imágenes ya estudiadas se conservan.':(e instanceof Error?e.message:typeof e==='string'?e:'El estudio local se interrumpió. Se conserva el avance guardado; puedes retomarlo.').slice(0,700)};}
  try{await this.write(active.id,'synchronization-job.json',job);}catch(e){this.terminalFailures.set(active.id,{status:'failed',progress:0,message:'No se pudo guardar el estado final del estudio. Los resultados terminados se conservan.'});}finally{
   // Persist the terminal state first. Cleanup uses its own bounded signal so
   // cancelling inference can still release this model without admitting a
   // second study while the release request is in flight.
   try{
    if(job.status==='failed'||job.status==='cancelled'||job.status==='paused'){
     active.job={...active.job,message:'Conservando el avance guardado y liberando el modelo local…'};
     await this.model.releaseBatch?.(options.model,AbortSignal.timeout(30000));
    }
   }catch{ /* A cleanup failure must not hide the original job outcome. */ }
   finally{if(this.active===active)this.active=null;}
  }
 }
 private async editable(id:string,revision:string){if(this.isRunning())throw new ProjectError('Espera o cancela el estudio antes de revisar sus resultados.',409);this.changing=true;try{const state=await this.state(id);if(!state.result||state.stale||state.result.revision!==revision)throw new ProjectError('El estudio cambió o corresponde a otra narración. Actualiza antes de revisar.',409);return state.result;}catch(e){this.changing=false;throw e;}}
 async candidates(id:string,phraseId:string){const state=await this.state(id);if(!state.result||state.stale)throw new ProjectError('Sincroniza la narración actual antes de buscar imágenes.',409);const phrase=state.result.phrases.find(p=>p.id===phraseId);if(!phrase)throw new ProjectError('No existe esa frase.',404);const a=(await this.analysis.state(id)).result!;return {revision:state.result.revision,windows:rankSceneWindows(this.visualText(phrase),state.windows.filter(w=>w.kind==='story'&&w.start>=state.result!.storyStart&&w.end<=state.result!.storyEnd),(s,e)=>this.dialogue(a,s,e)).slice(0,12)};}
 async choose(id:string,phraseId:string,revision:string,windowId:string,manualReview=false,sourceStart?:number){
  const result=await this.editable(id,revision);this.correction={id,controller:new AbortController()};
  try{const phrase=result.phrases.find(p=>p.id===phraseId),state=await this.state(id),window=state.windows.find(w=>w.id===windowId&&w.kind==='story'&&w.start>=result.storyStart&&w.end<=result.storyEnd);if(!phrase||!window)throw new ProjectError('El fragmento debe ser una imagen de la historia estudiada, sin créditos.');
   if(sourceStart!==undefined&&(!manualReview||sourceStart<window.start||sourceStart>=window.end-1/30))throw new ProjectError('El inicio elegido debe estar dentro del fragmento de la historia.');
   const from=sourceStart??window.start,to=Math.min(window.end,from+phrase.end-phrase.start);
   const match=manualReview?{windowId:window.id,start:from,end:to,description:window.description,reason:'Imagen elegida y comprobada personalmente por el usuario; pendiente de revisión junto a su audio.',verification:'manual' as const}:await this.verify(id,result.model,this.visualText(phrase),window,phrase.end-phrase.start,this.correction.controller.signal);if(!match)throw new ProjectError('Estas imágenes no muestran con suficiente claridad lo que cuenta la frase. No se sustituyó su selección.');
   await this.current(id,result.analysisHash,result.voiceRunId,result.sourceSignature);phrase.match=match;phrase.reason=match.reason;phrase.reviewed=false;result.reviewedAt=null;result.revision=randomUUID();await this.write(id,'synchronization.json',result);return result;
  }finally{this.changing=false;this.correction=null;}
 }
 async reviewPhrase(id:string,phraseId:string,revision:string){const r=await this.editable(id,revision);this.changing=true;try{const p=r.phrases.find(p=>p.id===phraseId);if(!p?.match)throw new ProjectError('Esta frase todavía necesita una imagen pertinente.');p.reviewed=true;r.reviewedAt=null;r.revision=randomUUID();await this.write(id,'synchronization.json',r);return r;}finally{this.changing=false;}}
 async review(id:string,revision:string){const r=await this.editable(id,revision);this.changing=true;try{if(!r.phrases.length||r.phrases.some(p=>!p.match||!p.reviewed))throw new ProjectError('Revisa imagen y audio de cada frase. Las frases pendientes no pueden rellenarse con otra escena.',409);r.reviewedAt=new Date().toISOString();r.revision=randomUUID();await this.write(id,'synchronization.json',r);return r;}finally{this.changing=false;}}
 async approvedVoiceMap(id:string){
  const s=await this.state(id),result=s.result;if(!result||s.stale||!result.reviewedAt||this.isRunning()||result.phrases.some(p=>!p.match||!p.reviewed))throw new ProjectError('Primero estudia la película y revisa las imágenes de cada frase en «Sincronizar con el guion».',409);
  const voice=(await this.voices.state(id)).result!;
  const segments=voice.segments.map(segment=>{
   const phrases=result.phrases.filter(p=>p.segmentId===segment.id);if(normalizedSpeech(phrases.map(p=>p.text).join(' '))!==normalizedSpeech(segment.text))throw Error('El estudio no conserva todo el texto de una intervención.');
   const visualBeats:TimedVisualBeat[]=phrases.map(p=>({text:p.text,...(p.section==='trailer'&&p.visualQuery?{visualQuery:p.visualQuery}:{}),start:p.start-segment.start,end:p.end-segment.start,cueIds:[],shotIds:[p.match!.windowId],sourceRanges:[{start:p.match!.start,end:p.match!.end}],holdLastFrame:true}));
   return {...segment,visualBeats};
  });
  return {voice:{...voice,segments},result};
 }
}
