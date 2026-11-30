/** Technical endurance check only: synthetic silent video, no real AI inference. */
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {Engine} from '../server/src/engine';
import {Projects} from '../server/src/projects';
import {Analysis} from '../server/src/analysis';
import {Continuity} from '../server/src/continuity';
import {Processing} from '../server/src/processing';
import {command} from '../server/src/voices';
import type {AnalysisResult,MediaProject} from '../shared/src/types';

const directory=await mkdtemp(path.join(os.tmpdir(),'resumen-block-validation-'));
let active:Processing|undefined;
let sampling=false,peakNodeRss=process.memoryUsage().rss,peakTreeRss=0;
async function treeRss(pid:number):Promise<number>{
 try{
  const status=await readFile(`/proc/${pid}/status`,'utf8');
  const rss=Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]||0)*1024;
  const childText=await readFile(`/proc/${pid}/task/${pid}/children`,'utf8').catch(()=>'');
  const children=childText.trim().split(/\s+/).filter(Boolean).map(Number);
  return rss+(await Promise.all(children.map(treeRss))).reduce((a,b)=>a+b,0);
 }catch{return 0;}
}
const timer=setInterval(()=>{
 peakNodeRss=Math.max(peakNodeRss,process.memoryUsage().rss);
 if(!sampling){sampling=true;void treeRss(process.pid).then(rss=>{peakTreeRss=Math.max(peakTreeRss,rss);}).finally(()=>{sampling=false;});}
},100);
const started=Date.now();
try{
 const engine=new Engine(directory),projects=new Projects(engine),analysis=new Analysis(engine,projects);
 const id=randomUUID(),folder=projects.folder(id);await mkdir(folder,{recursive:true});
 const signal=AbortSignal.timeout(300000),source=path.join(folder,'source.mp4');
 await command('ffmpeg',['-v','error','-nostdin','-y','-f','lavfi','-i','testsrc2=size=64x64:rate=1','-t','7200','-an','-c:v','libx264','-preset','ultrafast','-threads','2','-pix_fmt','yuv420p',source],signal);
 const project:MediaProject={id,name:'Prueba técnica sintética de dos horas',originalName:'tecnico.mp4',sourceMediaId:'source.mp4',duration:7200,resolution:{width:64,height:64},fps:1,currentStage:2,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),schemaVersion:1,sizeBytes:(await stat(source)).size,videoCodec:'h264',container:'mp4',audioTracks:[]};
 await writeFile(path.join(folder,'project.json'),JSON.stringify(project));
 // No model inference: silent footage has no dialogue evidence. The fake
 // identity exercises checkpoint compatibility, never narrative quality.
 const continuity=new Continuity({models:async()=>['technical-no-inference'],identity:async()=> 'technical-fixture-v1',generate:async()=>{throw Error('This technical check must not request simulated narrative.');}});
 const options={analysis:{dialogue:false,audioIndex:null,language:'es' as const,threshold:0.3},model:'technical-no-inference',replaceExisting:false};
 active=new Processing(engine,projects,analysis,continuity);
 await active.start(id,options);
 const waitUntil=Date.now()+300000;
 let cancelSent=false;
 while(true){
  assert.ok(Date.now()<waitUntil,'Processing timed out');
  const state=await active.state(id);
  if(!cancelSent&&state.job.completedBlocks>=3&&state.job.status==='running'){cancelSent=true;await active.cancel(id);}
  if(state.job.status!=='running'){assert.equal(state.job.status,'cancelled',state.job.message);break;}
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 const before=await active.state(id);assert.ok(before.job.completedBlocks>=3);
 active=new Processing(engine,projects,new Analysis(engine,projects),continuity);
 await active.start(id,options);
 let final=await active.state(id);
 while(final.job.status==='running'){
  assert.ok(Date.now()<waitUntil,'Resumed processing timed out');
  await new Promise(resolve=>setTimeout(resolve,30));final=await active.state(id);
 }
 assert.equal(final.job.status,'completed',final.job.message);
 assert.equal(final.job.totalBlocks,12);assert.equal(final.job.completedBlocks,12);
 assert.ok(final.job.reusedBlocks>=3);
 const result:AnalysisResult=JSON.parse(await readFile(path.join(folder,'analysis.json'),'utf8'));
 assert.equal(result.shots[0].start,0);assert.equal(result.shots.at(-1)!.end,7200);
 for(let i=1;i<result.shots.length;i++)assert.ok(Math.abs(result.shots[i].start-result.shots[i-1].end)<0.001,'Shot coverage has a gap or overlap');
 assert.equal(result.transcript.length,0);
 const report={kind:'technical-synthetic-not-a-film-evaluation',validatedAt:new Date().toISOString(),source:{seconds:7200,width:64,height:64,fps:1,bytes:project.sizeBytes,audio:false},blocks:12,completed:final.job.completedBlocks,reusedAfterCancellation:final.job.reusedBlocks,elapsedMs:Date.now()-started,peakSampledNodeRssBytes:peakNodeRss,peakSampledProcessTreeRssBytes:peakTreeRss||null,sampleIntervalMs:100,ffmpeg:(await command('ffmpeg',['-version'],signal)).split('\n')[0],scope:'Real FFmpeg decoding over all intervals, checkpoint cancellation and resumption, absolute-time shot coverage. No Whisper, Ollama inference, Piper, narrative or Windows evaluation. Process-tree RSS is null if /proc is unavailable; sums can double-count shared pages and exclude an external model server; sampling may miss peaks. This is not a comparison against the legacy workflow.'};
 const output=process.argv[2];if(output){await mkdir(path.dirname(path.resolve(output)),{recursive:true});await writeFile(output,JSON.stringify(report,null,2)+'\n');}
 console.log(JSON.stringify(report,null,2));
}finally{
 clearInterval(timer);active?.shutdown();await rm(directory,{recursive:true,force:true});
}
