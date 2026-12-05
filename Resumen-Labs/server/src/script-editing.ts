import {randomUUID,createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {DialogueEdition,TimedMontageInput,EditingScriptInput,type EditingChapter,type EditingScript,type EditingUnit,type RequiredMoment,MountRequest,ScriptSearchInput,EditingVoiceInput} from '../../shared/src/script-editing';
import {replaceFile} from './atomic-files';
import {ProjectError,type Projects} from './projects';
import type {Engine} from './engine';import type {Analysis} from './analysis';
import {hashRenderFile,sourceContentHash,sourceSignature} from './render-cache';import {fingerprint,InvalidModelAnswerError} from './story';
import {studyWindows,frameTimes} from './scene-search';
import {LocalScriptRetrieval,rankVisualVectors,InvalidRetrievalQueryError,type RetrievalModel} from './script-retrieval';
import {RETRIEVAL_RECIPE,RETRIEVAL_ARTIFACTS} from './retrieval-artifacts';import {searchFrame} from './retrieval-frames';import {extractSceneFrame} from './frame-extraction';
import {OllamaSemanticModel,type SemanticModel} from './semantic-model';
import {PiperProvider,command,type VoiceProvider} from './voices';import {EVIDENCE_POLICY,EVIDENCE_ARTIFACTS} from './visual-entailment';
import {frameCounts,type Cuts} from './cuts';
import {protectedEndFrames} from './cut-selection';
import {automaticStoryRange} from './story-boundaries';
import {assembleNarratedCuts, planNarratedCuts, renderTransitionSample, type BlockTiming, type MountedBlock, pcmSamples} from './script-mount';
import {dialogueReference,referenceIsCurrent,type DialogueReference} from './timed-source';
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const Vector=z.array(z.number().finite()).length(768);
const Indexed=z.object({key:z.string(),id:z.string(),vector:Vector}).strict();
const DIALOGUE_POLICY='source-dialogue-timing-v1';
type DialogueLabels={revision:string;sourceRevision:string;speakers:Record<string,string|null>};
type Match={unitId:string;textHash:string;query:string;start:number;end:number;reason:string;windowId:string;verification:'model'|'dialogue'|'time';reference?:DialogueReference;required?:RequiredMoment;transition?:'cut'|'fade';sourceAudio?:number};
type SearchResult={timedMedia?:string;dialogueRevision?:string;revision:string;scriptRevision:string;source:string;model:string;modelIdentity:string;policy:string;start:number;end:number;matches:Match[];pending:{unitId:string;reason:string;exhausted?:boolean}[];checks?:{unitId:string;query:string;windowId:string;start:number;end:number;accepted:boolean;answer:Awaited<ReturnType<SemanticModel['verify']>>}[];checked:Record<string,string[]>;limits?:Record<string,number>;reviewed:boolean;reviewedCutRevision?:string;reviewedChapter?:EditingChapter};
type Job={status:string;progress:number;message:string;startedAt?:string;operationStartedAt?:string;current?:{unit:number;units:number;query:string;candidate?:number;candidates?:number}};
type Combined={revision:string;scriptRevision:string;file:string;cutRevision:string;voiceRevision:string;timeline?:MountedBlock[]};
type Narration={timing?:BlockTiming[];revision:string;scriptRevision:string;seconds:number;file:string;sha256:string;chapter?:EditingChapter;options?:z.infer<typeof EditingVoiceInput>|{max:string;rex:string}};
export class ScriptEditing{
 private active:{id:string;controller:AbortController;job:Job}|null=null;private locked=false;private terminalFallback=new Map<string,Job>();
 constructor(private engine:Engine,private projects:Projects,private analysis:Analysis,private cuts:Cuts,private retrievalFactory:()=>RetrievalModel=()=>new LocalScriptRetrieval(),private visual:SemanticModel=new OllamaSemanticModel(undefined,async()=>(await engine.settings()).ffmpegPath),private voice:VoiceProvider=new PiperProvider(engine)){}
 isRunning(){return this.locked||!!this.active;}shutdown(){this.active?.controller.abort();}
 private file(id:string,name:string){return path.join(this.projects.folder(id),name);}
 private async read<T>(id:string,name:string):Promise<T|null>{try{return JSON.parse(await readFile(this.file(id,name),'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
 private async write(id:string,name:string,value:unknown){const file=this.file(id,name),temp=file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(value));await replaceFile(temp,file);}finally{await rm(temp,{force:true});}}
 private async source(id:string){const p=await this.projects.get(id),a=await this.analysis.state(id);if(!a.result||a.job.status==='running')throw new ProjectError('Prepara los planos de la película. No es necesario transcribir para usar tu guion.',409);const shots=a.result.shots.filter(shot=>shot.start<p.duration).map(shot=>({...shot,end:Math.min(shot.end,p.duration)}));return {project:p,analysis:{...a.result,shots},key:digest({media:await sourceSignature(await this.projects.media(id)),shots,recipe:RETRIEVAL_RECIPE,models:RETRIEVAL_ARTIFACTS.map(a=>a.sha256)})};}
 async state(id:string):Promise<{script:EditingScript|null;result:SearchResult|null;narration:Narration|null;combined:Combined|null;dialogueRevision:string|null;stale:boolean;changedUnits:string[];job:Job}>{
  await this.projects.get(id);
  const activeAtRead=this.active?.id===id?this.active:null;
  const [script,result,narration,combined,saved,labels]=await Promise.all([
   this.read<EditingScript>(id,'editing-script.json'),this.read<SearchResult>(id,'editing-matches.json'),
   this.read<Narration>(id,'editing-narration.json'),this.read<Combined>(id,'editing-combined.json'),
   this.read<Job>(id,'editing-job.json'),this.read<DialogueLabels>(id,'editing-dialogues.json')
  ]);
  let stale=false,dialogueRevision:string|null=null;
  let changedUnits:string[]=[];
  if(result||labels){
   try{
    const source=await this.source(id);
    if(labels&&labels.sourceRevision===this.dialogueRows(source).revision)dialogueRevision=labels.revision;
    if(result?.timedMedia){
     stale=result.scriptRevision!==script?.revision||result.timedMedia!==await sourceContentHash(await this.projects.media(id));
     if(!stale)changedUnits=result.matches.filter(match=>match.reference&&!referenceIsCurrent(source.analysis.transcript,match.reference)).map(match=>match.unitId);
    }else{
     const policyCurrent=result?.policy===DIALOGUE_POLICY
      ?!!dialogueRevision&&result.dialogueRevision===dialogueRevision
      :result?.policy===EVIDENCE_POLICY;
     stale=!!result&&(result.source!==source.key||result.scriptRevision!==script?.revision||!policyCurrent);
    }
   }catch{stale=!!result;}
  }
  const cutState=(combined||result?.reviewed)?await this.cuts.state(id):null;
  if(activeAtRead!==(this.active?.id===id?this.active:null))return this.state(id);
  let job=activeAtRead?.job??this.terminalFallback.get(id)??saved??{status:'idle',progress:0,message:''};
  if(job.status==='running'&&this.active?.id!==id)job={...job,status:'interrupted',message:'Se interrumpió la tarea. Retoma para reutilizar el índice y las coincidencias completas.'};
  const currentNarration=narration?.scriptRevision===script?.revision&&JSON.stringify(narration?.chapter??null)===JSON.stringify(result?.reviewedChapter??null)?narration:null;
  const combinedReady=!!combined&&!stale&&result?.reviewed&&combined.scriptRevision===script?.revision&&combined.voiceRevision===currentNarration?.revision&&combined.cutRevision===cutState?.plan?.revision&&!cutState?.resultStale;
  return {script,result,dialogueRevision,narration:currentNarration,combined:combinedReady?combined:null,stale,changedUnits,job};
 }
 private async lock<T>(work:()=>Promise<T>){if(this.isRunning()||this.cuts.isRunning())throw new ProjectError('Espera o cancela la tarea en curso.',409);this.locked=true;try{return await work();}finally{this.locked=false;}}
 private async saveScript(id:string,input:z.infer<typeof EditingScriptInput>){await this.projects.get(id);const old=await this.read<EditingScript>(id,'editing-script.json');if(old){await mkdir(this.file(id,'editing-script-history'),{recursive:true});await writeFile(this.file(id,'editing-script-history/'+old.revision+'.json'),JSON.stringify(old));}const script={...input,revision:randomUUID(),createdAt:new Date().toISOString()};await this.write(id,'editing-script.json',script);return script;}
 async save(id:string,input:z.infer<typeof EditingScriptInput>){return this.lock(async()=>{await this.saveScript(id,input);return this.state(id);});}
 private dialogueRows(source:Awaited<ReturnType<ScriptEditing['source']>>){
  const dialogues=source.analysis.transcript.map(({id,start,end,text})=>({id,start,end,text}));
  return {dialogues,revision:digest({source:source.key,dialogues})};
 }
 async dialogueExchange(id:string,allowEmpty=false){
  const source=await this.source(id),{revision,dialogues}=this.dialogueRows(source);
  if(!dialogues.length&&!allowEmpty)throw new ProjectError('Transcribe los diálogos de la película o importa un SRT correspondiente.',409);
  const labels=await this.read<DialogueLabels>(id,'editing-dialogues.json');
  const movieFingerprint=allowEmpty?await sourceContentHash(await this.projects.media(id)):undefined;
  return {revision,movieFingerprint,dialogues:dialogues.map(row=>({...row,speaker:labels?.sourceRevision===revision?labels.speakers[row.id]??null:null}))};
 }
 async labelDialogues(id:string,input:z.infer<typeof DialogueEdition>){
  return this.lock(async()=>{
   const current=await this.dialogueExchange(id);
   if(input.revision!==current.revision||input.dialogues.length!==current.dialogues.length||
      input.dialogues.some(({id,start,end,text},i)=>{
       const original=current.dialogues[i];
       return id!==original.id||start!==original.start||end!==original.end||text!==original.text;
      }))throw new ProjectError('La transcripción cambió. Conserva todos los IDs, tiempos, textos y el orden del archivo original.',409);
   const speakers=Object.fromEntries(input.dialogues.map(row=>[row.id,row.speaker]));
   const labels={revision:digest({source:current.revision,speakers}),sourceRevision:current.revision,speakers};
   await this.write(id,'editing-dialogues.json',labels);
   return {dialogueRevision:labels.revision,dialogues:input.dialogues.length};
  });
 }
 async importTimedMontage(id:string,input:z.infer<typeof TimedMontageInput>){
  return this.lock(async()=>{
   const source=await this.source(id),{revision,dialogues}=this.dialogueRows(source);
   const labels=await this.read<DialogueLabels>(id,'editing-dialogues.json');
   const labelRevision=labels?.sourceRevision===revision?labels.revision:undefined;
   const dependsOnDialogue=input.blocks.some(block=>block.first!==undefined||block.timeBasis==='dialogue-estimate');
   if(dependsOnDialogue&&(!dialogues.length||!input.dialogueRevision||
      input.dialogueRevision!==revision&&input.dialogueRevision!==labelRevision)){
    throw new ProjectError('Los diálogos cambiaron. Vuelve a copiar los tiempos de esta película y actualiza los bloques que los citan.',409);
   }
   const bound=input.blocks.some(block=>block.timeBasis==='confirmed');
   const mediaFile=await this.projects.media(id);
   if(bound&&!input.movieFingerprint)throw new ProjectError('Falta la huella de esta copia. Copia las instrucciones actuales y confirma los tiempos con tu película antes de pegar el guion.',409);
   const pastedFingerprint=bound?await sourceContentHash(mediaFile):undefined;
   if(bound&&pastedFingerprint!==input.movieFingerprint)throw new ProjectError('El guion trae tiempos confirmados para otra copia. Copia las instrucciones de esta película y comprueba sus tiempos antes de pegarlo.',409);
   const positions=new Map(dialogues.map((row,i)=>[row.id,i]));
   const matches:Match[]=[],units:EditingUnit[]=[];
   for(const [i,block] of input.blocks.entries()){
    const byDialogue=block.first!==undefined;
    const first=block.first!==undefined?positions.get(block.first):undefined,last=block.last!==undefined?positions.get(block.last):undefined;
    if(byDialogue&&(first===undefined||last===undefined||first>last)){
     throw new ProjectError(`Bloque ${i+1}: las referencias del diálogo no existen o están invertidas.`);
    }
    const lower=first===undefined?0:dialogues[first].start;
    const upper=Math.min(source.project.duration,first===undefined||last===undefined?source.project.duration:
     dialogues.slice(first,last+1).reduce((latest,row)=>Math.max(latest,row.end),0));
    const start=block.sourceStart??lower,end=block.sourceEnd??upper;
    if(!(start>=lower&&end<=upper&&end-start>=1/30)){
     const range=byDialogue?'los diálogos indicados':'la duración de la película';
     throw new ProjectError(`Bloque ${i+1}: el corte debe estar dentro de ${range} y durar al menos un fotograma.`);
    }
    if(block.required&&(block.required.start<start||block.required.end>end)){
     throw new ProjectError(`Bloque ${i+1}: el momento imprescindible debe quedar dentro del corte.`);
    }
    const tracks=source.project.audioTracks;
    const track=block.audio==='original'?(tracks.find(track=>track.index===source.analysis.options.audioIndex)??tracks[0]):undefined;
    if(block.audio==='original'&&!track)throw new ProjectError(`Bloque ${i+1}: la película no tiene una pista de audio original.`);
    const text=block.text??'[Escena con audio original]';
    const unitId='unit-'+(i+1);
    const speaker=labelRevision&&block.first!==undefined?labels?.speakers[block.first]:null;
    const query=byDialogue?[...new Set([block.first,block.last])].join('–'):`${start}–${end} s`;
    const reference=byDialogue?dialogueReference(source.analysis.transcript,block.first,block.last):
     block.timeBasis==='dialogue-estimate'?dialogueReference(source.analysis.transcript):null;
    units.push({id:unitId,text,visualQuery:query});
    matches.push({unitId,textHash:digest(text),query,start,end,reason:byDialogue?
     (speaker?`Diálogo de ${speaker} · ${query}`:`Referencia de diálogo · ${query}`):
     block.timeBasis==='confirmed'?'Declarado como confirmado':'Tiempo estimado a partir de diálogos',
     windowId:'timed-'+unitId,verification:byDialogue?'dialogue':'time',reference:reference??undefined,
     required:block.required,transition:i===0?'cut':block.transition,...(track?{sourceAudio:track.index}:{})});
   }
   const legacy=input.dialogueRevision===labelRevision&&!!labelRevision&&matches.every(match=>match.verification==='dialogue'&&!match.required);
   const timedMedia=legacy?undefined:pastedFingerprint??await sourceContentHash(mediaFile);
   const latest=await this.source(id);
   if(latest.key!==source.key||this.dialogueRows(latest).revision!==revision){
    throw new ProjectError('Cambió la película o la transcripción durante la importación. Vuelve a copiar los tiempos.',409);
   }
   const parsed=EditingScriptInput.safeParse({text:units.map(unit=>unit.text).join('\n\n'),units});
   if(!parsed.success)throw new ProjectError('Reduce el tamaño del guion, se admiten hasta 100 000 caracteres.');
   const previous=await this.read<SearchResult>(id,'editing-matches.json');
   if(previous){
    await mkdir(this.file(id,'editing-match-history'),{recursive:true});
    await this.write(id,'editing-match-history/'+previous.revision+'.json',previous);
   }
   const script=await this.saveScript(id,parsed.data);
   await this.write(id,'editing-matches.json',{revision:randomUUID(),scriptRevision:script.revision,source:source.key,
    timedMedia,dialogueRevision:input.dialogueRevision,model:'',modelIdentity:'',policy:DIALOGUE_POLICY,start:Math.min(...matches.map(x=>x.start)),
    end:Math.max(...matches.map(x=>x.end)),matches,pending:[],checked:{},reviewed:false} satisfies SearchResult);
   await this.write(id,'editing-job.json',{status:'completed',progress:100,message:'Cortes del guion asignados. Revisa los intervalos antes de exportar.'});
   this.terminalFallback.delete(id);
   return this.state(id);
  });
 }
 async capabilities(includeVisual=true){return {models:includeVisual?await this.visual.models():[],voices:(await this.voice.list()).map(({modelPath,...voice})=>voice)};}
 async cancel(id:string){if(this.active?.id===id)this.active.controller.abort();return {cancelled:true};}
 private async current(id:string,revision:string,key?:string){const script=await this.read<EditingScript>(id,'editing-script.json');if(script?.revision!==revision||key&&(await this.source(id)).key!==key)throw Error('Cambió el guion o la película. Los resultados anteriores se conservan.');return script;}
 private async begin(id:string,message:string){const active={id,controller:new AbortController(),job:{status:'running',progress:0,message,startedAt:new Date().toISOString(),operationStartedAt:new Date().toISOString()} as Job};await this.write(id,'editing-job.json',active.job);this.active=active;this.terminalFallback.delete(id);return active;}
 private async progress(active:NonNullable<ScriptEditing['active']>,progress:number,message:string,current?:Job['current']){active.job={status:'running',progress,message,startedAt:active.job.startedAt,operationStartedAt:active.job.message===message?active.job.operationStartedAt:new Date().toISOString(),...(current?{current}:{})};await this.write(active.id,'editing-job.json',active.job);}
 private async terminal(active:NonNullable<ScriptEditing['active']>,error?:unknown){const terminal:Job={...active.job,status:error?active.controller.signal.aborted?'cancelled':'failed':'completed',message:error?active.controller.signal.aborted?'Tarea cancelada. Se conservan los resultados completos.':(error as Error).message:active.job.message};try{await this.write(active.id,'editing-job.json',terminal);}catch(e){this.terminalFallback.set(active.id,{...terminal,status:'failed',message:'No se pudo guardar el estado final. Los resultados completos se conservan. '+(e as Error).message});}finally{if(this.active===active)this.active=null;}}
 async search(id:string,input:z.infer<typeof ScriptSearchInput>){
  return this.lock(async()=>{
   const script=await this.current(id,input.revision),source=await this.source(id);
   const automatic=automaticStoryRange(source.analysis,source.project.duration);
   const start=input.start??automatic.start,end=input.end??automatic.end;
   if(end>source.project.duration||end<=start)throw new ProjectError('Revisa los límites de la historia.');
   const retriever=this.retrievalFactory();
   await retriever.assertPrepared?.();
   const active=await this.begin(id,'Iniciando índice visual local para el guion…');
   void this.match(active,script,source,{...input,start,end},retriever);
   return {job:active.job};
  });
 }
 private async match(active:NonNullable<ScriptEditing['active']>,script:EditingScript,source:Awaited<ReturnType<ScriptEditing['source']>>,input:z.infer<typeof ScriptSearchInput>&{start:number;end:number},retriever:RetrievalModel){const {id,controller}=active,signal=controller.signal;const temp=this.file(id,'.editing-'+randomUUID());try{
  await mkdir(temp);await retriever.start(signal);const settings=await this.engine.settings(),media=await this.projects.media(id);const windows=studyWindows(source.analysis.shots,source.project.duration).filter(w=>w.end>input.start&&w.start<input.end).map(w=>{const start=Math.max(input.start,w.start),end=Math.min(input.end,w.end);return {...w,start,end,sampleTimes:frameTimes(start,end)};}).filter(w=>w.end-w.start>=1/30);if(!windows.length)throw Error('Los límites no incluyen un plano completo. Amplía el intervalo de la historia.');
  const key=digest({source:source.key,start:input.start,end:input.end}),folder=this.file(id,'editing-index-'+key);await mkdir(folder,{recursive:true});const rows:{id:string;vector:number[]}[]=[];
  for(const [i,window] of windows.entries()){signal.throwIfAborted();await this.current(id,script.revision,source.key);await this.progress(active,Math.floor(i/windows.length*45),`Índice visual: ${i} de ${windows.length} fragmentos completos. Se guarda cada fragmento.`);const file=path.join(folder,digest(window)+'.json');let cached:z.infer<typeof Indexed>|null=null;try{const candidate=Indexed.safeParse(JSON.parse(await readFile(file,'utf8')));if(candidate.success&&candidate.data.key===key&&candidate.data.id===window.id)cached=candidate.data;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT'&&!(e instanceof SyntaxError))throw e;}
   if(!cached){const rgb=[];for(const time of window.sampleTimes)rgb.push(await searchFrame(settings.ffmpegPath,media,window,time,path.join(temp,'sample.rgb'),signal));const vector=Vector.parse(await retriever.images(rgb,signal));await this.current(id,script.revision,source.key);cached={key,id:window.id,vector};const t=file+'.tmp';try{await writeFile(t,JSON.stringify(cached));await replaceFile(t,file);}finally{await rm(t,{force:true});}}rows.push({id:cached.id,vector:cached.vector});
  }
  const queries=new Map<string,{vector?:number[];error?:string}>();for(const [i,unit] of script.units.entries()){await this.progress(active,45+Math.floor(i/script.units.length*5),`Analizando el bloque ${i+1} de ${script.units.length} del guion…`);try{queries.set(unit.id,{vector:await retriever.text(unit.visualQuery,signal)});}catch(e){signal.throwIfAborted();if(!(e instanceof InvalidRetrievalQueryError))throw e;queries.set(unit.id,{error:e.message});}}retriever.close();
  await this.progress(active,50,'Comprobando el verificador visual local…');await this.visual.assertReady?.(input.model,signal);const modelIdentity=digest({visual:await this.visual.identity?.(input.model,signal)??input.model,evidence:EVIDENCE_ARTIFACTS.map(a=>a.sha256)});
  const old=await this.read<SearchResult>(id,'editing-matches.json');const same=old&&old.start===input.start&&old.end===input.end&&old.source===source.key&&old.model===input.model&&old.modelIdentity===modelIdentity&&old.policy===EVIDENCE_POLICY;
  const result:SearchResult=same?{...old!,scriptRevision:script.revision,matches:old!.matches.filter(m=>script.units.some(u=>u.id===m.unitId&&u.visualQuery===m.query&&digest(u.text)===m.textHash)),revision:randomUUID(),reviewed:false,pending:[]}:{revision:randomUUID(),scriptRevision:script.revision,source:source.key,model:input.model,modelIdentity,policy:EVIDENCE_POLICY,start:input.start,end:input.end,matches:[],pending:[],checked:{},reviewed:false};
  const tiers=[8,16,32,64].map(limit=>Math.min(limit,rows.length));
  const distinctTiers=[...new Set(tiers)];
  const completed=new Set(result.matches.map(match=>match.unitId));
  const attempted=new Map<string,Set<string>>();
  const rankings=new Map<string,ReturnType<typeof rankVisualVectors>>();
  const unread=new Map<string,number>();
  const reasons=new Map<string,string>();
  const pending=new Map<string,SearchResult['pending'][number]>();
  const windowById=new Map(windows.map(window=>[window.id,window]));
  for(const [pass,limit] of distinctTiers.entries()){
   for(const [i,unit] of script.units.entries()){
    signal.throwIfAborted();
    if(completed.has(unit.id)||pending.get(unit.id)?.exhausted)continue;
    const query=queries.get(unit.id)!;
    if(!query.vector){
     pending.set(unit.id,{unitId:unit.id,reason:query.error??'Búsqueda no válida.',exhausted:true});
    }else{
     const unitKey=digest({unit:unit.id,text:unit.text,query:unit.visualQuery});
     const checked=new Set(result.checked[unitKey]??[]);
     const tried=attempted.get(unit.id)??new Set<string>();
     attempted.set(unit.id,tried);
     let ranking=rankings.get(unit.id);
     if(!ranking){
      ranking=rankVisualVectors(query.vector,rows).slice(0,64);
      rankings.set(unit.id,ranking);
     }
     const ranked=ranking.slice(0,limit);
     const used=new Set(result.matches.map(match=>match.windowId));
     const unused=ranked.filter(candidate=>!used.has(candidate.id));
     const candidates=[...unused.slice(0,3),...ranked.filter(candidate=>used.has(candidate.id)),...unused.slice(3)];
     for(const [n,candidate] of candidates.entries()){
      signal.throwIfAborted();
      if(checked.has(candidate.id)||tried.has(candidate.id))continue;
      tried.add(candidate.id);
      const window=windowById.get(candidate.id)!;
      const progress=50+Math.floor((pass*script.units.length+i)/(distinctTiers.length*script.units.length)*48);
      await this.progress(active,progress,`Guion completo · revisión ${pass+1}/${distinctTiers.length} · bloque ${i+1}/${script.units.length}.`,{
       unit:i+1,units:script.units.length,query:unit.visualQuery,candidate:n+1,candidates:candidates.length,
      });
      const images=[];
      for(const [frame,time] of window.sampleTimes.entries()){
       const file=path.join(temp,'verify-'+frame+'.jpg');
       await extractSceneFrame(settings.ffmpegPath,media,window,time,file,signal);
       images.push((await readFile(file)).toString('base64'));
      }
      let answer:Awaited<ReturnType<SemanticModel['verify']>>;
      try{
       answer=await this.visual.verify(input.model,unit.visualQuery,{id:window.id,start:window.start,end:window.end,sampleTimes:window.sampleTimes,images},signal);
      }catch(error){
       signal.throwIfAborted();
       if(!(error instanceof InvalidModelAnswerError))throw error;
       unread.set(unit.id,(unread.get(unit.id)??0)+1);
       continue;
      }
      signal.throwIfAborted();
      const accepted=answer.matches&&answer.kind==='story';
      (result.checks??=[]).push({unitId:unit.id,query:unit.visualQuery,windowId:window.id,start:window.start,end:window.end,accepted,answer});
      if(result.checks.length>64)result.checks.shift();
      await this.current(id,script.revision,source.key);
      if(accepted){
       completed.add(unit.id);
       pending.delete(unit.id);
       result.matches.push({unitId:unit.id,textHash:digest(unit.text),query:unit.visualQuery,start:window.start,end:window.end,reason:answer.reason,windowId:window.id,verification:'model'});
      }else{
       checked.add(window.id);
       result.checked[unitKey]=[...checked];
       reasons.set(unit.id,answer.reason);
      }
      result.pending=[...pending.values()];
      await this.write(id,'editing-matches.json',result);
      if(accepted)break;
     }
     if(!completed.has(unit.id)){
      const failed=unread.get(unit.id)??0;
      const finalPass=pass===distinctTiers.length-1;
      const reason=!finalPass?'Se ampliará automáticamente la búsqueda para este bloque.':failed
       ?`El modelo no pudo describir ${failed===1?'una escena candidata':failed+' escenas candidatas'}. Puedes retomar desde las comprobaciones guardadas.`
       :reasons.get(unit.id)??'Ninguna candidata confirmó esta idea visual. Revisa la descripción o el intervalo de la película.';
      pending.set(unit.id,{unitId:unit.id,reason,exhausted:finalPass&&failed===0});
     }
    }
    result.pending=[...pending.values()];
    await this.write(id,'editing-matches.json',result);
   }
   if(completed.size===script.units.length)break;
  }
  const order=new Map(script.units.map((unit,index)=>[unit.id,index]));
  result.matches.sort((first,second)=>order.get(first.unitId)!-order.get(second.unitId)!);
  await this.write(id,'editing-matches.json',result);
  await this.progress(active,100,result.pending.length?`${result.matches.length} bloques con imagen verificada; ${result.pending.length} sin coincidencia tras la búsqueda completa.`:'Todas las ideas tienen una escena comprobada. Revisa los cortes junto al guion.');await this.terminal(active);
 }catch(e){await this.terminal(active,e);}finally{retriever.close();await rm(temp,{recursive:true,force:true,maxRetries:3,retryDelay:100}).catch(()=>{});}}
 async review(id:string,revision:string,chapter?:EditingChapter){
  return this.lock(async()=>{
   const state=await this.state(id);
   if(!state.script||!state.result||state.stale||state.result.revision!==revision)throw new ProjectError('Revisa el resultado actual antes de exportar.',409);
   const units=chapter?state.script.units.slice(chapter.from-1,chapter.to):state.script.units;
   if(!units.length||chapter&&units.length!==chapter.to-chapter.from+1)throw new ProjectError('El capítulo debe estar dentro del guion.');
   const matchesByUnit=new Map(state.result.matches.map(match=>[match.unitId,match]));
   const matches=units.map(unit=>matchesByUnit.get(unit.id));
   if(matches.some(match=>!match||state.changedUnits.includes(match.unitId)))throw new ProjectError('Resuelve los bloques pendientes del intervalo antes de exportar.',409);
   const selected={...state.script,units,text:units.map(unit=>unit.text).join('\n\n')};
   const {plan}=await this.cuts.fromScript(id,selected,matches.filter(match=>match!==undefined),chapter,state.result.timedMedia);
   if(!plan)throw new ProjectError('No se pudo guardar el plan de cortes.',409);
   await this.write(id,'editing-matches.json',{...state.result,reviewed:true,reviewedCutRevision:plan.revision,reviewedChapter:chapter});
   return this.state(id);
  });
 }
 async narrate(id:string,input:z.infer<typeof EditingVoiceInput>){
  return this.lock(async()=>{
   const state=await this.state(id),cuts=await this.cuts.state(id);
   if(!state.script||state.script.revision!==input.revision||state.stale||!state.result?.reviewed||cuts.stale||cuts.plan?.scriptRevision!==state.script.revision||state.result.reviewedCutRevision&&state.result.reviewedCutRevision!==cuts.plan.revision)throw new ProjectError('Primero busca y revisa los cortes del guion actual.',409);
   const voices=await this.voice.list(),voice=voices.find(v=>v.id===input.voice);
   if(!voice||!await this.voice.ready())throw new ProjectError('Prepara y selecciona la voz del personaje.',409);
   const chapter=state.result.reviewedChapter;
   const script=chapter?{...state.script,units:state.script.units.slice(chapter.from-1,chapter.to)}:state.script;
   const active=await this.begin(id,'Generando la narración del guion revisado…');
   void this.speak(active,script,input,voice,cuts.plan.clips,chapter);
   return {job:active.job};
  });
 }
 private async speak(active:NonNullable<ScriptEditing['active']>,script:EditingScript,input:z.infer<typeof EditingVoiceInput>,voice:Awaited<ReturnType<VoiceProvider['list']>>[number],clips:Parameters<typeof assembleNarratedCuts>[0]['clips'],chapter?:EditingChapter){const {id,controller}=active,signal=controller.signal;const folder=this.file(id,'editing-voice-cache');let unpublished:string|undefined;try{await mkdir(folder,{recursive:true});const settings=await this.engine.settings(),files:string[]=[],timing:BlockTiming[]=[];let samples=0;const deliveryRecipe=createHash('sha256').update(await readFile(fileURLToPath(new URL('../python/synthesize_voice.py',import.meta.url)))).digest('hex');const signature=await this.voice.signature(voice);for(const [i,unit] of script.units.entries()){await this.current(id,script.revision);await this.progress(active,Math.floor(i/script.units.length*95),`Narrando bloque ${i+1} de ${script.units.length}.`);const clip=clips[i],original=clip.sourceAudio!==undefined;
   const silenceSamples=Math.max(Math.round((clip.end-clip.start)*48000),protectedEndFrames(clip)*1600);
   const key=digest(original?{recipe:'silence-v1',samples:silenceSamples}:{recipe:1,deliveryRecipe,text:unit.text,signature,speed:input.speed}),file=path.join(folder,key+'.wav');let valid=false;try{valid=(await readFile(file+'.sha256','utf8'))===createHash('sha256').update(await readFile(file)).digest('hex');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
   if(!valid){const tmp=path.join(folder,key+'.tmp.wav'),normalized=path.join(folder,key+'.ready.wav');try{
    if(original){
     await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','lavfi','-i','anullsrc=r=48000:cl=mono','-af',`atrim=end_sample=${silenceSamples}`,'-c:a','pcm_s16le',normalized],signal);
    }else{
     await this.voice.synthesize(voice,unit.text,input.speed,tmp,signal,'storyteller');
     await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-i',tmp,'-ar','48000','-ac','1','-c:a','pcm_s16le',normalized],signal);
    }await replaceFile(normalized,file);await writeFile(file+'.sha256',createHash('sha256').update(await readFile(file)).digest('hex'));}finally{await rm(tmp,{force:true});await rm(normalized,{force:true});}}const start=samples;
   samples+=pcmSamples(await readFile(file));
   timing.push({unitId:unit.id,start:start/48000,end:samples/48000});
   files.push(key+'.wav');
  }
   await writeFile(path.join(folder,'join.txt'),files.map(f=>`file '${f}'`).join('\n'));const out=path.join(folder,'narration-'+randomUUID()+'.wav');unpublished=out;await command(settings.ffmpegPath,['-v','error','-nostdin','-y','-f','concat','-safe','1','-i','join.txt','-c:a','pcm_s16le',out],signal,'',folder);const seconds=await this.duration(out,signal);if(Math.abs(seconds-samples/48000)>.002)throw Error('La narración no conserva la duración de todos sus bloques.');await this.current(id,script.revision);await this.write(id,'editing-narration.json',{revision:randomUUID(),scriptRevision:script.revision,seconds,chapter,timing,options:input,file:path.relative(this.projects.folder(id),out),sha256:await hashRenderFile(out)} satisfies Narration);unpublished=undefined;await this.progress(active,100,'Narración completa. Puedes descargarla o unirla con los cortes sin audio original.');await this.terminal(active);
 }catch(e){await this.terminal(active,e);}finally{if(unpublished)await rm(unpublished,{force:true}).catch(()=>{});}}
 private async duration(file:string,signal:AbortSignal){const settings=await this.engine.settings(),probe=JSON.parse(await command(settings.ffprobePath,['-v','error','-show_entries','format=duration','-of','json',file],signal));const seconds=Number(probe.format.duration);if(!Number.isFinite(seconds)||seconds<=0)throw Error('Duración de archivo no válida.');return seconds;}
 private async mountContext(id:string,revision:string,keepFullCuts=false){
  const state=await this.state(id),cuts=await this.cuts.state(id);
  if(!state.script||state.script.revision!==revision||state.stale||!state.result?.reviewed||!state.narration||
     !cuts.plan||cuts.stale||cuts.plan.scriptRevision!==state.script.revision||
     state.result.reviewedCutRevision&&state.result.reviewedCutRevision!==cuts.plan.revision){
   throw new ProjectError('Revisa los cortes y genera la voz actual antes de preparar el montaje.',409);
  }
  const narration=state.narration;
  if(!narration.timing)throw new ProjectError('Genera de nuevo la narración para recuperar los tiempos. Se reutiliza el audio compatible.',409);
  const chapter=cuts.plan.chapter;
  const units=chapter?state.script.units.slice(chapter.from-1,chapter.to):state.script.units;
  const clips=cuts.plan.clips;
  const plan=planNarratedCuts({units,clips,timing:narration.timing,expectedFrames:frameCounts(clips),keepFullCuts});
  const token=digest({cuts:cuts.plan.revision,voice:narration.revision,plan,keepFullCuts});
  return {state,script:state.script,narration,cuts,units,clips,plan,token};
 }
 async previewMount(id:string,revision:string,keepFullCuts=false){
  const {plan,clips,token}=await this.mountContext(id,revision,keepFullCuts);
  return {token,keepFullCuts,blocks:plan.map(({timeline,affected,issue},index)=>({...timeline,affected,issue,
   requested:{start:clips[index].start,end:clips[index].end},required:clips[index].required}))};
 }
 async transitionSample(id:string,revision:string,token:string,boundary:number,keepFullCuts=false){
  const context=await this.mountContext(id,revision,keepFullCuts);
  if(token!==context.token||!Number.isInteger(boundary)||!context.plan.some(block=>block.affected.some(item=>item.boundary===boundary))){
   throw new ProjectError('Cambió el empalme. Actualiza la vista previa.',409);
  }
  if(!context.cuts.result||context.cuts.resultStale)throw new ProjectError('Exporta los cortes sin audio para poder reproducir este empalme.',409);
  const video=await this.cuts.media(id,context.cuts.result.runId),folder=this.file(id,'editing-transition-'+randomUUID());
  await mkdir(folder,{recursive:true});
  try{
   const settings=await this.engine.settings(),out=path.join(folder,'empalme.mp4');
   await renderTransitionSample(settings.ffmpegPath,video,out,context.plan[boundary-1],context.plan[boundary],AbortSignal.timeout(60000));
   if((await this.mountContext(id,revision,keepFullCuts)).token!==token)throw new ProjectError('Cambió el empalme. Actualiza la vista previa.',409);
   return {out,cleanup:()=>rm(folder,{recursive:true,force:true})};
  }catch(error){await rm(folder,{recursive:true,force:true});throw error;}
 }
 async combine(id:string,input:string|z.infer<typeof MountRequest>){
  return this.lock(async()=>{
   const request=typeof input==='string'?{revision:input}:input;
   const {state,script,narration,cuts,units,clips,plan,token}=await this.mountContext(id,request.revision,request.keepFullCuts);
   if(!cuts.result||cuts.resultStale)throw new ProjectError('Exporta los cortes sin audio antes de unir.',409);
   const failure=plan.findIndex(block=>block.issue);
   if(failure!==-1)throw new ProjectError(`Bloque ${(cuts.plan?.chapter?.from??1)+failure}: ${plan[failure].issue}`,409);
   const conflicts=new Set(plan.flatMap(block=>block.affected.map(item=>item.boundary)));
   if((conflicts.size||request.planToken)&&request.planToken!==token)throw new ProjectError('Revisa la vista previa actual antes de montar.',409);
   const choices=new Map(request.transitions?.map(({boundary,choice})=>[boundary,choice]));
   if(choices.size!==(request.transitions?.length??0)||[...conflicts].some(boundary=>!choices.has(boundary))||
      [...choices.keys()].some(boundary=>!conflicts.has(boundary))){
    throw new ProjectError('Decide los empalmes que afectan un momento imprescindible antes de montar.',409);
   }
   const selected=clips.map((clip,index)=>choices.get(index)==='cut'?{...clip,transition:'cut' as const}:clip);
   const active=await this.begin(id,'Preparando el montaje por bloques del guion…');
   void this.join(active,script,narration,cuts.result.runId,state.result!.source,units,selected,request.keepFullCuts??false);
   return {job:active.job};
  });
 }
 private async join(active:NonNullable<ScriptEditing['active']>,script:EditingScript,narration:Narration,run:string,source:string,units:EditingUnit[],clips:Parameters<typeof assembleNarratedCuts>[0]['clips'],keepFullCuts:boolean){
  const {id,controller}=active,signal=controller.signal;
  const file='editing-final-'+randomUUID()+'.mp4',out=this.file(id,file);
  let published=false;
  try{
   const video=await this.cuts.media(id,run),audio=this.file(id,narration.file),settings=await this.engine.settings();
   const movie=await this.projects.media(id);
   const videoHash=await hashRenderFile(video);
   if(await hashRenderFile(audio)!==narration.sha256)throw Error('La narración guardada cambió.');
   const timeline=await assembleNarratedCuts({
    settings,video,audio,movie,out,units,clips,timing:narration.timing??[],expectedFrames:frameCounts(clips),keepFullCuts,
    folder:this.file(id,'editing-mount-'+digest({source,run,videoHash,voice:narration.revision,clips,keepFullCuts,recipe:5})),signal,
    onProgress:async(index,total)=>this.progress(active,Math.floor(index/total*95),`Ajustando imagen y narración: bloque ${index+1} de ${total}.`)
   });
   if(await hashRenderFile(video)!==videoHash||await hashRenderFile(audio)!==narration.sha256)throw Error('Los archivos del montaje cambiaron durante la exportación.');
   await this.current(id,script.revision);
   const currentEditing=await this.state(id);
   if(currentEditing.stale)throw Error('La transcripción cambió antes de publicar el montaje.');
   const currentCuts=await this.cuts.state(id),currentVoice=await this.read<Narration>(id,'editing-narration.json');
   if(currentCuts.stale||currentCuts.resultStale||currentCuts.result?.runId!==run||currentVoice?.revision!==narration.revision)throw Error('Los cortes o la voz cambiaron antes de terminar.');
   signal.throwIfAborted();
   await this.write(id,'editing-combined.json',{revision:randomUUID(),scriptRevision:script.revision,file,cutRevision:run,voiceRevision:narration.revision,timeline} satisfies Combined);
   published=true;
   await this.progress(active,100,'Montaje con la narración alineada por bloques listo para revisar.');
   await this.terminal(active);
  }catch(error){if(!published)await rm(out,{force:true}).catch(()=>{});await this.terminal(active,error);}
 }
 async frame(id:string,unitId:string,number:number){if(!Number.isInteger(number)||number<0||number>2)throw new ProjectError('Fotograma inválido.',404);const state=await this.state(id),match=state.result?.matches.find(m=>m.unitId===unitId);if(state.stale||!match)throw new ProjectError('La escena no está disponible para el guion actual.',409);const file=this.file(id,'editing-frame-'+digest({source:state.result!.source,start:match.start,end:match.end,number})+'.jpg');try{const bytes=await readFile(file);if(bytes.length>=32&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217)return file;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}await extractSceneFrame((await this.engine.settings()).ffmpegPath,await this.projects.media(id),match,frameTimes(match.start,match.end)[number],file,AbortSignal.timeout(60000));return file;}
 async media(id:string,kind:'voice'|'combined'){const state=await this.state(id),record=kind==='voice'?state.narration:state.combined;if(!record)throw new ProjectError('Archivo no disponible.',404);return this.file(id,record.file);}
}
