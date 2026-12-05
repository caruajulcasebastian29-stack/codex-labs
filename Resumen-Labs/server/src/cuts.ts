import {randomUUID,createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rm,stat,statfs} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {replaceFile} from './atomic-files';
import {ProjectError,type Projects} from './projects';
import type {Engine} from './engine';
import type {Analysis} from './analysis';
import {fingerprint} from './story';
import {command} from './voices';
import {hashRenderFile,sourceContentHash,sourceSignature} from './render-cache';
import type {EditingChapter,EditingScript} from '../../shared/src/script-editing';
import {referenceIsCurrent,type DialogueReference} from './timed-source';
import {selectCuts,cutDialogues,type Cut} from './cut-selection';
export const CutOptions=z.object({minutes:z.number().int().min(1).max(60),start:z.number().finite().nonnegative(),end:z.number().finite().positive()}).strict();
export const CutEdit=z.object({revision:z.string().uuid(),clips:z.array(z.object({id:z.string().regex(/^cut-\d+$/),start:z.number().finite().nonnegative(),end:z.number().finite().positive()}).strict()).min(1).max(100),narration:z.string().max(100000)}).strict();
export const CutRevision=z.object({revision:z.string().uuid()}).strict();
type TimedOrigin={media:string;references:DialogueReference[]};
type ScriptMatch=Pick<Cut,'start'|'end'|'reason'|'transition'|'sourceAudio'>&{unitId:string;verification:'model'|'dialogue'|'time';reference?:DialogueReference};
type Plan={timedOrigin?:TimedOrigin;revision:string;source:string;clips:Cut[];narration:string;reviewed:boolean;mode?:'script';dialogueTiming?:boolean;scriptRevision?:string;chapter?:EditingChapter};
type Job={status:string;progress:number;message:string};
type Result={revision:string;runId:string;duration:number};
const fps=30;
export function frameCounts(clips:Cut[]){
 let ideal=0,previous=0;
 return clips.map(clip=>{
  ideal+=(clip.end-clip.start)*fps;
  const end=Math.max(previous+1,Math.round(ideal));
  const count=end-previous;
  previous=end;
  return count;
 });
}
export class Cuts{
 private active:{id:string;controller:AbortController;job:Job}|null=null;private locked=false;private terminalFallback=new Map<string,Job>();
 constructor(private engine:Engine,private projects:Projects,private analysis:Analysis){}
 isRunning(){return this.locked||!!this.active;}
 shutdown(){this.active?.controller.abort();}
 private file(id:string,name:string){return path.join(this.projects.folder(id),name);}
 private async read<T>(id:string,name:string):Promise<T|null>{try{return JSON.parse(await readFile(this.file(id,name),'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async write(id:string,name:string,value:unknown){const dest=this.file(id,name),tmp=dest+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(value));await replaceFile(tmp,dest);}finally{await rm(tmp,{force:true});}}
 private async archive(id:string){const old=await this.read<Plan>(id,'cuts-plan.json');if(old){const dir=this.file(id,'cuts-history');await mkdir(dir,{recursive:true});await writeFile(path.join(dir,old.revision+'.json'),JSON.stringify(old));}}
 private async source(id:string){const p=await this.projects.get(id),a=await this.analysis.state(id);if(!a.result||a.job.status==='running')throw new ProjectError('Prepara los planos y diálogos antes de elegir cortes.',409);return {project:p,analysis:a.result,key:fingerprint(a.result)+':'+await sourceSignature(await this.projects.media(id)),imageKey:createHash('sha256').update(JSON.stringify({media:await sourceSignature(await this.projects.media(id)),shots:a.result.shots})).digest('hex')};}
 async state(id:string):Promise<{plan:Plan|null;result:Result|null;stale:boolean;resultStale:boolean;resultIssue?:string;job:Job}>{
  await this.projects.get(id);
  const activeAtRead=this.active?.id===id?this.active:null;
  const [plan,result,saved]=await Promise.all([
   this.read<Plan>(id,'cuts-plan.json'),this.read<Result>(id,'cuts-export.json'),this.read<Job>(id,'cuts-job.json')
  ]);
  let stale=false,resultIssue:string|undefined;
  if(plan)try{stale=!(await this.isCurrent(id,plan,await this.source(id)));}catch{stale=true;}
  if(result&&plan&&!stale&&result.revision===plan.revision){
   const expectedDuration=frameCounts(plan.clips).reduce((total,count)=>total+count,0)/fps;
   if(result.runId!==plan.revision||!z.string().uuid().safeParse(result.runId).success){
    resultIssue='La exportación guardada no corresponde a este plan. Vuelve a exportar los cortes.';
   }else if(!Number.isFinite(result.duration)||Math.abs(result.duration-expectedDuration)>1e-7){
    resultIssue='Los cortes guardados pertenecen a otra versión del montaje. Vuelve a exportarlos para usar el montaje actual.';
   }else{
    const pathToVideo=this.file(id,'cuts-render-'+plan.revision+'/summary.mp4');
    const output=await stat(pathToVideo).catch(()=>null);
    if(!output?.isFile()||output.size===0)resultIssue='Falta el archivo de cortes sin audio. Vuelve a exportar los cortes.';
   }
  }
  if(activeAtRead!==(this.active?.id===id?this.active:null))return this.state(id);
  let job=activeAtRead?.job??this.terminalFallback.get(id)??saved??{status:'idle',progress:0,message:''};
  if(job.status==='running'&&this.active?.id!==id)job={...job,status:'interrupted',message:'La exportación se interrumpió. Puedes retomarla; los cortes completos se conservan.'};
  return {plan,result,stale,resultStale:stale||!!result&&(result.revision!==plan?.revision||!!resultIssue),resultIssue,job};
 }
 private async lock<T>(fn:()=>Promise<T>){if(this.isRunning())throw new ProjectError('Espera o cancela la exportación de cortes.',409);this.locked=true;try{return await fn();}finally{this.locked=false;}}
 async propose(id:string,options:z.infer<typeof CutOptions>){return this.lock(async()=>{const s=await this.source(id);if(options.end>s.project.duration||options.end<=options.start)throw new ProjectError('El final debe ser posterior al inicio y estar dentro de la película.');const plan:Plan={revision:randomUUID(),source:s.key,clips:selectCuts(s.analysis,s.project.duration,options.minutes*60,options.start,options.end),narration:'',reviewed:false};await this.archive(id);await this.write(id,'cuts-plan.json',plan);return this.state(id);});}
 async fromScript(id:string,script:EditingScript,matches:ScriptMatch[],chapter?:EditingChapter,timedMedia?:string){
  return this.lock(async()=>{
   const source=await this.source(id);
   if(matches.length!==script.units.length||new Set(matches.map(m=>m.unitId)).size!==matches.length)throw new ProjectError('Faltan escenas del guion.',409);
   const byUnit=new Map(matches.map(match=>[match.unitId,match]));
   const clips=script.units.map((unit,i)=>{
    const match=byUnit.get(unit.id);
    if(!match||!['model','dialogue','time'].includes(match.verification)||match.verification==='time'&&!timedMedia||
       match.start<0||match.end<=match.start||match.end>source.project.duration)throw new ProjectError('Una escena no tiene comprobación válida.');
    const {start,end,reason,transition,sourceAudio}=match;
    return {id:'cut-'+(i+1),start,end,reason,...(transition?{transition}:{}),...(sourceAudio!==undefined?{sourceAudio}:{})};
   });
   const dialogueTiming=matches.some(match=>match.verification==='dialogue');
   const timedOrigin=timedMedia?{media:timedMedia,references:matches.flatMap(match=>match.reference?[match.reference]:[])}:undefined;
   const plan:Plan={revision:randomUUID(),source:timedMedia??(dialogueTiming?source.key:source.imageKey),
    ...(dialogueTiming?{dialogueTiming:true}:{}),timedOrigin,clips,narration:script.units.map(u=>u.text).join('\n\n'),
    reviewed:true,mode:'script',scriptRevision:script.revision,...(chapter?{chapter}:{})};
   if(!await this.isCurrent(id,plan,source))throw new ProjectError('Cambió la película o un diálogo del corte. Vuelve a revisarlo.',409);
   await this.archive(id);
   await this.write(id,'cuts-plan.json',plan);
   return this.state(id);
  });
 }
 private async isCurrent(id:string,plan:Plan,source:Awaited<ReturnType<Cuts['source']>>){
  if(plan.clips.some(clip=>clip.end>source.project.duration))return false;
  if(plan.timedOrigin){
   return plan.timedOrigin.media===await sourceContentHash(await this.projects.media(id))&&
    plan.timedOrigin.references.every(reference=>referenceIsCurrent(source.analysis.transcript,reference));
  }
  return plan.source===(plan.mode==='script'&&!plan.dialogueTiming?source.imageKey:source.key);
 }
 private async current(id:string,revision:string){
  const s=await this.source(id),plan=await this.read<Plan>(id,'cuts-plan.json');
  if(!plan||plan.revision!==revision||!await this.isCurrent(id,plan,s))throw new ProjectError('Cambió la selección o los diálogos. Actualiza la vista.',409);
  return {s,plan};
 }
 async edit(id:string,input:z.infer<typeof CutEdit>){return this.lock(async()=>{const {s,plan}=await this.current(id,input.revision);if(plan.mode==='script')throw new ProjectError('Modifica la búsqueda del guion y vuelve a comprobar la imagen antes de cambiar estos cortes.',409);await this.archive(id);const ids=new Set(plan.clips.map(c=>c.id));if(new Set(input.clips.map(c=>c.id)).size!==input.clips.length||input.clips.some((c,i)=>!ids.has(c.id)||c.end-c.start<1/30||c.end>s.project.duration||(i>0&&c.start<input.clips[i-1].end)))throw new ProjectError('Los cortes deben estar ordenados, sin repetirse ni superponerse y dentro de la película.');plan.clips=input.clips.map(c=>({...c,end:c.start+Math.floor((c.end-c.start)*30+1e-7)/30,reason:plan.clips.find(old=>old.id===c.id)!.reason}));plan.narration=input.narration;plan.reviewed=false;plan.revision=randomUUID();await this.write(id,'cuts-plan.json',plan);return this.state(id);});}
 async review(id:string,revision:string){return this.lock(async()=>{const {plan}=await this.current(id,revision);plan.reviewed=true;await this.write(id,'cuts-plan.json',plan);return this.state(id);});}
 async text(id:string){const {plan}=await this.state(id);if(!plan)throw new ProjectError('Primero prepara una selección.',409);const {s}=await this.current(id,plan.revision),lines=cutDialogues(plan.clips,s.analysis.transcript,frameCounts(plan.clips).map(frames=>frames/fps));return {schemaVersion:1,projectId:id,clipTimes:'original-movie-seconds',dialogueTimes:'exported-summary-seconds',clips:plan.clips,dialogues:lines,narration:plan.narration,prompt:'Escribe un guion narrado en español, por corte, siguiendo únicamente estos diálogos y tiempos. No inventes acciones, nombres ni hechos que el material no demuestra. Marca lo que necesite revisar en la película. Incluye un gancho basado en el material y conserva la continuidad. Devuelve el guion separado de los diálogos originales.\n\n'+plan.clips.map(c=>`[${c.id} | película ${c.start.toFixed(2)}–${c.end.toFixed(2)} s]\n`+lines.filter(l=>l.cutId===c.id).map(l=>(l.partial?'[Diálogo cortado: revisar] ':'')+l.text).join('\n')).join('\n\n')};}
 async cancel(id:string){if(this.active?.id===id)this.active.controller.abort();return {cancelled:true};}
 async render(id:string,revision:string){return this.lock(async()=>{const {plan}=await this.current(id,revision);if(!plan.reviewed)throw new ProjectError('Revisa los cortes antes de exportar.',409);const job={status:'running',progress:0,message:'Preparando cortes sin audio de la película…'},active={id,controller:new AbortController(),job};await this.write(id,'cuts-job.json',job);this.active=active;this.terminalFallback.delete(id);void this.export(active,plan);return {job};});}
 private async export(active:NonNullable<Cuts['active']>,plan:Plan){
  const {id,controller}=active,signal=controller.signal;
  const folder=this.file(id,'cuts-render-'+plan.revision);
  const temporary=path.join(folder,'summary.tmp.mp4');
  let terminal:Job|undefined;
  try{
   await mkdir(folder,{recursive:true});
   const disk=await statfs(folder);
   if(disk.bavail*disk.bsize<2*1024**3)throw Error('Libera al menos 2 GB para exportar.');
   const settings=await this.engine.settings(),media=await this.projects.media(id);
   const counts=frameCounts(plan.clips),expectedFrames=counts.reduce((total,count)=>total+count,0);
   const names:string[]=[];
   let outputBytes=0;
   const probe=async (file:string,frames:number)=>{
    const value=JSON.parse(await command(settings.ffprobePath,[
     '-v','error','-show_entries','stream=codec_type,width,height,nb_frames,duration','-of','json',file
    ],signal));
    const streams=value.streams??[];
    const video=streams.find((stream:{codec_type:string})=>stream.codec_type==='video');
    return streams.length===1&&video?.width===1280&&video.height===720&&Number(video.nb_frames)===frames&&Math.abs(Number(video.duration)-frames/fps)<1/fps;
   };
   for(const [i,clip] of plan.clips.entries()){
    signal.throwIfAborted();
    await this.current(id,plan.revision);
    active.job={status:'running',progress:Math.floor(i/plan.clips.length*95),message:`Exportando corte ${i+1} de ${plan.clips.length}. Los completos se reutilizan al retomar.`};
    await this.write(id,'cuts-job.json',active.job);
    const frames=counts[i];
    const key=createHash('sha256').update(JSON.stringify({recipe:4,source:plan.source,start:clip.start,end:clip.end,frames})).digest('hex');
    const name=key+'.mp4',out=path.join(folder,name);
    names.push(name);
    let reusable=false;
    try{reusable=(await readFile(out+'.sha256','utf8'))===await hashRenderFile(out);}
    catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    if(reusable){outputBytes+=(await stat(out)).size;continue;}
    const part=path.join(folder,key+'.tmp.mp4');
    try{
     const filter='scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30:eof_action=pass,tpad=stop_mode=clone:stop_duration=0.1';
     await command(settings.ffmpegPath,[
      '-v','error','-nostdin','-y','-ss',String(clip.start),'-t',String(clip.end-clip.start),'-i',media,
      '-map','0:V:0','-an','-vf',filter,'-frames:v',String(frames),'-c:v','libx264','-preset','veryfast',
      '-crf','21','-pix_fmt','yuv420p','-threads','2','-video_track_timescale','90000',part
     ],signal);
     if(!await probe(part,frames))throw Error(`No se pudo verificar el corte ${i+1} (${clip.start.toFixed(2)}–${clip.end.toFixed(2)} s).`);
     signal.throwIfAborted();
     await replaceFile(part,out);
     await writeFile(out+'.sha256',await hashRenderFile(out));
     outputBytes+=(await stat(out)).size;
    }finally{await rm(part,{force:true});}
   }
   const free=await statfs(folder);
   if(free.bavail*free.bsize<outputBytes+64*1024**2)throw Error('No hay espacio para unir los cortes. Libera espacio y vuelve a exportar; los cortes terminados se conservan.');
   await writeFile(path.join(folder,'join.txt'),names.map(name=>`file '${name}'`).join('\n'));
   active.job={status:'running',progress:96,message:'Uniendo los cortes sin audio original…'};
   await this.write(id,'cuts-job.json',active.job);
   await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','join.txt','-map','0:v:0','-c:v','copy','-an','-movflags','+faststart',temporary],signal,'',folder);
   signal.throwIfAborted();
   if(!await probe(temporary,expectedFrames))throw Error('El video final no contiene todos los fotogramas previstos.');
   await this.current(id,plan.revision);
   await replaceFile(temporary,path.join(folder,'summary.mp4'));
   await this.write(id,'cuts-export.json',{revision:plan.revision,runId:plan.revision,duration:expectedFrames/fps} satisfies Result);
   terminal={status:'completed',progress:100,message:'Cortes sin audio original terminados. Puedes unirlos con la narración guardada.'};
  }catch(error){
   terminal={status:signal.aborted?'cancelled':'failed',progress:active.job.progress,message:signal.aborted?'Exportación cancelada. Los cortes completos se conservan.':(error as Error).message};
  }finally{
   await rm(temporary,{force:true}).catch(()=>{});
   try{await this.write(id,'cuts-job.json',terminal??active.job);}
   catch(error){this.terminalFallback.set(id,{status:'failed',progress:active.job.progress,message:'No se pudo guardar el estado final de exportación. '+(error as Error).message});}
   finally{if(this.active===active)this.active=null;}
  }
 }
 async media(id:string,run:string){await this.projects.get(id);const result=await this.read<Result>(id,'cuts-export.json');if(!result||result.runId!==run||!z.string().uuid().safeParse(run).success)throw new ProjectError('Video no disponible.',404);return this.file(id,'cuts-render-'+run+'/summary.mp4');}
}
