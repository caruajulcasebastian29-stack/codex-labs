import {sourceSignature} from './render-cache';
import {EditingSignalReader,editingVideoFilter,editingAudioFilter} from './editing-signals';
import {replaceFile} from './atomic-files';
import {parseSrt} from './subtitle-import';
import {spawn, type ChildProcess} from 'node:child_process';
import {access,mkdir,readFile,writeFile,rm,statfs,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import type {Engine} from './engine';
import {Projects,ProjectError} from './projects';
import {AnalysisOptionsSchema,type AnalysisOptions,type AnalysisJob,type AnalysisResult,type AnalysisState,type TranscriptSegment,type Shot} from '../../shared/src/types';
const worker=fileURLToPath(new URL('../python/transcribe.py',import.meta.url));
const root=fileURLToPath(new URL('../..',import.meta.url));
const timestamp=()=>new Date().toISOString();
const idle=():AnalysisJob=>({status:'idle',phase:'idle',progress:0,message:'Aún no se ha analizado esta película.',updatedAt:timestamp()});
const prepareDialogue='Abre Inicio → Preparar mi equipo → Entender los diálogos.';
const transcriptionMessage=(message:string)=>message.replace(/Ejecuta npm run setup:ai\.?/gi,prepareDialogue).slice(0,1400);
const transcriptionFailure=(error:unknown)=>{const failure=error as Error&{code?:string};return failure.code==='ENOENT'?'No se encontró el ejecutable de Python configurado. '+prepareDialogue:transcriptionMessage(failure.message||'El transcriptor terminó sin diagnóstico.');};
export function makeShots(times:number[],duration:number):Shot[]{const cuts=[0,...times.filter(t=>Number.isFinite(t)&&t>0&&t<duration).sort((a,b)=>a-b)];const clean=cuts.filter((t,i)=>i===0||t-cuts[i-1]>=0.15);return clean.map((start,i)=>({id:`shot-${i+1}`,start,end:clean[i+1]??duration}));}
export function srt(result:AnalysisResult){const time=(n:number)=>{const ms=Math.round(n*1000);return `${String(Math.floor(ms/3600000)).padStart(2,'0')}:${String(Math.floor(ms/60000)%60).padStart(2,'0')}:${String(Math.floor(ms/1000)%60).padStart(2,'0')},${String(ms%1000).padStart(3,'0')}`;};return result.transcript.map((s,i)=>`${i+1}\n${time(s.start)} --> ${time(s.end)}\n${s.text.replace(/\r/g,'')}\n`).join('\n');}
export class Analysis {
 private children=new Set<ChildProcess>();
 private ranging=false;
 private changingTranscript=false;
 shutdown(){if(this.active)this.active.cancelled=true;for(const child of this.children)child.kill('SIGKILL');}
 private active:{id:string;job:AnalysisJob;cancelled:boolean;child?:ChildProcess}|null=null;
 constructor(private engine:Engine,private projects:Projects){}
 private model(){return process.env.WHISPER_MODEL_DIR||path.join(this.engine.directory,'models','small');}
 private async python(){if(process.env.PYTHON_PATH)return process.env.PYTHON_PATH;const local=path.join(root,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');try{await access(local);return local;}catch{return process.platform==='win32'?'python':'python3';}}
 /** Cache compatibility from local tool/model metadata, not a cryptographic model-integrity claim. */
 async cacheIdentity(options:AnalysisOptions):Promise<string>{
  const settings=await this.engine.settings();
  const ffmpeg=await this.engine.binary(settings.ffmpegPath);
  const identity:{[key:string]:unknown}={version:1,options,ffmpeg:{path:settings.ffmpegPath,version:ffmpeg.version??null,available:ffmpeg.ok}};
  if(options.dialogue){
   const directory=path.resolve(this.model());
   const files:Record<string,unknown>={};
   for(const name of ['model.bin','config.json','tokenizer.json','vocabulary.json','vocabulary.txt','preprocessor_config.json']){
    try{const s=await stat(path.join(directory,name));files[name]={size:s.size,mtime:s.mtimeMs,ctime:s.ctimeMs};}
    catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;files[name]=null;}
   }
   const python=await this.python();let runtime:unknown={available:false};const lines:string[]=[];
   try{
    const check=[
     'import importlib.metadata as m,json,sys',
     "names=['faster-whisper','ctranslate2','tokenizers','numpy']",
     'versions={}',
     'for name in names:',
     ' try: versions[name]=m.version(name)',
     ' except m.PackageNotFoundError: versions[name]=None',
     "print(json.dumps({'python':sys.version,'packages':versions}))"
    ].join('\n');
    await this.process(python,['-c',check],line=>lines.push(line),undefined,10000);
    runtime=JSON.parse(lines.at(-1)??'null');
   }catch{runtime={available:false};}
   identity.whisper={directory,files,worker:createHash('sha256').update(await readFile(worker)).digest('hex'),python,runtime};
  }
  return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
 }
 private async write(id:string,name:string,data:unknown){const dir=this.projects.folder(id);const temp=path.join(dir,`.${name}.${randomUUID()}.tmp`);try{await writeFile(temp,JSON.stringify(data,null,2));await replaceFile(temp,path.join(dir,name));}finally{await rm(temp,{force:true});}}
 async state(id:string):Promise<AnalysisState>{await this.projects.get(id);let job=idle(),result:AnalysisResult|null=null;for(const name of ['analysis-job.json','analysis.json']){try{const data=JSON.parse(await readFile(path.join(this.projects.folder(id),name),'utf8'));if(name==='analysis.json'){if(data.projectId!==id||!Array.isArray(data.shots)||!Array.isArray(data.transcript))throw Error();result=data;}else job=data;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw new ProjectError('No se pudo leer el análisis guardado.',500);}}
  if(this.active?.id===id)job={...this.active.job};else if(job.status==='running'){job=JSON.parse(await readFile(path.join(this.projects.folder(id),'analysis-job.json'),'utf8'));if(job.status==='running')job={...job,status:'interrupted',message:'El motor se cerró durante el análisis. Puedes volver a iniciarlo.'};else if(job.status==='completed')result=JSON.parse(await readFile(path.join(this.projects.folder(id),'analysis.json'),'utf8'));}return {job,result,revision:result?createHash('sha256').update(JSON.stringify(result)).digest('hex'):null};}
 async capabilities(signal?:AbortSignal){
  const lines:string[]=[];
  const result=()=>{for(const line of [...lines].reverse()){try{const value=JSON.parse(line);if(value&&typeof value==='object'&&('ready'in value||'error'in value))return value;}catch{}}return null;};
  try{
   signal?.throwIfAborted();
   await this.process(await this.python(),[worker,'--model-dir',this.model(),'--check'],line=>lines.push(line),undefined,30000,signal);
   const value=result();
   return {ready:value?.ready===true,message:transcriptionMessage(value?.error||value?.message||(value?.ready===true?'Transcriptor local disponible.':'El transcriptor no confirmó su estado. '+prepareDialogue))};
  }catch(error){
   if(signal?.aborted)signal.throwIfAborted();
   const failure=error as Error&{code?:string};if(failure.message==='Cancelado')throw error;
   const detail=result()?.error;
   if(typeof detail==='string'&&detail.trim())return {ready:false,message:transcriptionMessage(detail)};
   if(failure.code==='ENOENT')return {ready:false,message:'No se encontró el ejecutable de Python configurado. '+prepareDialogue};
   if(failure.code==='ANALYSIS_TIMEOUT'||/agotó el tiempo|timed?\s*out|timeout/i.test(failure.message))return {ready:false,message:'La comprobación del transcriptor tardó más de 30 segundos; esto no confirma que falten componentes. Puedes retomar el procesamiento. Los avances guardados se conservan.'};
   return {ready:false,message:'El transcriptor no pudo iniciarse. '+transcriptionMessage(failure.message||'No se recibió un diagnóstico.')};
  }
 }
 private process(command:string,args:string[],onLine:(line:string)=>void,job?:NonNullable<Analysis['active']>,timeout=24*60*60*1000,signal?:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{if(job?.cancelled||signal?.aborted){reject(new Error('Cancelado'));return;}const child=spawn(command,args,{windowsHide:true,stdio:['ignore','pipe','pipe']});this.children.add(child);if(job)job.child=child;let buffer='',tail='',failed:Error|null=null;const abort=()=>{failed=new Error('Cancelado');child.kill('SIGKILL');};signal?.addEventListener('abort',abort,{once:true});const timer=setTimeout(()=>{failed=Object.assign(new Error('Se agotó el tiempo de procesamiento.'),{code:'ANALYSIS_TIMEOUT'});child.kill('SIGKILL');},timeout);
   child.stdout.on('data',chunk=>{buffer+=chunk.toString();if(buffer.length>1024*1024){failed=new Error('La salida del analizador excedió el límite de seguridad.');child.kill('SIGKILL');return;}const lines=buffer.split(/[\r\n]+/);buffer=lines.pop()||'';try{for(const line of lines)onLine(line);}catch(e){failed=e as Error;child.kill('SIGKILL');}});
   child.stderr.on('data',chunk=>{tail=(tail+chunk.toString()).slice(-3000);});child.on('error',e=>{this.children.delete(child);clearTimeout(timer);signal?.removeEventListener('abort',abort);reject(e);});child.on('close',code=>{this.children.delete(child);clearTimeout(timer);signal?.removeEventListener('abort',abort);if(job)job.child=undefined;try{if(buffer)onLine(buffer);}catch(e){failed??=e as Error;}if(failed)reject(failed);else if(code!==0)reject(new Error(tail||'No se pudo ejecutar el procesamiento local.'));else resolve();});
  });
 }
 /** Reads a bounded source interval. Results and all evidence times refer to the original movie. */
 async analyzeRange(id:string,options:AnalysisOptions,start:number,end:number,signal:AbortSignal,onProgress?:(phase:string,progress:number,message:string)=>void):Promise<AnalysisResult>{
  if(this.active||this.ranging||this.changingTranscript)throw new ProjectError('Ya hay un análisis en curso.',409);
  this.ranging=true;
  let temp='';
  const update=(phase:string,progress:number,message:string)=>onProgress?.(phase,Math.min(100,Math.max(0,Math.round(progress))),message);
  try{
   signal.throwIfAborted();
   const project=await this.projects.get(id);
   options=AnalysisOptionsSchema.parse(options);
   if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||end>project.duration+0.001||end-start>660)throw new ProjectError('El intervalo debe estar dentro de la película y no superar once minutos.');
   if(options.dialogue&&project.audioTracks.length&&!project.audioTracks.some(t=>t.index===options.audioIndex))throw new ProjectError('Selecciona una pista de audio válida.');
   const source=await this.projects.media(id),settings=await this.engine.settings(),duration=end-start;
   temp=path.join(this.projects.folder(id),'.analysis-range-'+randomUUID());await mkdir(temp);
   const formats=['-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,mpegts,ogg,asf,mpeg'];
   const interval=['-threads','2','-ss',String(start),'-t',String(duration),...formats,'-i',source];
   signal.throwIfAborted();
   update('shots',0,'Detectando planos del bloque…');const cuts:number[]=[];
   await this.process(settings.ffmpegPath,['-hide_banner','-loglevel','error','-nostdin','-filter_threads','1',...interval,'-map','0:V:0','-an','-vf',`setpts=PTS-STARTPTS,scale=320:-2,select='gt(scene,${options.threshold})',metadata=print:file=-`,'-fps_mode','vfr','-progress','pipe:1','-f','null','-'],line=>{const match=line.match(/pts_time:([\d.]+)/);if(match)cuts.push(Number(match[1]));if(line.startsWith('out_time_us='))update('shots',Number(line.slice(12))/1e6/duration*40,'Detectando planos del bloque…');},undefined,24*60*60*1000,signal);
   const token=(n:number)=>Math.round(n*1e6).toString(36),prefix=`range-${token(start)}-${token(end)}`;
   const shots=makeShots(cuts,duration).map(s=>({...s,id:`${prefix}-${s.id}`,start:s.start+start,end:s.end+start}));
   const transcript:TranscriptSegment[]=[];
   const dialogueStatus:AnalysisResult['dialogueStatus']=options.dialogue?(project.audioTracks.length?'done':'no_audio'):'skipped';
   if(options.dialogue&&project.audioTracks.length){
    // The real worker validates imports and model files itself. Re-importing
    // the same native libraries in a separate 30-second probe every block
    // could report a slow import as missing after earlier blocks succeeded.
    signal.throwIfAborted();
    const disk=await statfs(temp);if(disk.bavail*disk.bsize<duration*32000+256*1024**2)throw new Error('No hay espacio suficiente para el audio temporal de este bloque.');
    const audio=path.join(temp,'audio.wav');
    update('audio',40,'Preparando solo el audio de este bloque…');
    await this.process(settings.ffmpegPath,['-v','error','-nostdin',...interval,'-map',`0:${options.audioIndex}`,'-vn','-ac','1','-ar','16000','-c:a','pcm_s16le','-progress','pipe:1',audio],line=>{if(line.startsWith('out_time_us='))update('audio',40+Number(line.slice(12))/1e6/duration*10,'Preparando solo el audio de este bloque…');},undefined,24*60*60*1000,signal);
    let done=false,workerError='';
    update('dialogue',50,'Transcribiendo los diálogos del bloque…');
    await this.process(await this.python(),[worker,'--model-dir',this.model(),'--audio',audio,'--language',options.language],line=>{
     let event;try{event=JSON.parse(line);}catch{return;}
     if(event.error){workerError=transcriptionMessage(String(event.error));throw new Error(workerError);}
     if(event.done)done=true;
     if(event.progress!==undefined&&Number.isFinite(event.progress))update('dialogue',50+event.progress*49,'Transcribiendo los diálogos del bloque…');
     if(event.segment){const s=event.segment;
      if(Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start&&s.start<duration&&s.end>0&&typeof s.text==='string'){
       let a=Math.max(0,s.start)+start,b=Math.min(duration,s.end)+start;
       const words:TranscriptSegment['words']=Array.isArray(s.words)?s.words.filter((w:TranscriptSegment['words'][number])=>Number.isFinite(w.start)&&Number.isFinite(w.end)&&w.end>w.start&&w.end>0&&w.start<duration&&typeof w.text==='string').map((w:TranscriptSegment['words'][number])=>({text:w.text,start:Math.max(0,w.start)+start,end:Math.min(duration,w.end)+start})):[];
       if(words.length){a=Math.min(a,...words.map(w=>w.start));b=Math.max(b,...words.map(w=>w.end));}
       transcript.push({id:`${prefix}-line-${token(a)}-${token(b)}-${transcript.length+1}`,start:a,end:b,text:s.text,words,language:typeof s.language==='string'?s.language:options.language});
      }
     }
    },undefined,24*60*60*1000,signal).catch(e=>{throw new Error(workerError||transcriptionFailure(e));});
    if(!done)throw new Error('La transcripción del bloque terminó sin confirmar sus resultados.');
   }
   signal.throwIfAborted();update('done',100,'Bloque analizado; preparando su guardado…');
   return {schemaVersion:1,projectId:id,createdAt:timestamp(),options,shots,transcript,dialogueStatus};
  }finally{try{if(temp)await rm(temp,{recursive:true,force:true});}finally{this.ranging=false;}}
 }
 /** The orchestrator publishes only a complete analysis after checking its source revision. */
 async publish(id:string,result:AnalysisResult){
  if(this.active||this.ranging||this.changingTranscript)throw new ProjectError('Espera a que termine el análisis.',409);
  await this.projects.get(id);
  if(result.projectId!==id)throw new ProjectError('El análisis no pertenece a este proyecto.');
  await this.write(id,'analysis.json',result);
 }
 async start(id:string,options:AnalysisOptions){
  if(this.active||this.ranging||this.changingTranscript)throw new ProjectError('Ya hay un análisis en curso. Espera o cancélalo desde su proyecto.',409);
  const project=await this.projects.get(id);
  if(this.active||this.ranging||this.changingTranscript)throw new ProjectError('Ya hay un análisis en curso.',409);
  if(options.dialogue&&project.audioTracks.length&&!project.audioTracks.some(t=>t.index===options.audioIndex))throw new ProjectError('Selecciona una pista de audio válida.');
  const job={id,job:{status:'running',phase:'preparing',progress:0,message:'Preparando análisis local…',updatedAt:timestamp()} as AnalysisJob,cancelled:false};this.active=job;
  try{await this.write(id,'analysis-job.json',job.job);}catch(e){this.active=null;throw e;}
  void this.run(job,options).catch(()=>{});return {job:job.job};
 }
 async cancel(id:string){await this.projects.get(id);if(this.active?.id!==id)throw new ProjectError('No hay un análisis activo en este proyecto.',409);this.active.cancelled=true;this.active.child?.kill('SIGKILL');return {message:'Cancelación solicitada.'};}
 private async run(job:NonNullable<Analysis['active']>,options:AnalysisOptions){
  const {id}=job;let terminal:AnalysisJob|undefined;const temp=path.join(this.projects.folder(id),'.analysis-'+randomUUID());
  const update=(phase:string,progress:number,message:string)=>{Object.assign(job.job,{phase,progress:Math.min(99,Math.max(0,Math.round(progress))),message,updatedAt:timestamp()});};
  try{
   const p=await this.projects.get(id),source=await this.projects.media(id),settings=await this.engine.settings();await mkdir(temp);
   if(job.cancelled)throw new Error('Cancelado');
   const audioIndex=options.audioIndex??p.audioTracks[0]?.index;
   const sourceKey=await sourceSignature(source);
   const ffmpeg=await this.engine.binary(settings.ffmpegPath);
   const shotIdentity=createHash('sha256').update(JSON.stringify({
    recipe:1,sourceKey,duration:p.duration,audioIndex,threshold:options.threshold,ffmpeg
   })).digest('hex');
   const shotFile='analysis-shots-'+shotIdentity+'.json';
   let shotData:Pick<AnalysisResult,'shots'|'editingSignals'>|undefined;
   try {
    const data=JSON.parse(await readFile(path.join(this.projects.folder(id),shotFile),'utf8'));
    if(Array.isArray(data?.shots)&&data.shots.length&&data.editingSignals?.version===1) {
     shotData={shots:data.shots,editingSignals:data.editingSignals};
    }
   }catch(error){
    if(!(error instanceof SyntaxError)&&(error as NodeJS.ErrnoException).code!=='ENOENT')throw error;
   }
   if(!shotData){
    update('shots',1,'Detectando planos, pantallas negras y silencios…');
    const signals=new EditingSignalReader(p.duration,audioIndex!==undefined);
    // metadata is printed to stdout; neither network protocols nor playlist demuxers are accepted.
    await this.process(settings.ffmpegPath,['-hide_banner','-loglevel','error','-nostdin','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,mpegts,ogg,asf,mpeg','-i',source,'-map','0:V:0',...(audioIndex===undefined?['-an']:['-map',`0:${audioIndex}`,'-af',editingAudioFilter]),'-vf',editingVideoFilter(options.threshold),'-fps_mode','vfr','-progress','pipe:1','-f','null','-'],line=>{signals.line(line);if(line.startsWith('out_time_us='))update('shots',1+Number(line.slice(12))/1e6/p.duration*39,'Midiendo planos, negro y silencios…');},job);
    if(job.cancelled)throw new Error('Cancelado');
    if(await sourceSignature(source)!==sourceKey)throw new Error('La película cambió durante el análisis.');
    shotData={shots:makeShots(signals.cuts,p.duration),editingSignals:signals.finish()};
    await this.write(id,shotFile,shotData);
   }else{
    update('shots',39,'Usando los planos, pantallas negras y silencios ya medidos.');
   }
   const transcript:TranscriptSegment[]=[];
   const dialogueStatus:AnalysisResult['dialogueStatus']=options.dialogue?(p.audioTracks.length?'done':'no_audio'):'skipped';
   if(options.dialogue&&p.audioTracks.length){
    const identity=await this.cacheIdentity(options);
    const checkpoint=path.join(this.projects.folder(id),'dialogue-checkpoints',
     createHash('sha256').update(JSON.stringify({identity,sourceKey,audioIndex:options.audioIndex,audioRecipe:1})).digest('hex'));
    if(job.cancelled)throw new Error('Cancelado');
    const disk=await statfs(temp);if(disk.bavail*disk.bsize<p.duration*32000+256*1024**2)throw new Error('No hay espacio suficiente para el audio temporal. Libera espacio y vuelve a intentar.');
    update('audio',40,'Preparando la pista de audio seleccionada…');const audio=path.join(temp,'audio.wav');
    await this.process(settings.ffmpegPath,['-v','error','-nostdin','-protocol_whitelist','file,pipe','-format_whitelist','mov,matroska,webm,avi,mpegts,ogg,asf,mpeg','-i',source,'-map',`0:${options.audioIndex}`,'-vn','-t',String(p.duration),'-af','aresample=16000:async=1:first_pts=0','-ac','1','-ar','16000','-c:a','pcm_s16le','-progress','pipe:1',audio],line=>{if(line.startsWith('out_time_us='))update('audio',40+Number(line.slice(12))/1e6/p.duration*10,'Preparando la pista de audio seleccionada…');},job);
    update('dialogue',50,'Transcribiendo diálogos en este equipo…');let workerError='';let done=false;
    await this.process(await this.python(),[worker,'--model-dir',this.model(),'--audio',audio,'--language',options.language,'--checkpoint-dir',checkpoint],line=>{let event;try{event=JSON.parse(line);}catch{return;}if(event.error){workerError=transcriptionMessage(String(event.error));throw new Error(workerError);}if(event.done)done=true;if(event.progress!==undefined)update('dialogue',50+Number(event.progress)*49,'Transcribiendo diálogos. Se reutilizan los minutos guardados.');if(event.segment){const s=event.segment;if(Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start&&s.start<p.duration&&typeof s.text==='string')transcript.push({...s,id:`line-${transcript.length+1}`,start:Math.max(0,s.start),end:Math.min(p.duration,s.end)});}},job).catch(e=>{throw new Error(workerError||transcriptionFailure(e));});
    if(!done)throw new Error('La transcripción terminó sin confirmar sus resultados.');
   }
   if(job.cancelled)throw new Error('Cancelado');
   if(await sourceSignature(source)!==sourceKey)throw new Error('La película cambió durante el análisis.');
   const result:AnalysisResult={schemaVersion:1,projectId:id,createdAt:timestamp(),options,...shotData,transcript,dialogueStatus};
   await this.write(id,'analysis.json',result);terminal={status:'completed',phase:'done',progress:100,message:`Análisis guardado: ${shotData.shots.length} ${shotData.shots.length===1?'plano':'planos'} y ${transcript.length} fragmentos de diálogo.`,updatedAt:timestamp()};
  }catch(e){terminal={...job.job,status:job.cancelled?'cancelled':'failed',message:job.cancelled?'Análisis cancelado. Se conservan los resultados anteriores.':(e as Error).message.slice(0,500),updatedAt:timestamp()};}
  finally{try{await rm(temp,{recursive:true,force:true});await this.write(id,'analysis-job.json',terminal??job.job);}finally{this.active=null;}}
 }
 async importSubtitles(id:string,content:string,filename:string,expectedRevision:string){
  if(this.active||this.ranging||this.changingTranscript)throw new ProjectError('Espera a que termine el análisis o la corrección.',409);
  this.changingTranscript=true;
  try{
   const project=await this.projects.get(id),state=await this.state(id);
   if(!state.result)throw new ProjectError('Primero analiza los planos de esta película.',409);
   if(state.revision!==expectedRevision)throw new ProjectError('El análisis cambió. Actualiza la vista antes de importar los subtítulos.',409);
   const transcript=parseSrt(content,project.duration);
   const name=filename.split(/[\\/]/).pop()!.replace(/[\x00-\x1f]/g,'').slice(0,240);
   if(!name.toLowerCase().endsWith('.srt'))throw new ProjectError('Selecciona un archivo SRT.');
   const backup='analysis-history/'+randomUUID()+'.json';
   await mkdir(path.join(this.projects.folder(id),'analysis-history'),{recursive:true});
   await writeFile(path.join(this.projects.folder(id),backup),JSON.stringify(state.result,null,2),{flag:'wx'});
   const result:AnalysisResult={...state.result,transcript,dialogueStatus:'done',transcriptSource:{kind:'srt',filename:name,importedAt:timestamp(),sha256:createHash('sha256').update(content).digest('hex'),previousAnalysisFile:backup}};
   await this.write(id,'analysis.json',result);
   return {result,revision:createHash('sha256').update(JSON.stringify(result)).digest('hex')};
  }finally{this.changingTranscript=false;}
 }
 async edit(id:string,lineId:string,text:string){
  if(this.active?.id===id||this.ranging||this.changingTranscript)throw new ProjectError('Espera a que termine el análisis o la corrección.',409);
  this.changingTranscript=true;
  try{const state=await this.state(id);const segment=state.result?.transcript.find(s=>s.id===lineId);if(!segment||!state.result)throw new ProjectError('Diálogo no encontrado.',404);segment.text=text;segment.edited=true;segment.words=[];await this.write(id,'analysis.json',state.result);return state.result;}finally{this.changingTranscript=false;}
 }
}
