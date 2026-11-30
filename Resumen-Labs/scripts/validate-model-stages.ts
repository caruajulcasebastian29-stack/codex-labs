// Real local inference on small technical inputs; not a movie quality review.
import {readFile,writeFile,mkdir,mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
import {OllamaStoryModel,generateStoryAnswer} from '../server/src/story';
import {generateScriptAnswer,type SourceEvent} from '../server/src/script';
import {generateHighlightAnswer,type Unit} from '../server/src/highlights';
import {OllamaVisionModel,describeSampleFiles} from '../server/src/vision';
import {replaceFile} from '../server/src/atomic-files';
const output=path.resolve(process.argv[2]);const modelName=process.argv[3];const visual=process.argv[4]==='vision';
const report:Record<string,unknown>={success:false,status:'running',phase:'starting',model:modelName,syntheticInput:true,narrativeQualityVerified:false,scope:'Real local inference on short synthetic dialogue for map, script and highlights; optional three distinct generated-pattern frames for vision. Validates references, order and response structure, not film comprehension, clip quality or voice naturalness.'};
type Phase={name:string;status:'running'|'passed'|'failed';startedAt:string;elapsedMs?:number};
const phases:Phase[]=[];report.phases=phases;
let folder:string|undefined;const started=Date.now();
const clean=(value:unknown,limit=1000)=>String(value).replace(/https?:\/\/\S+/g,'[remote URL]').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,limit);
function errorDetails(error:unknown,depth=0):Record<string,unknown>{
 const value=error&&typeof error==='object'?error as Record<string,unknown>:{};
 return {name:clean(value.name??'Error',100),message:clean(value.message??error),...(typeof value.code==='string'?{code:clean(value.code,100)}:{}),...(value.cause&&depth<2?{cause:errorDetails(value.cause,depth+1)}:{})};
}
async function persist(){
 report.elapsedMs=Date.now()-started;report.updatedAt=new Date().toISOString();
 await mkdir(path.dirname(output),{recursive:true});const temporary=output+'.progress.tmp';await writeFile(temporary,JSON.stringify(report,null,2)+'\n');await replaceFile(temporary,output);
}
async function phase<T>(name:string,action:()=>Promise<T>):Promise<T>{
 const entry:Phase={name,status:'running',startedAt:new Date().toISOString()};phases.push(entry);report.phase=name;await persist();
 const began=Date.now();console.log(JSON.stringify({phase:name,status:'running',elapsedMs:Date.now()-started}));
 try{const result=await action();entry.status='passed';return result;}catch(error){entry.status='failed';throw error;}
 finally{entry.elapsedMs=Date.now()-began;await persist();console.log(JSON.stringify({...entry,totalElapsedMs:Date.now()-started}));}
}
async function ollamaDiagnostics(){
 const request=async(endpoint:'version'|'ps')=>{
  try{
   const response=await fetch('http://127.0.0.1:11434/api/'+endpoint,{signal:AbortSignal.timeout(5000),redirect:'error'});
   if(!response.ok)return {httpStatus:response.status};
   const text=await response.text();if(text.length>64000)return {error:'Diagnostic response exceeded the bounded metadata limit.'};
   const body=JSON.parse(text);
   return endpoint==='version'?{version:clean(body.version,100)}:{models:Array.isArray(body.models)?body.models.slice(0,16).map((model:Record<string,unknown>)=>({name:clean(model.name,200),digest:clean(model.digest,100),...Object.fromEntries(['size','size_vram','context_length'].filter(key=>typeof model[key]==='number'&&Number.isFinite(model[key])).map(key=>[key,model[key]]))})):[]};
  }catch(error){return {error:errorDetails(error)};}
 };
 const [version,processes]=await Promise.all([request('version'),request('ps')]);return {checkedAt:new Date().toISOString(),version,processes};
}
try{
 await persist();const signal=AbortSignal.timeout(1200000),model=new OllamaStoryModel();report.deadlineMs=1200000;
 const digest=await phase('model-identity',async()=>{const value=await model.identity(modelName);if(!value)throw Error('The requested local model is missing.');report.modelDigest=value;return value;});
 const lines=[{id:'work-3-line-401',start:1205,end:1209,text:'Ana dice: la puerta está cerrada y necesitamos una llave.',words:[],language:'es'},{id:'work-3-line-402',start:1210,end:1216,text:'Luis responde: buscaré la llave en la recepción.',words:[],language:'es'}];
 const mapped=await phase('map',async()=>{const result=await generateStoryAnswer(model,modelName,{task:'block_continuity',previousContextNotEvidence:{events:[{description:'Ana entró en el edificio.',uncertain:false}]},current:lines},lines,signal);
 if(!result.events.length)throw Error('The real model did not extract any event from the technical dialogue.');
 report.mapEvents=result.events;return result;});
 const events:SourceEvent[]=mapped.events.slice(0,2).map((event,i)=>({...event,id:'current-script-event-'+(i+1)}));
 const segments=await phase('script',async()=>{const result=await generateScriptAnswer(model,modelName,{format:'youtube',position:'inicio',isFinal:true,events:events.map(event=>({id:event.id,description:event.description,targetWords:35,dialogues:event.evidence.map(id=>({id,text:lines.find(line=>line.id===id)!.text}))}))},events,signal);
 if(result.length!==events.length||result.some((segment,i)=>segment.eventId!==events[i].id))throw Error('The script did not retain the requested sources and order.');
 report.scriptSegments=result;return result;});
 const units:Unit[]=lines.map(line=>({id:'d:'+line.id,start:line.start,end:line.end,text:line.text,kind:'dialogue'}));
 const options={model:modelName,count:4 as const,minSeconds:5,maxSeconds:30};
 await phase('highlights',async()=>{const moments=await generateHighlightAnswer(model,modelName,{...options,window:{start:1200,end:1290},evidence:units},units,1800,options,signal);
 report.highlightCandidates=moments.moments.map(moment=>({start:moment.start,end:moment.end,evidence:moment.evidence}));});
 if(visual){
  const files=await phase('visual-samples',async()=>{
   folder=await mkdtemp(path.join(os.tmpdir(),'real-vision-stage-'));const files:string[]=[],hashes:string[]=[];
   for(let index=0;index<3;index++){const file=path.join(folder,index+'.jpg');await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=96x64:r=10:d=1','-ss',String(index*.4),'-frames:v','1',file],{signal});files.push(file);hashes.push(createHash('sha256').update(await readFile(file)).digest('hex'));}
   if(new Set(hashes).size!==3)throw Error('The visual inference samples did not contain three distinct technical frames.');
   report.visualSamples={kind:'generated-test-pattern',count:3,distinctFrames:true,timesSeconds:[0,.4,.8],sha256:hashes};return files;
  });
  await phase('visual-inference',async()=>{const visualAnswer=await describeSampleFiles(new OllamaVisionModel(),modelName,files,'ffmpeg',signal);if(!visualAnswer.modelInvoked)throw Error('Informative technical samples did not reach the visual model.');report.visualDescription=visualAnswer;report.visualInferenceVerified=true;});
  await phase('uniform-sample-guard',async()=>{
   const flat=path.join(folder!,'uniform.jpg');await promisify(execFile)('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=96x64:d=0.1','-frames:v','1',flat],{signal});const guarded=await describeSampleFiles({models:async()=>[modelName],describe:async()=>{throw Error('Uniform samples must never reach inference.');}},modelName,[flat,flat,flat],'ffmpeg',signal);if(guarded.modelInvoked||guarded.evidenceQuality!=='insufficient_detail')throw Error('The uniform-image evidence guard failed.');report.blankSampleGuardVerified=true;
  });
 }
 await phase('final-model-identity',async()=>{if(await model.identity(modelName)!==digest)throw Error('The model changed during the technical check.');});
 report.referenceStagesVerified=true;report.success=true;report.status='completed';
}catch(error){report.status='failed';report.error=clean(error instanceof Error?error.message:error,2000);report.failure=errorDetails(error);process.exitCode=1;await persist();report.ollamaDiagnostics=await ollamaDiagnostics();}
finally{if(folder)await rm(folder,{recursive:true,force:true});await persist();console.log(JSON.stringify(report));}
