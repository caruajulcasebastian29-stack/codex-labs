import {replaceFile} from './atomic-files';
import {serializedFileAccess} from './file-access';
import {mergeRanges} from './source-ranges';
import {normalizedSpeech} from './visual-bindings';
import type {Synchronization} from './synchronization';
import {sourceSignature,renderKey,storeRender,touchRender,pruneCache} from './render-cache';
import {captionsAss} from './captions';
import {shotCandidates} from './shot-candidates';
import type {AnalysisResult} from '../../shared/src/types';
import {randomUUID} from 'node:crypto';
import {readFile,writeFile,rename,rm,mkdir,copyFile,statfs,access} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {Engine} from './engine';
import {ProjectError,type Projects} from './projects';
import {command,type Voices,type VoiceResult} from './voices';
import type {StoryJob} from './story';
export const MontageOptions=z.object({format:z.enum(['youtube','tiktok']),resolution:z.enum(['720','1080','2160']),fit:z.enum(['contain','cover']),captions:z.enum(['off','standard','large']).optional(),repetition:z.enum(['reject','allow']).optional()}).strict();
export const MontageCaptions=z.object({revision:z.string().uuid(),captions:z.enum(['off','standard','large'])}).strict();
export const MontageSplit=z.object({revision:z.string().uuid(),frames:z.number().int().min(1)}).strict();
export const MontageRevision=z.object({revision:z.string().uuid()}).strict();
export const MontageEdit=z.object({revision:z.string().uuid(),sourceStart:z.number().finite().min(0)}).strict();
export type MontageSettings=z.infer<typeof MontageOptions>;
export type MontageClip={id:string;paragraphId:string;text:string;sourceStart:number;frameStart:number;frames:number;evidenceStart:number;evidenceEnd:number;freeze?:true;holdReason?:'sketch'|'short-source';sourceGroup?:string;alignment?:'phrase'};
export type MontagePlan={version:1;revision:string;voiceRunId:string;createdAt:string;reviewedAt:string|null;settings:MontageSettings;clips:MontageClip[];duration:number;totalFrames:number;synchronization?:'semantic'|'phrase'|'approximate'|'mixed';semantic?:{revision:string;analysisHash:string;storyStart:number;storyEnd:number};undo?:{clips:MontageClip[];settings:MontageSettings}[]};
export type MontageResult={runId:string;planRevision:string;voiceRunId:string;duration:number;width:number;height:number;createdAt:string;reusedClips?:number;renderedClips?:number};
export type MontageState={plan:MontagePlan|null;result:MontageResult|null;job:StoryJob;stale:boolean;resultStale:boolean;voiceReady:boolean;sourceDuration:number;contentSynchronized?:boolean};
function remember(plan:MontagePlan){plan.undo=[...(plan.undo||[]),{clips:structuredClone(plan.clips),settings:structuredClone(plan.settings)}].slice(-10);}
export function dimensions(settings:MontageSettings){const height=Number(settings.resolution),width=height*16/9;return settings.format==='youtube'?{width,height}:{width:height,height:width};}

type PlanningUnit=VoiceResult['segments'][number]&{alignment?:'phrase';sourceGroup?:string;holdLastFrame?:true};
/** Keep measured phrase times and their own footage together. Legacy turns
 * retain their earlier allocation until a reviewed phrase map is available. */
function planningUnits(voice:VoiceResult):PlanningUnit[]{
 const units:PlanningUnit[]=[],tolerance=1/48000;
 if(voice.segments.some(segment=>segment.visualBeats!==undefined)){
  let end=0;
  for(const segment of voice.segments){
   if(!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||Math.abs(segment.start-end)>tolerance||segment.end<=segment.start)throw new ProjectError('Los turnos de voz no tienen tiempos continuos. Genera de nuevo la narración antes de montar sus frases.');
   end=segment.end;
  }
  if(!Number.isFinite(voice.duration)||Math.abs(end-voice.duration)>tolerance)throw new ProjectError('Los turnos no cubren la narración completa. Genera de nuevo su alineación.');
 }
 for(const segment of voice.segments){
  const beats=segment.visualBeats;
  if(beats===undefined){units.push(segment);continue;}
  const duration=segment.end-segment.start;
  if(!Number.isFinite(segment.start)||!Number.isFinite(duration)||duration<=0||!Array.isArray(beats)||!beats.length)throw new ProjectError('Falta una alineación de frases válida. Genera de nuevo la narración con su mapa de imágenes.');
  let end=0;
  for(const beat of beats){
   if(!beat||typeof beat.text!=='string'||!beat.text.trim()||!Number.isFinite(beat.start)||!Number.isFinite(beat.end)||beat.start<0||beat.end<=beat.start||Math.abs(beat.start-end)>tolerance||beat.end>duration+tolerance)throw new ProjectError('Los tiempos de las frases tienen huecos o se solapan. Genera de nuevo la narración con su mapa de imágenes.');
   end=beat.end;
  }
  if(Math.abs(end-duration)>tolerance||normalizedSpeech(beats.map(beat=>beat.text).join(' '))!==normalizedSpeech(segment.text))throw new ProjectError('El mapa de imágenes no cubre el texto y la duración de este turno. Genera de nuevo la narración.');
  for(const [index,beat] of beats.entries()){
   if(!Array.isArray(beat.sourceRanges)||!beat.sourceRanges.length)throw new ProjectError('Faltan las imágenes asignadas a una frase. Corrige el mapa del guion y genera de nuevo la narración.');
   const ranges=mergeRanges(beat.sourceRanges);
   units.push({...segment,parentId:undefined,text:beat.text,start:segment.start+(index?beat.start:0),end:index===beats.length-1?segment.end:segment.start+beat.end,sourceStart:ranges[0].start,sourceEnd:ranges.at(-1)!.end,sourceRanges:ranges,alignment:'phrase',sourceGroup:`${segment.id}:beat-${index+1}`,...(beat.holdLastFrame?{holdLastFrame:true}:{})});
  }
 }
 return units;
}

export function makePlan(voice:VoiceResult,sourceDuration:number,settings:MontageSettings):MontagePlan{
 const units=planningUnits(voice),mapped=units.filter(unit=>unit.alignment==='phrase').length;
 const synchronization=mapped===0?'approximate':mapped===units.length?'phrase':'mixed';
 const totalFrames=Math.ceil(voice.duration*30),clips:MontageClip[]=[];let start=0;
 const counts=units.map((segment,i)=>(i===units.length-1?totalFrames:Math.round(segment.end*30))-(i?Math.round(units[i-1].end*30):0));
 const parentFrames=new Map<string,number>();for(const [i,segment] of units.entries())if(segment.parentId&&segment.kind!=='sketch')parentFrames.set(segment.parentId,(parentFrames.get(segment.parentId)??0)+counts[i]);
 type Window={start:number;end:number;frames:number};
 type Cursor={windows:Window[];budgets:number[];cursors:number[];index:number};
 const parents=new Map<string,Cursor>();
 for(const [i,segment] of units.entries()){
  const end=i===units.length-1?totalFrames:Math.round(segment.end*30),count=end-start;
  if(!Number.isFinite(count)||count<=0)throw new ProjectError(segment.alignment==='phrase'?'Una frase no llega a un fotograma de video. Revisa la alineación de la narración.':'Un párrafo no tiene una duración válida.');
  const binding=segment.alignment==='phrase'?{alignment:'phrase' as const,sourceGroup:segment.sourceGroup}:segment.parentId?{sourceGroup:segment.parentId}:{};
  const ranges=mergeRanges(segment.sourceRanges??[{start:segment.sourceStart,end:segment.sourceEnd}]);
  const windows=ranges.map(r=>({start:r.start,end:Math.min(r.end,sourceDuration-.05)})).map(r=>({...r,frames:Math.floor((r.end-r.start)*30+1e-7)}));
  if(windows.some(r=>r.frames<1))throw new ProjectError('Un intervalo citado es demasiado corto o está fuera de la película. Corrige sus referencias y genera de nuevo la narración.');
  if(segment.holdLastFrame&&segment.alignment==='phrase'){
   if(windows.length!==1)throw new ProjectError('Una acción sincronizada debe tener un fragmento visual concreto.');
   const window=windows[0],moving=segment.kind==='sketch'?0:Math.min(count,window.frames);let offset=0;
   while(offset<moving){const frames=Math.min(120,moving-offset);clips.push({id:`clip-${clips.length+1}`,paragraphId:segment.id,text:segment.text,sourceStart:window.start+offset/30,frameStart:start+offset,frames,evidenceStart:window.start,evidenceEnd:window.end,...binding});offset+=frames;}
   if(offset<count)clips.push({id:`clip-${clips.length+1}`,paragraphId:segment.id,text:segment.text,sourceStart:window.start+Math.max(0,moving-1)/30,frameStart:start+offset,frames:count-offset,evidenceStart:window.start,evidenceEnd:window.end,freeze:true,holdReason:segment.kind==='sketch'?'sketch':'short-source',...binding});
   if(clips.length>2000)throw new ProjectError('La propuesta supera 2000 cortes. Reduce la duración del guion.');
   start=end;continue;
  }
  // A presenter sketch pauses the cited picture for its measured spoken duration.
  // It consumes one source frame, without looping action or borrowing the next scene.
  if(segment.kind==='sketch'){
   if(clips.length>=2000)throw new ProjectError('La propuesta necesita más de 2000 cortes. Acorta la narración o amplía sus referencias.');
   const previous=clips.at(-1),lastFrame=previous?previous.sourceStart+(previous.freeze?0:(previous.frames-1)/30):NaN;
   const previousWindow=windows.find(w=>lastFrame>=w.start&&lastFrame+1/30<=w.end+1e-7),window=previousWindow??windows[0];
   clips.push({id:`clip-${clips.length+1}`,paragraphId:segment.id,text:segment.text,sourceStart:previousWindow?lastFrame:window.start,frameStart:start,frames:count,evidenceStart:window.start,evidenceEnd:window.end,freeze:true,...(segment.alignment==='phrase'?binding:{})});
   start=end;continue;
  }
  let state=segment.parentId?parents.get(segment.parentId):undefined;
  if(state&&JSON.stringify(state.windows)!==JSON.stringify(windows))throw new ProjectError('Los turnos del mismo acontecimiento tienen referencias diferentes. Vuelve a generar la narración.');
  if(!state){
   const requested=segment.parentId?parentFrames.get(segment.parentId)!:count;
   if(requested<windows.length)throw new ProjectError('La narración es demasiado corta para mostrar todas sus referencias. Reduce la selección.');
   const total=windows.reduce((n,w)=>n+w.frames,0),shortage=requested-total;
   if(shortage>0&&settings.repetition!=='allow')throw new ProjectError(`Al ${segment.parentId?'acontecimiento':'párrafo'} ${i+1} le faltan ${(shortage/30).toFixed(2)} segundos de imágenes citadas: la voz necesita ${(requested/30).toFixed(2)} s y hay ${(total/30).toFixed(2)} s disponibles. Acorta el texto o añade evidencia pertinente. También puedes activar «Permitir repetir imágenes» y revisar el resultado.`);
   // Allocate every cited interval once across the parent event, rather than
   // restarting its images for each narrator's reply. Legacy paragraphs retain
   // their independent allocation. Repetition still needs an explicit option.
   const repeating=shortage>0,budgets=windows.map(w=>Math.min(repeating?Infinity:w.frames,1+Math.floor((requested-windows.length)*w.frames/total)));
   let remainder=requested-budgets.reduce((a,b)=>a+b,0);for(let n=0;remainder>0;n++){const index=n%budgets.length;if(repeating||budgets[index]<windows[index].frames){budgets[index]++;remainder--;}}
   state={windows,budgets,cursors:windows.map(()=>0),index:0};if(segment.parentId)parents.set(segment.parentId,state);
  }
  let offset=0;
  while(offset<count){
   const index=state.index,window=state.windows[index];
   if(!window)throw new ProjectError('Los turnos no caben en los intervalos citados. Acorta el texto o amplía sus referencias.');
   const cursor=state.cursors[index],frames=Math.min(120,count-offset,state.budgets[index],window.frames-cursor);
   if(clips.length>=2000)throw new ProjectError('La propuesta necesita más de 2000 cortes. Acorta la narración o amplía sus referencias.');
   clips.push({id:`clip-${clips.length+1}`,paragraphId:segment.id,text:segment.text,sourceStart:window.start+cursor/30,frameStart:start+offset,frames,evidenceStart:window.start,evidenceEnd:window.end,...binding});
   state.cursors[index]=(cursor+frames)%window.frames;state.budgets[index]-=frames;offset+=frames;if(!state.budgets[index])state.index++;
  }
  start=end;
 }
 if(!clips.length||totalFrames<=0||start!==totalFrames)throw new ProjectError('La narración no contiene una línea de tiempo válida.');return {version:1,revision:randomUUID(),voiceRunId:voice.runId,createdAt:new Date().toISOString(),reviewedAt:null,settings:{...settings,repetition:settings.repetition??'reject'},clips,duration:voice.duration,totalFrames,synchronization};
}

export function validatePlan(plan:MontagePlan,sourceDuration:number){let frames=0;for(const c of plan.clips){if(!Number.isInteger(c.frames)||c.frames<1||c.frameStart!==frames||!Number.isFinite(c.sourceStart)||c.sourceStart<0||c.sourceStart+(c.freeze?1:c.frames)/30>sourceDuration-.04)throw new ProjectError('Un corte está fuera de la película o la línea de tiempo tiene huecos.');if(c.alignment==='phrase'&&(!Number.isFinite(c.evidenceStart)||!Number.isFinite(c.evidenceEnd)||c.sourceStart<c.evidenceStart-1e-7||c.sourceStart+(c.freeze?1:c.frames)/30>c.evidenceEnd+1e-7))throw new ProjectError('Este corte saldría de las imágenes asignadas a su frase. Corrige el mapa del guion e importa su versión revisada para elegir otra escena.');frames+=c.frames;}if(frames!==plan.totalFrames||Math.abs(frames/30-plan.duration)>1/30+.00001)throw new ProjectError('Los cortes no cubren la duración de la narración.');}
export function videoFilter(settings:MontageSettings){const {width,height}=dimensions(settings);return settings.fit==='contain'?`fps=30,scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:out_range=tv,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`:`fps=30,scale=${width}:${height}:force_original_aspect_ratio=increase:force_divisible_by=2:out_range=tv,crop=${width}:${height},setsar=1`;}
export class Montage {
 private active:{id:string;controller:AbortController;job:StoryJob}|null=null;
 private locked=false;
 private terminalFailures=new Map<string,StoryJob>();
 constructor(private engine:Engine,private projects:Projects,private voices:Voices,private semantic?:Synchronization){}
 shutdown(){this.active?.controller.abort();}
 private enter(){if(this.locked||this.active)throw new ProjectError('Espera a que termine la operación de montaje.',409);this.locked=true;}
 private async read<T>(id:string,file:string):Promise<T|null>{try{return JSON.parse(await serializedFileAccess(path.join(this.projects.folder(id),file),()=>readFile(path.join(this.projects.folder(id),file),'utf8')));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw new ProjectError('No se pudo leer el montaje guardado.',500);}}
 private async write(id:string,file:string,data:unknown){const dest=path.join(this.projects.folder(id),file),tmp=dest+'.'+randomUUID()+'.tmp';return serializedFileAccess(dest,async()=>{try{await writeFile(tmp,JSON.stringify(data,null,2));await replaceFile(tmp,dest);}finally{await rm(tmp,{force:true});}});}
 async state(id:string):Promise<MontageState>{
  const p=await this.projects.get(id),activeAtRead=this.active?.id===id?this.active:null;
  const [voice,plan,result,saved]=await Promise.all([this.voices.state(id),this.read<MontagePlan>(id,'montage-plan.json'),this.read<MontageResult>(id,'montage-result.json'),this.read<StoryJob>(id,'montage-job.json')]);
  if(activeAtRead&&this.active!==activeAtRead)return this.state(id);
  const voiceReady=!!voice.result&&!voice.stale&&voice.job.status!=='running';
  let stale=!!plan&&(!voiceReady||voice.result?.runId!==plan.voiceRunId),contentSynchronized=false;
  if(plan?.semantic&&this.semantic){
   const semantic=await this.semantic.state(id);
   contentSynchronized=!semantic.stale&&!!semantic.result?.reviewedAt&&semantic.result.revision===plan.semantic.revision&&semantic.result.voiceRunId===plan.voiceRunId&&!this.semantic.isRunning();
   stale=stale||!contentSynchronized;
  }
  const active=this.active?.id===id?this.active:null;
  // Completion can occur during the semantic-map await as well as the reads.
  // Re-read the committed job/result instead of labelling an old snapshot interrupted.
  if(activeAtRead!==active)return this.state(id);
  let job=active?{...active.job}:this.terminalFailures.get(id)||saved||{status:'idle',progress:0,message:'Prepara los cortes después de generar la narración.'};
  if(job.status==='running'&&!active)job={...job,status:'interrupted',message:'El montaje se interrumpió. El último video terminado se conserva.'};
  return {plan,result,job,stale,resultStale:!!result&&(stale||result.planRevision!==plan?.revision||result.voiceRunId!==voice.result?.runId),voiceReady,sourceDuration:p.duration,contentSynchronized};
 }

 async prepare(id:string,settings:MontageSettings){this.enter();try{const p=await this.projects.get(id),voice=await this.voices.state(id);if(!voice.result||voice.stale||voice.job.status==='running')throw new ProjectError('Primero genera una narración actualizada.',409);const plan=makePlan(voice.result,p.duration,settings);const analysis=await this.read<AnalysisResult>(id,'analysis.json');if(analysis){for(const clip of plan.clips){if(clip.freeze||clip.sourceGroup)continue;const candidates=shotCandidates(analysis.shots,analysis.transcript,clip.evidenceStart,clip.evidenceEnd,clip.frames/30,p.duration,clip.sourceStart);const previous=(plan.settings.repetition==='allow'?plan.clips.slice(0,plan.clips.indexOf(clip)):plan.clips.filter(c=>c.id!==clip.id)).filter(c=>c.paragraphId===clip.paragraphId);const choice=candidates.find(c=>c.withinEvidence&&!previous.some(pr=>c.sourceStart<pr.sourceStart+pr.frames/30-1e-7&&c.sourceEnd>pr.sourceStart+1e-7));if(choice)clip.sourceStart=choice.sourceStart;}}validatePlan(plan,p.duration);await this.write(id,'montage-plan.json',plan);return plan;}finally{this.locked=false;}}
 async prepareSemantic(id:string,settings:MontageSettings){this.enter();try{
  if(!this.semantic)throw new ProjectError('La sincronización de escenas no está disponible.',409);
  const p=await this.projects.get(id),{voice,result}=await this.semantic.approvedVoiceMap(id),plan=makePlan(voice,p.duration,settings);
  plan.synchronization='semantic';plan.semantic={revision:result.revision,analysisHash:result.analysisHash,storyStart:result.storyStart,storyEnd:result.storyEnd};
  validatePlan(plan,p.duration);await this.write(id,'montage-plan.json',plan);return plan;
 }finally{this.locked=false;}}
 async candidates(id:string,clipId:string){const state=await this.state(id);if(!state.plan||state.stale)throw new ProjectError('Actualiza el montaje antes de comparar planos.',409);const clip=state.plan.clips.find(c=>c.id===clipId);if(!clip)throw new ProjectError('Corte no encontrado.',404);const analysis=await this.read<AnalysisResult>(id,'analysis.json');return {revision:state.plan.revision,candidates:analysis&&!clip.freeze?shotCandidates(analysis.shots,analysis.transcript,clip.evidenceStart,clip.evidenceEnd,clip.frames/30,state.sourceDuration):[]};}
 async edit(id:string,clipId:string,revision:string,sourceStart:number){this.enter();try{const state=await this.state(id),plan=state.plan;if(!plan||state.stale||plan.revision!==revision)throw new ProjectError('El montaje cambió. Actualiza la vista.',409);const clip=plan.clips.find(c=>c.id===clipId);if(!clip)throw new ProjectError('Corte no encontrado.',404);remember(plan);clip.sourceStart=sourceStart;validatePlan(plan,state.sourceDuration);plan.reviewedAt=null;plan.revision=randomUUID();await this.write(id,'montage-plan.json',plan);return plan;}finally{this.locked=false;}}
 async setCaptions(id:string,revision:string,captions:'off'|'standard'|'large'){this.enter();try{const state=await this.state(id);if(!state.plan||state.stale||state.plan.revision!==revision)throw new ProjectError('El montaje cambió. Actualiza la vista.',409);remember(state.plan);state.plan.settings.captions=captions;state.plan.reviewedAt=null;state.plan.revision=randomUUID();await this.write(id,'montage-plan.json',state.plan);return state.plan;}finally{this.locked=false;}}
 async split(id:string,clipId:string,revision:string,frames:number){this.enter();try{const state=await this.state(id),plan=state.plan;if(!plan||state.stale||plan.revision!==revision)throw new ProjectError('El montaje cambió. Actualiza la vista.',409);const index=plan.clips.findIndex(c=>c.id===clipId),clip=plan.clips[index];if(!clip)throw new ProjectError('Corte no encontrado.',404);if(!Number.isInteger(frames)||frames<1||frames>=clip.frames)throw new ProjectError('La división debe quedar dentro del corte.');if(plan.clips.length>=2000)throw new ProjectError('El montaje alcanzó el límite de 2000 cortes.');remember(plan);plan.clips.splice(index,1,{...clip,frames},{...clip,id:'clip-'+randomUUID(),sourceStart:clip.sourceStart+(clip.freeze?0:frames/30),frameStart:clip.frameStart+frames,frames:clip.frames-frames});validatePlan(plan,state.sourceDuration);plan.reviewedAt=null;plan.revision=randomUUID();await this.write(id,'montage-plan.json',plan);return plan;}finally{this.locked=false;}}
 async undo(id:string,revision:string){this.enter();try{const state=await this.state(id),plan=state.plan;if(!plan||state.stale||plan.revision!==revision)throw new ProjectError('El montaje cambió. Actualiza la vista.',409);const previous=plan.undo?.pop();if(!previous)throw new ProjectError('No hay cambios para deshacer.',409);plan.clips=previous.clips;plan.settings=previous.settings;validatePlan(plan,state.sourceDuration);plan.reviewedAt=null;plan.revision=randomUUID();await this.write(id,'montage-plan.json',plan);return plan;}finally{this.locked=false;}}
 async review(id:string,revision:string){this.enter();try{const state=await this.state(id),plan=state.plan;if(!plan||state.stale||plan.revision!==revision)throw new ProjectError('Los cortes están desactualizados. Vuelve a prepararlos.',409);validatePlan(plan,state.sourceDuration);plan.reviewedAt=new Date().toISOString();plan.revision=randomUUID();await this.write(id,'montage-plan.json',plan);return plan;}finally{this.locked=false;}}
 async start(id:string,revision:string){this.enter();try{const state=await this.state(id),plan=state.plan;if(!plan||state.stale||!plan.reviewedAt||plan.revision!==revision)throw new ProjectError('Primero revisa los cortes de la versión actual.',409);validatePlan(plan,state.sourceDuration);const active={id,controller:new AbortController(),job:{status:'running',progress:0,message:'Preparando exportación local…'} as StoryJob};this.active=active;try{await this.write(id,'montage-job.json',active.job);this.terminalFailures.delete(id);}catch(e){this.active=null;throw e;}void this.run(active,plan);return {job:{...active.job}};}finally{this.locked=false;}}
 async cancel(id:string){await this.projects.get(id);if(this.active?.id!==id)throw new ProjectError('No hay un montaje activo.',409);this.active.controller.abort();return {message:'Cancelación solicitada.'};}
 private async run(active:NonNullable<Montage['active']>,plan:MontagePlan){const runId=randomUUID(),folder=this.projects.folder(active.id),tmp=path.join(folder,'.montage-'+runId),signal=active.controller.signal;let committed=false;let terminal:StoryJob;let reusedClips=0,renderedClips=0;const cache=path.join(folder,'render-cache');
 try{await mkdir(tmp);const settings=await this.engine.settings(),disk=await statfs(folder);const gb=plan.settings.resolution==='2160'?8:plan.settings.resolution==='1080'?3:2;if(disk.bavail*disk.bsize<gb*1024**3)throw Error(`Libera al menos ${gb} GB para esta resolución.`);const source=await this.projects.media(active.id),audio=await this.voices.media(active.id,plan.voiceRunId);await copyFile(audio,path.join(tmp,'voice.wav'));
 const signature=await sourceSignature(source),encoder=await command(settings.ffmpegPath,['-version'],signal);const {width,height}=dimensions(plan.settings);const verify=async(file:string,frames:number)=>{const probe=JSON.parse(await command(settings.ffprobePath,['-v','error','-select_streams','v:0','-show_entries','stream=nb_frames,width,height,codec_name,pix_fmt,avg_frame_rate,time_base,has_b_frames','-of','json',file],signal));const v=probe.streams?.[0];return Number(v?.nb_frames)===frames&&v.width===width&&v.height===height&&v.codec_name==='h264'&&v.pix_fmt==='yuv420p'&&v.avg_frame_rate==='30/1'&&v.time_base==='1/15360'&&v.has_b_frames===0;};const burn=!!plan.settings.captions&&plan.settings.captions!=='off';
 if(burn){const filters=await command(settings.ffmpegPath,['-hide_banner','-filters'],signal);if(!/\bass\s+V->V/.test(filters))throw Error('Este FFmpeg no incluye subtítulos ASS. Usa una compilación con libass o exporta sin subtítulos.');const voice=await this.voices.state(active.id);if(!voice.result||voice.stale||voice.result.runId!==plan.voiceRunId)throw Error('Cambió la narración. Prepara el montaje actualizado.');await writeFile(path.join(tmp,'captions.ass'),captionsAss(plan.semantic&&this.semantic?(await this.semantic.approvedVoiceMap(active.id)).voice:voice.result,plan.settings.format==='tiktok',plan.settings.captions==='large'));}
 for(const [i,clip] of plan.clips.entries()){signal.throwIfAborted();active.job={status:'running',progress:Math.floor(i/plan.clips.length*88),message:`Preparando corte ${i+1} de ${plan.clips.length}…`};await this.write(active.id,'montage-job.json',active.job);const output=path.join(tmp,`part-${i}.mp4`),key=renderKey(signature,encoder,clip,plan.settings),cached=path.join(cache,key+'.mp4');let reused=false;
 try{await access(cached);if(await verify(cached,clip.frames)){await copyFile(cached,output);await touchRender(cached);reused=true;reusedClips++;}else await rm(cached,{force:true});}catch{signal.throwIfAborted();}
 if(reused){active.job.message=`Reutilizado corte ${i+1} de ${plan.clips.length}…`;await this.write(active.id,'montage-job.json',active.job);continue;}
 // All clips use the same decode order, including a one-frame hold. Mixed
 // B-frame delays otherwise introduce DTS gaps when concatenating by copy.
 // Seek just before the frozen frame boundary; six-decimal rounding must not advance it.
 await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-ss',Math.max(0,clip.sourceStart-(clip.freeze?1e-6:0)).toFixed(6),'-protocol_whitelist','file,pipe','-i',source,'-map','0:v:0','-an','-vf',(clip.freeze?'trim=end_frame=1,loop=loop=-1:size=1:start=0,setpts=N/(30*TB),':'')+videoFilter(plan.settings),'-frames:v',String(clip.frames),'-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-color_range','tv','-bf','0','-threads','2','-video_track_timescale','15360',output],signal);
 if(!await verify(output,clip.frames))throw Error('Un corte no tiene la duración o resolución esperada. Ajusta su inicio dentro de la película.');renderedClips++;signal.throwIfAborted();await storeRender(cache,key,output).catch(()=>{});}
 active.job={status:'running',progress:90,message:'Uniendo cortes y narración…'};await this.write(active.id,'montage-job.json',active.job);await writeFile(path.join(tmp,'concat.txt'),plan.clips.map((_c,i)=>`file 'part-${i}.mp4'`).join('\n'));await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','concat.txt','-i','voice.wav','-map','0:v:0','-map','1:a:0',...(burn?['-vf','ass=captions.ass','-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-threads','2']:['-c:v','copy']),'-c:a','aac','-b:a','192k','-t',String(plan.duration),'-movflags','+faststart','final.mp4'],signal,'',tmp);
 const probe=JSON.parse(await command(settings.ffprobePath,['-v','error','-show_entries','format=duration:stream=codec_type,width,height,duration,nb_frames,avg_frame_rate','-of','json',path.join(tmp,'final.mp4')],signal));const duration=Number(probe.format?.duration),video=probe.streams?.find((s:{codec_type:string})=>s.codec_type==='video'),sound=probe.streams?.find((s:{codec_type:string})=>s.codec_type==='audio');if(!sound||video?.width!==width||video?.height!==height||Number(video?.nb_frames)!==plan.totalFrames||video?.avg_frame_rate!=='30/1'||!Number.isFinite(duration)||Math.abs(duration-plan.duration)>.08||Math.abs(Number(sound.duration)-plan.duration)>.08)throw Error('La comprobación final detectó un desajuste entre audio y video.');
 if(await sourceSignature(source)!==signature)throw Error('Cambió el archivo original durante la exportación. Vuelve a intentarlo.');const current=await this.state(active.id);if(current.stale||current.plan?.revision!==plan.revision)throw Error('La narración o los cortes cambiaron durante el montaje. Vuelve a exportar.');signal.throwIfAborted();await rename(path.join(tmp,'final.mp4'),path.join(folder,`montage-${runId}.mp4`));const result:MontageResult={runId,planRevision:plan.revision,voiceRunId:plan.voiceRunId,duration,width,height,reusedClips,renderedClips,createdAt:new Date().toISOString()};const previous=await this.read<MontageResult>(active.id,'montage-result.json');await this.write(active.id,'montage-result.json',result);committed=true;if(previous?.runId&&z.string().uuid().safeParse(previous.runId).success)await rm(path.join(folder,`montage-${previous.runId}.mp4`),{force:true}).catch(()=>{});terminal={status:'completed',progress:100,message:'MP4 terminado. Revisa que las imágenes acompañen correctamente la narración.'};
 }catch(e){terminal={...active.job,status:signal.aborted?'cancelled':'failed',message:signal.aborted?'Montaje cancelado. Se conserva el último video terminado.':(e as Error).message.slice(0,500)};}
 try{await pruneCache(cache).catch(()=>{});await rm(tmp,{recursive:true,force:true});if(!committed)await rm(path.join(folder,`montage-${runId}.mp4`),{force:true});}catch(e){terminal={...terminal,status:'failed',message:'No se pudieron limpiar los archivos temporales de montaje. '+(e as Error).message.slice(0,350)};}
 try{await this.write(active.id,'montage-job.json',terminal);}catch(e){terminal={...terminal,status:'failed',message:'No se pudo guardar el estado final del montaje. Los videos terminados se conservan. '+(e as Error).message.slice(0,300)};this.terminalFailures.set(active.id,terminal);}finally{active.job=terminal;this.active=null;}
 }
 async media(id:string,runId:string){if(!z.string().uuid().safeParse(runId).success)throw new ProjectError('Video inválido.',404);const state=await this.state(id);if(state.result?.runId!==runId)throw new ProjectError('Esta exportación ya no es la actual.',404);const file=path.join(this.projects.folder(id),`montage-${runId}.mp4`);try{await access(file);}catch{throw new ProjectError('El archivo exportado no está disponible.',404);}return file;}
}
