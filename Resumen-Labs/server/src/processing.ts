import {replaceFile} from './atomic-files';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,rm,stat,statfs} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import type {Engine} from './engine';
import {Projects,ProjectError} from './projects';
import type {Analysis} from './analysis';
import {fingerprint,type StoryBlock,type StoryResult} from './story';
import {Continuity,emptyContinuityMemory,type ContinuityMemory} from './continuity';
import {Highlights,type Highlight} from './highlights';
import type {AnalysisResult,TranscriptSegment} from '../../shared/src/types';
import {ProcessingOptions,type ProcessingBlock,type ProcessingJob,type ProcessingState} from '../../shared/src/processing';
export {ProcessingOptions} from '../../shared/src/processing';
const VERSION=2,BLOCK_SECONDS=600,CONTEXT_SECONDS=20;
const stamp=()=>new Date().toISOString();
const hash=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)??'null').digest('hex');
const idle=():ProcessingJob=>({status:'idle',phase:'idle',progress:0,message:'Confirma la configuración para procesar automáticamente la película por bloques.',blockIndex:0,totalBlocks:0,completedBlocks:0,reusedBlocks:0,updatedAt:stamp()});
type Artifacts={analysis:string|null;story:string|null};
type Entry={block:ProcessingBlock;file:string;checksum:string;stage:'analyzed'|'completed'};
type BlockData={analysis:AnalysisResult;semantic?:{blocks:StoryBlock[];memory:ContinuityMemory;summary:string};highlights?:{candidates:Highlight[];windows:number}};
type Manifest={version:2;key:string;storageKey:string;projectId:string;createdAt:string;source:string;analysisIdentity:string;modelIdentity:string|null;options:ProcessingOptions;baseline:Artifacts;published?:Artifacts;entries:Entry[];resources:{peakRssBytes:number;elapsedMs:number}};
type Publication={status:string;archive:string;baseline:Artifacts;next:Artifacts;createdAt:string;manifestKey?:string};
type WorkShot=AnalysisResult['shots'][number]&{continuesBeforeBlock?:boolean};
type Active={id:string;controller:AbortController;job:ProcessingJob;options:ProcessingOptions;blocks:ProcessingBlock[];manifest:Manifest|null;startedAt:number;highlightBaseline?:string|null;};

/** Ten minutes are work units; semantic scenes remain separate and much shorter. */
export function processingBlocks(duration:number):ProcessingBlock[]{
 if(!Number.isFinite(duration)||duration<=0)throw new ProjectError('La película no tiene una duración válida.');
 const result:ProcessingBlock[]=[];
 for(let start=0,index=0;start<duration;start+=BLOCK_SECONDS,index++)result.push({id:`work-${index+1}`,index,start,end:Math.min(duration,start+BLOCK_SECONDS),readStart:Math.max(0,start-CONTEXT_SECONDS),readEnd:Math.min(duration,start+BLOCK_SECONDS+CONTEXT_SECONDS),status:'pending'});
 return result;
}
function validSegment(s:TranscriptSegment,duration:number){return typeof s.id==='string'&&typeof s.text==='string'&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.end>s.start&&s.end<=duration&&Array.isArray(s.words)&&s.words.every(w=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.start>=Math.max(0,s.start-1.1)&&w.end<=Math.min(duration,s.end+1.1)&&w.end>=w.start);}
/** The midpoint assigns overlapping dialogue to one work unit without cutting a phrase. */
export function ownRange(source:AnalysisResult,block:ProcessingBlock,duration:number):AnalysisResult{
 if(source.transcript.some(s=>!validSegment(s,duration))||source.shots.some(s=>!Number.isFinite(s.start)||!Number.isFinite(s.end)||s.start<0||s.end<=s.start||s.end>duration))throw Error('El analizador devolvió referencias temporales inválidas. No se guardó el bloque.');
 const transcript=source.transcript.filter(s=>((s.start+s.end)/2)>=block.start&&((s.start+s.end)/2)<block.end).sort((a,b)=>a.start-b.start||a.end-b.end).map((s,i)=>({...s,id:`${block.id}-line-${i+1}`}));
 const shots=source.shots.filter(s=>s.start<block.end&&s.end>block.start).map((s,i)=>({id:`${block.id}-shot-${i+1}`,start:Math.max(block.start,s.start),end:Math.min(block.end,s.end),continuesBeforeBlock:s.start<block.start})).filter(s=>s.end>s.start);
 return {...source,shots,transcript};
}
function deduplicateTranscript(lines:TranscriptSegment[]){
 const result:TranscriptSegment[]=[],aliases=new Map<string,string>();
 for(const line of [...lines].sort((a,b)=>a.start-b.start||a.end-b.end)){
  const text=line.text.toLocaleLowerCase().replace(/\s+/g,' ').trim();
  const duplicate=result.slice(-8).find(other=>other.text.toLocaleLowerCase().replace(/\s+/g,' ').trim()===text&&Math.min(other.end,line.end)-Math.max(other.start,line.start)>Math.min(other.end-other.start,line.end-line.start)*.5);
  if(!duplicate)result.push(line);else aliases.set(line.id,duplicate.id);
 }
 return {transcript:result,aliases};
}
/** Merge only a work boundary proven to lie inside the same detected shot. */
function assembleShots(parts:AnalysisResult[]){
 const shots:AnalysisResult['shots']=[],aliases=new Map<string,string>();
 for(const part of parts)for(const shot of part.shots as WorkShot[]){
  const previous=shots.at(-1);
  if(shot.continuesBeforeBlock&&previous&&Math.abs(previous.end-shot.start)<.000001){previous.end=shot.end;aliases.set(shot.id,previous.id);}
  else shots.push({id:shot.id,start:shot.start,end:shot.end});
 }
 return {shots,aliases};
}
export class Processing {
 private active:Active|null=null;
 constructor(private engine:Engine,private projects:Projects,private analysis:Analysis,private continuity:Continuity=new Continuity(),private highlights:Highlights=new Highlights(engine,projects,analysis)){}
 isRunning(){return this.active!==null;}
 shutdown(){this.active?.controller.abort();}
 private async atomic(file:string,value:unknown){const temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(value,null,2),{mode:0o600});await replaceFile(temp,file);}finally{await rm(temp,{force:true});}}
 private file(id:string,name:string){return path.join(this.projects.folder(id),name);}
 private async read<T>(file:string):Promise<T|null>{try{return JSON.parse(await readFile(file,'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async fileDigest(id:string,name:string){try{return createHash('sha256').update(await readFile(this.file(id,name))).digest('hex');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async artifacts(id:string):Promise<Artifacts>{const digest=async(name:string)=>{try{return createHash('sha256').update(await readFile(this.file(id,name))).digest('hex');}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}};return {analysis:await digest('analysis.json'),story:await digest('story.json')};}
 private async atomicBytes(file:string,data:Buffer){const temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,data,{mode:0o600});await replaceFile(temp,file);}finally{await rm(temp,{force:true});}}
 private async recoverPublication(id:string){
  const journal=await this.read<Publication>(this.file(id,'processing-publication.json'));
  if(!journal||journal.status!=='committing')return;
  if(!/^\.processing-history[\\/]([0-9a-f-]{36})$/.test(journal.archive))throw Error('El registro de recuperación tiene una ruta inválida. No se modificaron los resultados.');
  const current=await this.artifacts(id);
  const backups:Partial<Record<keyof Artifacts,Buffer>>={};
  for(const name of ['analysis','story'] as const){
   if(current[name]!==journal.baseline[name]&&current[name]!==journal.next[name])throw Error('Hay modificaciones posteriores a un guardado interrumpido. Se conservaron; hace falta revisar la recuperación antes de reemplazar resultados.');
   if(journal.baseline[name]){const backup=await readFile(this.file(id,path.join(journal.archive,name+'.json')));if(createHash('sha256').update(backup).digest('hex')!==journal.baseline[name])throw Error('No se pudo verificar la copia de recuperación. Se conservan los archivos actuales.');backups[name]=backup;}
  }
  for(const name of ['analysis','story'] as const){if(backups[name])await this.atomicBytes(this.file(id,name+'.json'),backups[name]!);else await rm(this.file(id,name+'.json'),{force:true});}
  // A later failure can happen after `published` was persisted but before the
  // journal completed. Keep checkpoint compatibility with the restored files.
  const manifest=await this.savedManifest(id);
  if(manifest&&(!journal.manifestKey||journal.manifestKey===manifest.key)){
   manifest.published=journal.baseline;
   await this.atomic(this.file(id,'processing-cache.json'),manifest);
   if(this.active?.id===id&&this.active.manifest?.key===manifest.key)this.active.manifest.published=journal.baseline;
  }
  await this.atomic(this.file(id,'processing-publication.json'),{...journal,status:'rolled_back'});
 }
 private async analyzerIdentity(options:ProcessingOptions){return typeof this.analysis.cacheIdentity==='function'?this.analysis.cacheIdentity(options.analysis):hash({adapter:'injected',options:options.analysis});}
 private async sourceIdentity(id:string){const p=await this.projects.get(id),file=await this.projects.media(id),s=await stat(file);return hash({file,size:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs,duration:p.duration,audioTracks:p.audioTracks,resolution:p.resolution});}
 private async savedManifest(id:string){try{
  const m=await this.read<Manifest>(this.file(id,'processing-cache.json'));
  return m?.version===VERSION&&m.projectId===id&&/^[a-f0-9]{64}$/.test(m.key)&&new RegExp(`^${m.key}-[0-9a-f-]{36}$`).test(m.storageKey)&&Array.isArray(m.entries)?m:null;
 }catch{return null;}}
 async state(id:string):Promise<ProcessingState>{
  const p=await this.projects.get(id),manifest=this.active?.id===id?this.active.manifest:await this.savedManifest(id);
  let job=this.active?.id===id?{...this.active.job}:await this.read<ProcessingJob>(this.file(id,'processing-job.json'))||idle();
  if(job.status==='running'&&this.active?.id!==id){
   const latest=await this.read<ProcessingJob>(this.file(id,'processing-job.json'));
   job=latest&&latest.status!=='running'?latest:{...job,status:'interrupted',message:'El motor se cerró. Pulsa Reanudar para continuar desde los bloques compatibles guardados.'};
  }
  const blocks=this.active?.id===id?this.active.blocks.map(b=>({...b})):processingBlocks(p.duration).map(b=>({...b,status:manifest?.entries.find(e=>e.block.id===b.id)?.stage==='completed'?'completed' as const:manifest?.entries.find(e=>e.block.id===b.id)?.stage==='analyzed'?'analyzed' as const:'pending' as const}));
  const artifacts=await this.artifacts(id);
  return {job,blocks,options:this.active?.id===id?this.active.options:manifest?.options??null,hasExistingResults:!!(artifacts.analysis||artifacts.story||await this.fileDigest(id,'highlights.json')),resources:manifest?.resources};
 }
 async start(id:string,input:ProcessingOptions){
  if(this.active)throw new ProjectError('Ya hay una película en proceso. Espera o cancela el trabajo activo.',409);
  const options=ProcessingOptions.parse(input),p=await this.projects.get(id);
  if(this.active)throw new ProjectError('Ya hay una película en proceso.',409);
  const a:Active={id,controller:new AbortController(),job:{...idle(),status:'running',phase:'preparing',message:'Comprobando recursos y avances guardados…',totalBlocks:Math.ceil(p.duration/BLOCK_SECONDS)},options,blocks:processingBlocks(p.duration),manifest:null,startedAt:Date.now()};
  this.active=a;
  try{
   await this.recoverPublication(id);
   const current=await this.artifacts(id);
   a.highlightBaseline=await this.fileDigest(id,'highlights.json');
   if((current.analysis||current.story||(options.highlights&&a.highlightBaseline))&&!options.replaceExisting)throw new ProjectError('Ya existen análisis, mapa o momentos guardados. Confirma que deseas generar nuevos resultados; se conservará una copia de los anteriores.',409);
   await this.atomic(this.file(id,'processing-job.json'),a.job);
  }catch(e){this.active=null;throw e;}
  void this.run(a).catch(()=>{});
  return {job:{...a.job}};
 }
 async cancel(id:string){await this.projects.get(id);if(this.active?.id!==id)throw new ProjectError('No hay un trabajo activo en este proyecto.',409);if(this.active.job.phase==='saving')throw new ProjectError('Se está guardando el resultado final. Espera a que termine este paso breve.',409);this.active.controller.abort();return {message:'Cancelación solicitada. Los bloques terminados quedan guardados.'};}
 private async update(a:Active,patch:Partial<ProcessingJob>){Object.assign(a.job,patch,{updatedAt:stamp()});await this.atomic(this.file(a.id,'processing-job.json'),a.job);}
 private async saveManifest(a:Active){if(!a.manifest)return;a.manifest.resources.peakRssBytes=Math.max(a.manifest.resources.peakRssBytes,process.memoryUsage().rss);a.manifest.resources.elapsedMs+=Date.now()-a.startedAt;a.startedAt=Date.now();await this.atomic(this.file(a.id,'processing-cache.json'),a.manifest);}
 private async assertSource(a:Active){a.controller.signal.throwIfAborted();if(await this.sourceIdentity(a.id)!==a.manifest?.source)throw Error('El archivo original cambió. Los avances anteriores no se reutilizarán; vuelve a iniciar el análisis.');if(await this.analyzerIdentity(a.options)!==a.manifest.analysisIdentity)throw Error('Cambió el transcriptor, sus archivos o las herramientas de video. Vuelve a iniciar para no reutilizar análisis incompatibles.');}
 private async assertModel(a:Active){a.controller.signal.throwIfAborted();const current=await this.continuity.identity(a.options.model);if(current!==a.manifest?.modelIdentity)throw Error('El modelo local cambió durante el trabajo. Vuelve a iniciar para usar resultados compatibles.');}
 private async readBlock(a:Active,entry:Entry):Promise<BlockData|null>{
  try{if(!/^block-\d+\.json$/.test(entry.file))return null;const file=this.file(a.id,path.join('.processing',a.manifest!.storageKey,entry.file)),data=await this.read<BlockData>(file);if(!data||hash(data)!==entry.checksum||data.analysis.projectId!==a.id||!Array.isArray(data.analysis.transcript)||data.analysis.transcript.some(s=>!validSegment(s,entry.block.readEnd))||!Array.isArray(data.analysis.shots))return null;if(entry.stage==='completed'&&(!data.semantic||!Array.isArray(data.semantic.blocks)))return null;return data;}catch{return null;}
 }
 private async storeBlock(a:Active,block:ProcessingBlock,data:BlockData,stage:Entry['stage']){
  const file=`block-${block.index+1}.json`;await this.atomic(this.file(a.id,path.join('.processing',a.manifest!.storageKey,file)),data);
  const entry={block:{...block,status:stage},file,checksum:hash(data),stage};const i=a.manifest!.entries.findIndex(e=>e.block.id===block.id);if(i<0)a.manifest!.entries.push(entry);else a.manifest!.entries[i]=entry;block.status=stage;await this.saveManifest(a);
 }
 private async publish(a:Active,analysis:AnalysisResult,story:StoryResult){
  a.controller.signal.throwIfAborted();
  const before=await this.artifacts(a.id);if(hash(before)!==hash(a.manifest!.baseline)&&hash(before)!==hash(a.manifest!.published))throw Error('Los resultados guardados cambiaron durante el trabajo. No se sobrescribieron tus modificaciones.');
  const archive=path.join('.processing-history',randomUUID());await mkdir(this.file(a.id,archive),{recursive:true});
  for(const name of ['analysis.json','story.json']){try{await writeFile(this.file(a.id,path.join(archive,name)),await readFile(this.file(a.id,name)),{flag:'wx',mode:0o600});}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
  const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,null,2)).digest('hex');
  const journal:Publication={status:'committing',archive,baseline:before,next:{analysis:digest(analysis),story:digest(story)},createdAt:stamp(),manifestKey:a.manifest!.key};
  await this.atomic(this.file(a.id,'processing-publication.json'),journal);
  try{
   await this.analysis.publish(a.id,analysis);
   await this.atomic(this.file(a.id,'story.json'),story);
   a.manifest!.published=await this.artifacts(a.id);await this.saveManifest(a);
   await this.atomic(this.file(a.id,'analysis-job.json'),{status:'completed',phase:'done',progress:100,message:'Análisis por bloques guardado.',updatedAt:stamp()});
   await this.atomic(this.file(a.id,'story-job.json'),{status:'completed',progress:100,message:'Mapa global guardado. Revisa evidencias y dudas antes de redactar.'});
   await this.atomic(this.file(a.id,'processing-publication.json'),{...journal,status:'completed'});
  }catch(e){await this.recoverPublication(a.id);throw e;}
 }
 private async run(a:Active){let terminal:ProcessingJob;
  try{
   const health=await this.engine.health();if(!health.ready)throw Error('Faltan herramientas de video o espacio de trabajo. Abre Configuración y comprueba los componentes.');
   const disk=await statfs(this.projects.folder(a.id));if(disk.bavail*disk.bsize<512*1024**2)throw Error('Se necesitan al menos 512 MB libres para trabajar por bloques.');
   if(os.freemem()<256*1024**2)throw Error('La memoria disponible es insuficiente. Cierra otras aplicaciones antes de continuar.');
   const p=await this.projects.get(a.id),source=await this.sourceIdentity(a.id),analysisIdentity=await this.analyzerIdentity(a.options),modelIdentity=await this.continuity.identity(a.options.model),baseline=await this.artifacts(a.id);
   const key=hash({version:VERSION,source,analysisIdentity,options:{analysis:a.options.analysis,model:a.options.model,highlights:a.options.highlights?{minSeconds:a.options.highlights.minSeconds,maxSeconds:a.options.highlights.maxSeconds}:null},modelIdentity});
   const previous=await this.savedManifest(a.id),compatible=!!modelIdentity&&previous?.key===key&&(hash(previous.baseline)===hash(baseline)||hash(previous.published)===hash(baseline));
   a.manifest=compatible?previous!:{version:VERSION,key,storageKey:key+'-'+randomUUID(),projectId:a.id,createdAt:stamp(),source,analysisIdentity,modelIdentity,options:a.options,baseline,entries:[],resources:{peakRssBytes:process.memoryUsage().rss,elapsedMs:0}};
   a.manifest.options=a.options;
   await mkdir(this.file(a.id,path.join('.processing',a.manifest.storageKey)),{recursive:true});await this.saveManifest(a);
   let memory=emptyContinuityMemory();let reused=0,completed=0,chainChanged=false;let previousAnalysis:AnalysisResult|null=null;
   for(const block of a.blocks){
    await this.assertSource(a);await this.assertModel(a);
    await this.update(a,{blockIndex:block.index+1,completedBlocks:completed,reusedBlocks:reused,phase:'preparing',progress:Math.floor(block.index/a.blocks.length*90),message:`Bloque ${block.index+1} de ${a.blocks.length}: preparando intervalo…`});
    const entry=a.manifest.entries.find(e=>e.block.id===block.id);let data=entry?await this.readBlock(a,entry):null;
    const reuseSemantic=!!data?.semantic&&!chainChanged;
    if(reuseSemantic&&(!a.options.highlights||data!.highlights)){memory=data!.semantic!.memory;previousAnalysis=data!.analysis;block.status='completed';completed++;reused++;continue;}
    if(!reuseSemantic)chainChanged=true;
    if(!data){
     const result=await this.analysis.analyzeRange(a.id,a.options.analysis,block.readStart,block.readEnd,a.controller.signal,(phase,progress,message)=>{
      Object.assign(a.job,{phase,progress:Math.floor((block.index+progress/100*.6)/a.blocks.length*90),message:`Bloque ${block.index+1} de ${a.blocks.length}: ${message}`,updatedAt:stamp()});
     });
     a.controller.signal.throwIfAborted();await this.assertSource(a);data={analysis:ownRange(result,block,p.duration)};await this.storeBlock(a,block,data,'analyzed');
    }else reused++;
    if(!reuseSemantic){
     await this.update(a,{phase:'understanding',message:`Bloque ${block.index+1} de ${a.blocks.length}: interpretando evidencias en tramos pequeños…`});
     data.semantic=await this.continuity.analyze(a.options.model,data.analysis,p.duration,memory,a.controller.signal,{start:block.start,end:block.end},message=>{
      Object.assign(a.job,{phase:'understanding',message:`Bloque ${block.index+1} de ${a.blocks.length}: ${message}`,updatedAt:stamp()});
     });
     await this.assertModel(a);await this.assertSource(a);
     // Persist understanding before candidate inference, so a failed candidate
     // request never forces Whisper or continuity to run again for this block.
     await this.storeBlock(a,block,data,'analyzed');
    }
    memory=data.semantic!.memory;
    if(a.options.highlights){
     await this.update(a,{phase:'highlights',message:`Bloque ${block.index+1} de ${a.blocks.length}: buscando candidatos con contexto del bloque anterior…`});
     const combined={...data.analysis,shots:[...(previousAnalysis?.shots||[]),...data.analysis.shots],transcript:[...(previousAnalysis?.transcript||[]),...data.analysis.transcript]};
     data.highlights=await this.highlights.collectRange({model:a.options.model,...a.options.highlights},combined,{start:block.start,end:block.end},p.duration,a.controller.signal);
     await this.assertModel(a);await this.assertSource(a);
    }
    await this.storeBlock(a,block,data,'completed');previousAnalysis=data.analysis;completed++;
    await this.update(a,{completedBlocks:completed,reusedBlocks:reused,message:`Bloque ${block.index+1} guardado. Continuando automáticamente…`});
   }
   await this.update(a,{phase:'integrating',progress:92,completedBlocks:completed,reusedBlocks:reused,message:'Integrando la historia completa con sus referencias originales…'});
   const data:BlockData[]=[];
   for(const block of a.blocks){const entry=a.manifest.entries.find(e=>e.block.id===block.id);const saved=entry&&await this.readBlock(a,entry);if(!saved?.semantic)throw Error('Un bloque guardado no es válido. Reanuda para regenerarlo.');data.push(saved);}
   const assembled=assembleShots(data.map(d=>d.analysis));
   const analysis:AnalysisResult={schemaVersion:1,projectId:a.id,createdAt:a.manifest.createdAt,options:a.options.analysis,shots:assembled.shots,transcript:[],dialogueStatus:a.options.analysis.dialogue?(p.audioTracks.length?'done':'no_audio'):'skipped'};
   const dedup=deduplicateTranscript(data.flatMap(d=>d.analysis.transcript));analysis.transcript=dedup.transcript;
   const refs=(ids:string[])=>[...new Set(ids.map(id=>dedup.aliases.get(id)||id))];
   const canonicalLines=new Map(analysis.transcript.map(line=>[line.id,line]));
   const blocks=data.flatMap(d=>d.semantic!.blocks).map(b=>({...b,shotIds:[...new Set(b.shotIds.map(id=>assembled.aliases.get(id)||id))],events:b.events.map(e=>{
    const evidence=refs(e.evidence),lines=evidence.map(id=>canonicalLines.get(id));
    if(!lines.length||lines.some(line=>!line))throw Error('Un acontecimiento perdió sus fuentes al integrar los bloques. Revisa el análisis guardado.');
    return {...e,evidence,start:Math.min(...lines.map(line=>line!.start)),end:Math.max(...lines.map(line=>line!.end))};
   })}));
   memory={characters:memory.characters.map(c=>({...c,evidence:refs(c.evidence)})),events:memory.events.map(e=>({...e,evidence:refs(e.evidence)})),questions:memory.questions.map(q=>({...q,evidence:refs(q.evidence)}))};
   // Global work is independent from the eight/twelve physical checkpoints.
   // Keep the existing block cache version and resume only validated global calls.
   const globalDirectory=this.file(a.id,path.join('.processing',a.manifest.storageKey,'global',hash({source:a.manifest.source,model:a.options.model,digest:a.manifest.modelIdentity})));
   await mkdir(globalDirectory,{recursive:true});
   const globalFile=(key:string)=>{if(!/^[a-f0-9]{64}$/.test(key))throw Error('El identificador de recuperación global no es válido.');return path.join(globalDirectory,key+'.json');};
   const story=await this.continuity.integrate(a.options.model,analysis,blocks,memory,a.controller.signal,{
    checkpoint:a.manifest.modelIdentity?{load:async(key:string)=>{try{return await this.read<unknown>(globalFile(key));}catch(error){if(error instanceof SyntaxError)return null;throw error;}},save:async(key:string,value:unknown)=>{a.controller.signal.throwIfAborted();await this.atomic(globalFile(key),value);}}:undefined,
    onProgress:(message:string)=>{Object.assign(a.job,{phase:'integrating',message,updatedAt:stamp()});}
   });
   if(story.sourceHash!==fingerprint(analysis))throw Error('La integración no corresponde al análisis guardado.');
   await this.assertModel(a);await this.assertSource(a);await this.update(a,{phase:'saving',progress:98,message:'Guardando análisis y mapa global; conservando los resultados anteriores…'});
   await this.publish(a,analysis,story);
   if(a.options.highlights){
    await this.assertSource(a);await this.assertModel(a);
    await this.update(a,{phase:'saving',message:'Comparando los candidatos de toda la película y guardando la selección de momentos…'});
    if(await this.fileDigest(a.id,'highlights.json')!==a.highlightBaseline)throw Error('La selección de momentos cambió durante el trabajo. Se conservaron tus modificaciones; revisa la selección antes de reemplazarla.');
    const lookup=new Map(analysis.transcript.map(line=>['d:'+line.id,line]));
    const mapId=(id:string)=>id.startsWith('d:')?'d:'+(dedup.aliases.get(id.slice(2))||id.slice(2)):id;
    const candidates=data.flatMap(d=>{if(!d.highlights)throw Error('Faltan candidatos guardados de un bloque. Reanuda para completar la búsqueda.');return d.highlights.candidates;}).map(candidate=>{
     if(!candidate.evidence)return candidate;
     const evidence={first:mapId(candidate.evidence.first),last:mapId(candidate.evidence.last),hook:mapId(candidate.evidence.hook),payoff:mapId(candidate.evidence.payoff)};
     return {...candidate,evidence,start:Math.min(candidate.start,lookup.get(evidence.first)?.start??candidate.start),end:Math.max(candidate.end,lookup.get(evidence.last)?.end??candidate.end)};
    });
    await this.highlights.publishCollected(a.id,{model:a.options.model,...a.options.highlights},{candidates,windows:data.reduce((n,d)=>n+(d.highlights?.windows||0),0)},analysis,a.options.replaceExisting);
   }
   terminal={...a.job,status:'completed',phase:'done',progress:100,message:`Película procesada en ${a.blocks.length} bloques. Revisa el mapa global y sus dudas; la calidad narrativa aún requiere revisión.`,updatedAt:stamp()};
  }catch(e){terminal={...a.job,status:a.controller.signal.aborted?'cancelled':'failed',message:a.controller.signal.aborted?'Trabajo cancelado. Los bloques guardados se reutilizarán al reanudar con la misma configuración.':(e as Error).message.slice(0,600),updatedAt:stamp()};}
  try{await this.saveManifest(a);await this.atomic(this.file(a.id,'processing-job.json'),terminal);}catch{terminal={...terminal,status:'failed',message:'No se pudo guardar el estado. Comprueba el espacio y los permisos; no se confirma la recuperación del último avance.'};}
  finally{a.job=terminal;this.active=null;}
 }
}
