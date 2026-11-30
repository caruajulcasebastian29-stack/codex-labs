import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Continuity} from '../server/src/continuity';
import {Processing,ProcessingOptions} from '../server/src/processing';
import {fingerprint,type StoryModel,type StoryResult} from '../server/src/story';
import type {Analysis} from '../server/src/analysis';
import type {Engine} from '../server/src/engine';
import type {Projects} from '../server/src/projects';
import type {AnalysisResult} from '../shared/src/types';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'processing-citation-recovery-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
const options=ProcessingOptions.parse({analysis:{dialogue:true,audioIndex:0,language:'es',threshold:.3},model:'controlled-local'});
async function finish(processing:Processing){
 const deadline=Date.now()+6000;
 let message='';
 while(Date.now()<deadline){
  const state=await processing.state('p');message=state.job.message;
  if(state.job.status!=='running')return state;
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 throw Error('Controlled processing did not finish: '+message);
}

it('retoma una comprensión rechazada reutilizando su análisis físico guardado y las fuentes absolutas',async()=>{
 const folder=path.join(directory,'p');await mkdir(folder);
 const media=path.join(folder,'source.mp4');await writeFile(media,'Synthetic metadata fixture, not a movie.');
 let physicalCalls=0,extractionCalls=0,rejectCitations=true;
 const projects={get:async()=>({id:'p',duration:600,audioTracks:[{index:0}],resolution:{width:64,height:64}}),folder:()=>folder,media:async()=>media} as unknown as Projects;
 const engine={directory,health:async()=>({ready:true}),settings:async()=>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'})} as unknown as Engine;
 const analysis={
  cacheIdentity:async()=> 'controlled-transcriber-v1',
  analyzeRange:async(_id:string,_options:unknown,start:number,end:number,signal:AbortSignal):Promise<AnalysisResult>=>{
   signal.throwIfAborted();physicalCalls++;
   return {schemaVersion:1,projectId:'p',createdAt:'controlled-physical-result',options:options.analysis,shots:[{id:'raw-shot',start,end}],transcript:[{id:'raw-line',start:40,end:45,text:'Ana afirma que el puente está cerrado.',words:[],language:'es'}],dialogueStatus:'done'};
  },
  publish:async(_id:string,value:AnalysisResult)=>{await writeFile(path.join(folder,'analysis.json'),JSON.stringify(value,null,2));}
 } as unknown as Analysis;
 const model:StoryModel&{identity:()=>Promise<string>}={
  identity:async()=> 'controlled-model-digest-v1',models:async()=>['controlled-local'],
  generate:async(_model,text)=>{
   const prompt=JSON.parse(text);
   if(prompt.task==='global_story_audit')return {events:prompt.events.map((event:any)=>({eventId:event.id,importance:3,role:'desarrollo'})),conflicts:[],omissions:[]};
   if(prompt.task==='global_story_integration')return {selectedEventIds:prompt.events.map((event:any)=>event.id),connections:[],conflicts:[],notes:[]};
   extractionCalls++;
   return {events:[{description:'Ana afirma que el puente está cerrado.',characters:['Ana'],evidence:rejectCitations?['work-9-line-1']:[prompt.current[0].id],uncertain:true}],questions:[]};
  }
 };
 // Real continuity and orchestration, controlled model and media adapters. This
 // checks recovery/provenance; it does not evaluate a film or AI comprehension.
 const continuity=new Continuity(model),create=()=>new Processing(engine,projects,analysis,continuity);
 const first=create();await first.start('p',options);
 const failed=await finish(first);
 expect(failed.job.status).toBe('failed');
 expect(failed.job.completedBlocks).toBe(0);
 expect(physicalCalls).toBe(1);expect(extractionCalls).toBe(3);
 const before=JSON.parse(await readFile(path.join(folder,'processing-cache.json'),'utf8'));
 expect(before.entries).toHaveLength(1);expect(before.entries[0].stage).toBe('analyzed');
 const checkpoint=path.join(folder,'.processing',before.storageKey,before.entries[0].file);
 const savedBefore=JSON.parse(await readFile(checkpoint,'utf8'));
 expect(savedBefore.semantic).toBeUndefined();
 expect(savedBefore.analysis.transcript[0]).toMatchObject({id:'work-1-line-1',start:40,end:45});
 await expect(readFile(path.join(folder,'story.json'))).rejects.toMatchObject({code:'ENOENT'});
 await expect(readFile(path.join(folder,'analysis.json'))).rejects.toMatchObject({code:'ENOENT'});

 rejectCitations=false;
 const resumed=create();await resumed.start('p',options);
 const completed=await finish(resumed);
 expect(completed.job.status,completed.job.message).toBe('completed');
 expect(completed.job.completedBlocks).toBe(1);expect(completed.job.reusedBlocks).toBe(1);
 expect(physicalCalls).toBe(1);expect(extractionCalls).toBe(4);
 const after=JSON.parse(await readFile(path.join(folder,'processing-cache.json'),'utf8'));
 expect(after.key).toBe(before.key);expect(after.storageKey).toBe(before.storageKey);
 const savedAfter=JSON.parse(await readFile(checkpoint,'utf8'));
 expect(savedAfter.analysis).toEqual(savedBefore.analysis);
 const published:AnalysisResult=JSON.parse(await readFile(path.join(folder,'analysis.json'),'utf8'));
 const story:StoryResult=JSON.parse(await readFile(path.join(folder,'story.json'),'utf8'));
 expect(story.sourceHash).toBe(fingerprint(published));
 expect(story.blocks.flatMap(block=>block.events)).toEqual([expect.objectContaining({evidence:['work-1-line-1'],start:40,end:45,uncertain:true})]);
 expect(published.transcript[0]).toMatchObject({id:'work-1-line-1',start:40,end:45});
});
