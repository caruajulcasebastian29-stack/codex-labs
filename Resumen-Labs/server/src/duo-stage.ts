import {randomUUID} from 'node:crypto';
import {copyFile,lstat,mkdir,readFile,rename,rm,statfs,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {replaceFile} from './atomic-files';
import type {Engine} from './engine';
import type {Montage,MontageResult} from './montage';
import {ProjectError,type Projects} from './projects';
import {sourceSignature} from './render-cache';
import type {StoryJob} from './story';
import {command,type VoiceResult,type VoiceSegment,type Voices} from './voices';

const root=fileURLToPath(new URL('../..',import.meta.url));
const MAX_DURATION=15*60;
const pngSize=(data:Buffer)=>{if(data.length<33||data.length>8*1024**2||data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||data.toString('ascii',12,16)!=='IHDR')throw new ProjectError('Selecciona una imagen PNG de hasta 8 MB.');const width=data.readUInt32BE(16),height=data.readUInt32BE(20);if(width<1||height<1||width>4096||height>4096)throw new ProjectError('El PNG debe medir entre 1 y 4096 píxeles por lado.');return {width,height};};
const LIMITATIONS='Avatares 2D con poses de habla, escucha y reacción dirigidas por el guion. Sin sincronía labial fonética ni articulación continua de manos.';
export const DuoStageOptions=z.object({revision:z.string().uuid().optional()}).strict();
export type DuoStageResult={version:1;runId:string;montageRunId:string;planRevision:string;voiceRunId:string;duration:number;width:number;height:number;createdAt:string;renderer:'cutout-2d';lipSync:false;assetsSignature:string};
export type DuoStageState={job:StoryJob;result:DuoStageResult|null;stale:boolean;ready:boolean;assetsReady:boolean;assetAvailability:{gato:boolean;burro:boolean};unavailableReason:string|null;limitations:string};
type Assets={gato:string;burro:string;signature:string;atlas:{gato:boolean;burro:boolean}};
type Speaker='gato'|'burro';
const number=(value:number)=>value.toFixed(5).replace(/\.?0+$/,'')||'0';
const sum=(values:string[])=>values.length?values.join('+'):'0';
const interval=(s:VoiceSegment)=>`gte(t,${number(s.start)})*lt(t,${number(s.end)})`;
// The sine envelope approaches the other corner and returns within this spoken
// turn. This moves the whole cutout; it does not pretend to articulate a rig.
const pulse=(s:VoiceSegment)=>`sin(PI*clip((t-${number(s.start)})/${number(s.end-s.start)},0,1))`;

export function stageFilter(voice:VoiceResult,width:number,height:number,atlas={gato:false,burro:false}){
 validateStageVoice(voice);
 const trailer=voice.segments.filter(segment=>segment.section==='trailer'),dialogue=voice.segments.filter(segment=>segment.section!=='trailer');
 // Only explicit trailer intervals suppress the cutouts. Preserve gaps and
 // measured boundaries, rather than guessing an opening duration or rounding it.
 const visibleOutsideTrailer=trailer.length?"'not("+sum(trailer.map(segment=>`gte(t,${segment.start})*lt(t,${segment.end})`))+")'":'1';
 const portrait=height>width,margin=Math.max(8,Math.round(width*.018)),captionMargin=Math.max(margin,Math.round(height*.15)),maxWidth=Math.round(width*(portrait?.26:.16)),maxHeight=Math.round(height*(portrait?.18:.24));
 const position=(speaker:Speaker)=>{
  const present=voice.segments.some(s=>s.speaker===speaker),own=dialogue.filter(s=>s.speaker===speaker),other=dialogue.filter(s=>s.speaker&&s.speaker!==speaker),sign=speaker==='gato'?1:-1;
  const active=sum(own.map(interval));
  const approach=sum(own.filter(s=>s.kind==='sketch').flatMap(s=>{
   const amount=({stop_spoiler:.72,hold_head:.94,step_in:.38,comfort:.2} as Record<string,number>)[s.action??''];
   return amount?[`${amount}*${pulse(s)}`]:[];
  }));
  const gesture=sum(own.filter(s=>['gesture','point','shrug'].includes(s.action??'')).map(interval));
  const jump=sum(own.filter(s=>s.action==='surprised').map(pulse));
  const laugh=sum(own.filter(s=>s.action==='laugh').map(interval));
  const duck=sum([...own.filter(s=>s.action==='duck').map(s=>`.55*${pulse(s)}`),...other.filter(s=>s.action==='hold_head'||s.action==='stop_spoiler').map(s=>`${s.action==='hold_head'?.22:.1}*${pulse(s)}`)]);
  const facepalm=sum(own.filter(s=>s.action==='facepalm').map(pulse));
  const home=speaker==='gato'?String(margin):`W-w-${margin}`;
  return {x:`clip((${home})+${sign}*(max(0,W-2*w-${margin*2}))*(${approach})+${sign}*6*sin(t*7)*(${gesture}),${margin},W-w-${margin})`,y:`H-h-${captionMargin}-${speaker==='burro'?4:1}*abs(sin(t*${speaker==='burro'?7:4}))*min(1,${active})-h*.16*(${jump})-8*abs(sin(t*12))*(${laugh})+h*(${duck})+h*.1*(${facepalm})`,visible:present?visibleOutsideTrailer:'0'};
 };
 const sprite=(speaker:Speaker)=>{
  if(!atlas[speaker])return '';
  const poses=dialogue.map(s=>{
   let pose=0;
   if(s.speaker===speaker){
    pose=({laugh:2,surprised:3,facepalm:4,point:5,gesture:5,comfort:6,shrug:7} as Record<string,number>)[s.action??'']??(s.action==='idle'?0:s.intent==='tender'?6:1);
   }else if(s.kind==='sketch')pose=s.intent==='sarcastic'?7:s.intent==='excited'?3:0;
   return pose?`${pose}*${interval(s)}`:'';
  }).filter(Boolean);
  const index=sum(poses);
  return `crop=w=iw/4:h=ih/2:x='mod(${index},4)*iw/4':y='floor((${index})/4)*ih/2',`;
 };
 const gato=position('gato'),burro=position('burro');
 return `[1:v]format=rgba,${sprite('gato')}scale=${maxWidth}:${maxHeight}:force_original_aspect_ratio=decrease,setsar=1[gato];\n[2:v]format=rgba,${sprite('burro')}scale=${maxWidth}:${maxHeight}:force_original_aspect_ratio=decrease,setsar=1[burro];\n[0:v][gato]overlay=x='${gato.x}':y='${gato.y}':enable=${gato.visible}:eval=frame:shortest=1[withgato];\n[withgato][burro]overlay=x='${burro.x}':y='${burro.y}':enable=${burro.visible}:eval=frame:shortest=1,format=yuv420p[out]`;
}

function validateStageVoice(voice:VoiceResult){
 if(!Number.isFinite(voice.duration)||voice.duration<=0||voice.duration>MAX_DURATION||!voice.segments.length||voice.segments.length>480)throw new ProjectError('La escena admite hasta 15 minutos y 480 turnos de narración.');
 let end=0;
 for(const s of voice.segments){
  if(!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<end-1/48000||s.end<=s.start||s.end>voice.duration+1/48000||(s.section!=='trailer'&&!s.speaker)||(s.speaker!==undefined&&!['gato','burro'].includes(s.speaker)))throw new ProjectError('Genera una narración por turnos de Max y Rex con tiempos válidos.',409);
  end=s.end;
 }
 if(Math.abs(end-voice.duration)>1/48000)throw new ProjectError('Los turnos no cubren el final de la narración.',409);
}

export class DuoStage {
 private active:{id:string;controller:AbortController;job:StoryJob}|null=null;
 private starting=false;
 private terminalFailures=new Map<string,StoryJob>();
 constructor(private engine:Engine,private projects:Projects,private voices:Voices,private montage:Montage,private assetDirectory?:string){}
 shutdown(){this.active?.controller.abort();}
 isRunning(){return !!this.active||this.starting;}
 private async read<T>(id:string,name:string):Promise<T|null>{try{return JSON.parse(await readFile(path.join(this.projects.folder(id),name),'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw new ProjectError('No se pudo leer la escena guardada.',500);}}
 private async write(id:string,name:string,data:unknown){const dest=path.join(this.projects.folder(id),name),tmp=dest+'.'+randomUUID()+'.tmp';try{await writeFile(tmp,JSON.stringify(data,null,2));await replaceFile(tmp,dest);}finally{await rm(tmp,{force:true});}}
 private async resolveAsset(id:string,speaker:Speaker):Promise<string|null>{
  const directories=[path.join(this.projects.folder(id),'duo-assets'),...(this.assetDirectory?[this.assetDirectory]:[path.join(root,'dist','duo'),path.join(root,'client','public','duo')])];
  for(const directory of directories){
   try{const file=path.join(directory,speaker+'.png'),item=await lstat(file);if(!item.isFile()||item.isSymbolicLink()||item.size>8*1024**2)continue;pngSize(await readFile(file));return file;}catch{/* A missing or invalid optional asset must not break saved projects. */}
  }
  return null;
 }
 private async assets(id:string,voice?:VoiceResult|null):Promise<Assets|null>{
  const [gato,burro]=await Promise.all([this.resolveAsset(id,'gato'),this.resolveAsset(id,'burro')]);
  const spoken=voice?.segments.flatMap(s=>s.speaker?[s.speaker]:[])||[],used=new Set<Speaker>(spoken.length?spoken:['gato','burro']);
  if(used.has('gato')&&!gato||used.has('burro')&&!burro)return null;
  const atlasFile=async(file:string|null)=>{
   if(!file||path.dirname(file)===path.join(this.projects.folder(id),'duo-assets'))return null;
   const candidate=file.replace(/\.png$/,'-atlas.png');
   try{const item=await lstat(candidate);if(!item.isFile()||item.isSymbolicLink())return null;const size=pngSize(await readFile(candidate));return size.width%4===0&&size.height%2===0?candidate:null;}catch{return null;}
  };
  const [gatoAtlas,burroAtlas]=await Promise.all([atlasFile(gato),atlasFile(burro)]);
  const effective={gato:(gatoAtlas||gato||burro)!,burro:(burroAtlas||burro||gato)!},atlas={gato:!!gatoAtlas,burro:!!burroAtlas};
  const signatures=await Promise.all([...used].sort().map(async speaker=>[speaker,await sourceSignature(effective[speaker]),atlas[speaker]]));
  const trailerRanges=voice?.segments.filter(segment=>segment.section==='trailer').map(({start,end})=>({start,end}))??[];
  return {...effective,atlas,signature:JSON.stringify({renderer:'directed-poses-v1',...(trailerRanges.length?{trailerRanges}:{}),signatures})};
 }
 async assetMedia(id:string,speaker:string){
  await this.projects.get(id);if(speaker!=='gato'&&speaker!=='burro')throw new ProjectError('Personaje inválido.',404);
  const file=await this.resolveAsset(id,speaker);if(!file)throw new ProjectError('Todavía no se ha añadido la imagen de este personaje.',404);return file;
 }
 async importAsset(id:string,speaker:string,bytes:Buffer){
  if(this.isRunning())throw new ProjectError('Espera a que termine la escena antes de cambiar sus imágenes.',409);
  await this.projects.get(id);if(speaker!=='gato'&&speaker!=='burro')throw new ProjectError('Selecciona Max o Rex.');pngSize(bytes);
  const folder=path.join(this.projects.folder(id),'duo-assets');await mkdir(folder,{recursive:true});
  const destination=path.join(folder,speaker+'.png'),temporary=path.join(folder,'.import-'+randomUUID()+'.png');
  try{
   await writeFile(temporary,bytes,{flag:'wx'});const settings=await this.engine.settings();
   await command(settings.ffmpegPath,['-v','error','-nostdin','-i',temporary,'-frames:v','1','-f','null','-'],new AbortController().signal,'',undefined,15000);
   try{const previous=await lstat(destination);if(!previous.isFile()||previous.isSymbolicLink())throw new ProjectError('La imagen anterior no es un archivo normal y se ha conservado.');const backup=path.join(folder,'history');await mkdir(backup,{recursive:true});await copyFile(destination,path.join(backup,speaker+'-'+randomUUID()+'.png'));}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
   await replaceFile(temporary,destination);
  }finally{await rm(temporary,{force:true});}
  return this.state(id);
 }
 async state(id:string):Promise<DuoStageState>{
  await this.projects.get(id);const activeAtRead=this.active?.id===id?this.active:null;
  const [voice,montage,result,saved]=await Promise.all([this.voices.state(id),this.montage.state(id),this.read<DuoStageResult>(id,'duo-stage-result.json'),this.read<StoryJob>(id,'duo-stage-job.json')]);
  const [assets,gato,burro]=await Promise.all([this.assets(id,voice.result),this.resolveAsset(id,'gato'),this.resolveAsset(id,'burro')]);
  if(activeAtRead&&activeAtRead!==this.active)return this.state(id);
  let reason:string|null=null;
  if(!voice.result||voice.stale||voice.job.status==='running')reason='Genera primero una narración por turnos actualizada.';
  else try{validateStageVoice(voice.result);}catch(e){reason=(e as Error).message;}
  if(!reason&&!assets)reason='Añade un PNG de cada personaje que habla en el guion desde estos botones. Las imágenes anteriores se conservan.';
  if(!reason&&(!montage.result||!montage.plan||montage.stale||montage.resultStale||montage.job.status==='running'||montage.result.voiceRunId!==voice.result!.runId||montage.plan.voiceRunId!==voice.result!.runId||montage.result.planRevision!==montage.plan.revision))reason='Exporta primero el montaje actualizado y revisado.';
  let job:StoryJob=this.active?.id===id?{...this.active.job}:this.terminalFailures.get(id)||saved||{status:'idle',progress:0,message:'Añade los personajes al montaje terminado de forma opcional.'};
  if(job.status==='running'&&this.active?.id!==id)job={...job,status:'interrupted',message:'La escena se interrumpió. Se conserva el último video terminado.'};
  const stale=!!result&&(!!reason||result.voiceRunId!==voice.result?.runId||result.montageRunId!==montage.result?.runId||result.planRevision!==montage.plan?.revision||result.assetsSignature!==assets?.signature);
  return {job,result,stale,ready:!reason,assetsReady:!!assets,assetAvailability:{gato:!!gato,burro:!!burro},unavailableReason:reason,limitations:LIMITATIONS};
 }
 async start(id:string,input:z.input<typeof DuoStageOptions>={}){
  if(this.starting||this.active)throw new ProjectError('Ya hay una escena con personajes en proceso.',409);
  this.starting=true;
  try{
   const options=DuoStageOptions.parse(input),state=await this.state(id);
   if(!state.ready)throw new ProjectError(state.unavailableReason||'La escena no está preparada.',409);
   const [voice,montage]=await Promise.all([this.voices.state(id),this.montage.state(id)]),assets=await this.assets(id,voice.result);
   if(!voice.result||voice.stale||!montage.result||!montage.plan||montage.stale||montage.resultStale||!assets||montage.plan.voiceRunId!==voice.result.runId||montage.result.voiceRunId!==voice.result.runId||montage.result.planRevision!==montage.plan.revision||options.revision&&options.revision!==montage.plan.revision)throw new ProjectError('El montaje cambió. Actualiza la vista antes de generar la escena.',409);
   validateStageVoice(voice.result);
   const active={id,controller:new AbortController(),job:{status:'running',progress:0,message:'Preparando personajes 2D…'} as StoryJob};this.active=active;
   try{await this.write(id,'duo-stage-job.json',active.job);this.terminalFailures.delete(id);}catch(e){this.active=null;throw e;}
   void this.run(active,structuredClone(voice.result),structuredClone(montage.result),assets);
   return {job:{...active.job}};
  }finally{this.starting=false;}
 }
 async cancel(id:string){await this.projects.get(id);if(this.active?.id!==id)throw new ProjectError('No hay una escena activa.',409);this.active.controller.abort();return {message:'Cancelación de escena solicitada.'};}
 private async run(active:NonNullable<DuoStage['active']>,voice:VoiceResult,montage:MontageResult,assets:Assets){
  const runId=randomUUID(),folder=this.projects.folder(active.id),tmp=path.join(folder,'.duo-stage-'+runId),output=path.join(folder,`duo-stage-${runId}.mp4`),signal=active.controller.signal;
  let committed=false,terminal:StoryJob;
  const timer=setTimeout(()=>active.controller.abort(Error('La escena excedió 15 minutos de procesamiento.')),MAX_DURATION*1000);
  try{
   await mkdir(tmp);signal.throwIfAborted();
   const source=await this.montage.media(active.id,montage.runId),sourceInfo=await lstat(source),disk=await statfs(folder);
   if(!sourceInfo.isFile()||sourceInfo.isSymbolicLink())throw Error('El montaje exportado no es un archivo válido.');
   if(disk.bavail*disk.bsize<sourceInfo.size*2+256*1024**2)throw Error('Libera espacio para conservar el montaje y generar la escena con personajes.');
   await copyFile(source,path.join(tmp,'montage.mp4'));
   await copyFile(assets.gato,path.join(tmp,'gato.png'));await copyFile(assets.burro,path.join(tmp,'burro.png'));
   if((await this.assets(active.id,voice))?.signature!==assets.signature)throw Error('Cambiaron los recursos de personajes durante la preparación.');
   const settings=await this.engine.settings();
   await writeFile(path.join(tmp,'filter.txt'),stageFilter(voice,montage.width,montage.height,assets.atlas));
   active.job={status:'running',progress:15,message:'Añadiendo Max y Rex, sus turnos y acercamientos cómicos…'};await this.write(active.id,'duo-stage-job.json',active.job);
   await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-i','montage.mp4','-loop','1','-framerate','30','-i','gato.png','-loop','1','-framerate','30','-i','burro.png','-filter_complex_threads','1','-filter_complex_script','filter.txt','-map','[out]','-map','0:a:0','-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-threads','2','-c:a','copy','-t',String(voice.duration),'-movflags','+faststart','final.mp4'],signal,'',tmp,MAX_DURATION*1000);
   active.job={status:'running',progress:95,message:'Comprobando duración, imagen y audio…'};await this.write(active.id,'duo-stage-job.json',active.job);
   const probe=JSON.parse(await command(settings.ffprobePath,['-v','error','-show_entries','format=duration:stream=codec_type,width,height,duration','-of','json',path.join(tmp,'final.mp4')],signal));
   const video=probe.streams?.find((s:{codec_type:string})=>s.codec_type==='video'),audio=probe.streams?.find((s:{codec_type:string})=>s.codec_type==='audio'),duration=Number(probe.format?.duration);
   if(video?.width!==montage.width||video?.height!==montage.height||!audio||!Number.isFinite(duration)||Math.abs(duration-voice.duration)>.08||Math.abs(Number(audio.duration)-voice.duration)>.08)throw Error('La escena no conserva las dimensiones o la duración de la narración.');
   const [current,currentVoice,currentAssets]=await Promise.all([this.montage.state(active.id),this.voices.state(active.id),this.assets(active.id,voice)]);
   if(current.stale||current.resultStale||current.result?.runId!==montage.runId||current.plan?.revision!==montage.planRevision||currentVoice.stale||currentVoice.result?.runId!==voice.runId||currentAssets?.signature!==assets.signature)throw Error('La narración, el montaje o los personajes cambiaron. Vuelve a generar la escena.');
   signal.throwIfAborted();await rename(path.join(tmp,'final.mp4'),output);
   const result:DuoStageResult={version:1,runId,montageRunId:montage.runId,planRevision:montage.planRevision,voiceRunId:voice.runId,duration,width:montage.width,height:montage.height,createdAt:new Date().toISOString(),renderer:'cutout-2d',lipSync:false,assetsSignature:assets.signature};
   const previous=await this.read<DuoStageResult>(active.id,'duo-stage-result.json');await this.write(active.id,'duo-stage-result.json',result);committed=true;
   if(previous?.runId&&z.string().uuid().safeParse(previous.runId).success&&previous.runId!==runId)await rm(path.join(folder,`duo-stage-${previous.runId}.mp4`),{force:true}).catch(()=>{});
   terminal={status:'completed',progress:100,message:'Escena con personajes lista. '+LIMITATIONS};
  }catch(e){terminal={...active.job,status:signal.aborted?'cancelled':'failed',message:signal.aborted?(signal.reason instanceof Error&&signal.reason.name!=='AbortError'?signal.reason.message:'Escena cancelada. Se conserva el último video terminado.'):(e as Error).message.slice(0,500)};}
  clearTimeout(timer);
  try{await rm(tmp,{recursive:true,force:true});if(!committed)await rm(output,{force:true});}catch(e){terminal={...terminal,status:'failed',message:'No se pudieron limpiar los temporales de la escena. '+(e as Error).message.slice(0,300)};}
  try{await this.write(active.id,'duo-stage-job.json',terminal);}catch(e){terminal={...terminal,status:'failed',message:'No se pudo guardar el estado final de la escena. '+(e as Error).message.slice(0,300)};this.terminalFailures.set(active.id,terminal);}finally{active.job=terminal;if(this.active===active)this.active=null;}
 }
 async media(id:string,runId:string){
  if(!z.string().uuid().safeParse(runId).success)throw new ProjectError('Escena inválida.',404);
  const state=await this.state(id);if(state.result?.runId!==runId)throw new ProjectError('Esta escena ya no es la exportación actual.',404);
  const file=path.join(this.projects.folder(id),`duo-stage-${runId}.mp4`);try{const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink())throw Error();}catch{throw new ProjectError('No se encuentra el video de la escena.',404);}return file;
 }
}
