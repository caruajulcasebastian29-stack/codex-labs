import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {Scripts,storyHash,type ScriptModel,type ScriptOptionsType} from '../server/src/script';
import type {Projects} from '../server/src/projects';
import type {Story,StoryJob,StoryResult} from '../server/src/story';
import type {Analysis} from '../server/src/analysis';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'script-publication-'));await mkdir(path.join(directory,'p'));});
afterEach(async()=>{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
const deferred=()=>{let resolve!:()=>void;return {promise:new Promise<void>(r=>resolve=r),resolve:()=>resolve()};};
type Internals={active:{job:StoryJob}|null;read:(id:string,file:string)=>Promise<unknown>;write:(id:string,file:string,value:unknown)=>Promise<void>};
const internals=(scripts:Scripts)=>scripts as unknown as Internals;
async function finished(scripts:Scripts){await vi.waitFor(()=>expect(internals(scripts).active).toBeNull(),{timeout:3000,interval:5});}
function fixture(){
 const folder=path.join(directory,'p'),source:StoryResult={version:1,projectId:'p',sourceHash:'transcript',model:'test-local',createdAt:'2026-01-01',mode:'dialogue',blocks:[{id:'b1',start:0,end:30,shotIds:['s1'],status:'analyzed',questions:[],events:[{description:'Una voz advierte que el puente está cerrado.',characters:[],evidence:['l1'],uncertain:false,start:2,end:5}]}]};
 const projects={get:async()=>({duration:30}),folder:()=>folder} as unknown as Projects;
 const story={state:async()=>({job:{status:'completed'},result:source,stale:false})} as unknown as Story;
 const analysis={state:async()=>({job:{status:'completed'},result:{transcript:[{id:'l1',start:2,end:5,text:'El puente está cerrado.'}]}})} as unknown as Analysis;
 const control={available:true,entered:deferred(),gate:Promise.resolve()};
 const model:ScriptModel={models:async()=>control.available?['test-local']:[],generate:async(_model,prompt)=>{control.entered.resolve();await control.gate;return {segments:JSON.parse(prompt).events.map((event:{id:string;description:string})=>({eventId:event.id,text:event.description}))};}};
 const scripts=new Scripts(projects,story,analysis,model),options:ScriptOptionsType={model:'test-local',format:'youtube',targetSeconds:60,wordsPerMinute:160,sourceHash:storyHash(source),eventIds:['b1:event-1']};
 return {scripts,options,story,folder,control};
}

it.each(['sources','vision'] as const)('vuelve a leer el guion y su estado si la redacción termina durante la consulta de %s',async boundary=>{
 const f=fixture(),generationGate=deferred(),queryGate=deferred(),queryEntered=deferred();f.control.gate=generationGate.promise;
 await f.scripts.start('p',f.options);await f.control.entered.promise;
 const owner=internals(f.scripts),read=owner.read.bind(owner),snapshotReads:Promise<unknown>[]=[];let capture=true,block=true;
 vi.spyOn(owner,'read').mockImplementation(async(id,file)=>{
  const pending=read(id,file);if(capture&&(file==='script.json'||file==='script-job.json'))snapshotReads.push(pending);
  const value=await pending;if(boundary==='vision'&&block&&file==='vision.json'){block=false;queryEntered.resolve();await queryGate.promise;}return value;
 });
 if(boundary==='sources'){
  const state=f.story.state.bind(f.story);vi.spyOn(f.story,'state').mockImplementation(async id=>{const value=await state(id);if(block){block=false;queryEntered.resolve();await queryGate.promise;}return value;});
 }
 const pending=f.scripts.state('p');await queryEntered.promise;await Promise.all(snapshotReads);capture=false;
 generationGate.resolve();await finished(f.scripts);queryGate.resolve();
 const state=await pending;expect(state.job.status,state.job.message).toBe('completed');expect(state.result).toEqual(JSON.parse(await readFile(path.join(f.folder,'script.json'),'utf8')));
 expect(state.result?.segments[0]).toMatchObject({text:'Una voz advierte que el puente está cerrado.',evidence:['l1'],sourceRanges:[{start:2,end:5}]});
});

it('vuelve a leer una consulta iniciada antes de que comience y termine una redacción completa',async()=>{
 const f=fixture(),generationGate=deferred(),queryGate=deferred(),queryEntered=deferred(),jobGate=deferred(),jobCaptured=deferred(),resultCaptured=deferred();f.control.gate=generationGate.promise;
 const sourceState=f.story.state.bind(f.story);let blockSource=true,blockJob=true,captureResult=true;
 vi.spyOn(f.story,'state').mockImplementation(async id=>{const value=await sourceState(id);if(blockSource){blockSource=false;queryEntered.resolve();await queryGate.promise;}return value;});
 const owner=internals(f.scripts),read=owner.read.bind(owner);
 vi.spyOn(owner,'read').mockImplementation(async(id,file)=>{
  if(blockJob&&file==='script-job.json'){blockJob=false;await jobGate.promise;const value=await read(id,file);expect((value as StoryJob).status).toBe('running');jobCaptured.resolve();return value;}
  const value=await read(id,file);if(captureResult&&file==='script.json'){captureResult=false;expect(value).toBeNull();resultCaptured.resolve();}return value;
 });
 const pending=f.scripts.state('p');await queryEntered.promise;await resultCaptured.promise;
 await f.scripts.start('p',f.options);await f.control.entered.promise;jobGate.resolve();await jobCaptured.promise;
 generationGate.resolve();await finished(f.scripts);queryGate.resolve();
 const state=await pending;expect(state.job.status,state.job.message).toBe('completed');expect(state.result).toEqual(JSON.parse(await readFile(path.join(f.folder,'script.json'),'utf8')));
});

it.each(['before-publication','after-publication'] as const)('informa el fallo de guardado terminal y conserva el guion completo: %s',async boundary=>{
 const f=fixture();await f.scripts.start('p',f.options);await finished(f.scripts);
 const initial=(await f.scripts.state('p')).result!,edited=await f.scripts.edit('p',initial.segments[0].id,initial.revision,'Una voz confirma que el puente está cerrado y pide buscar otra ruta.'),previous=await f.scripts.review('p',edited.revision);
 const exact=await readFile(path.join(f.folder,'script.json'),'utf8'),owner=internals(f.scripts),write=owner.write.bind(owner);
 f.control.available=boundary==='after-publication';
 const failure=vi.spyOn(owner,'write').mockImplementation(async(id,file,value)=>{if(file==='script-job.json'&&(value as StoryJob).status!=='running')throw Object.assign(Error('archivo bloqueado'),{code:'EPERM'});await write(id,file,value);});
 await f.scripts.start('p',f.options);const active=owner.active!;await finished(f.scripts);
 const state=await f.scripts.state('p');expect(state.job.status).toBe('failed');expect(state.job.message).toContain('guardar el estado final del guion');expect(state.job.message).toContain('archivo bloqueado');expect(active.job).toEqual(state.job);
 expect(JSON.parse(await readFile(path.join(f.folder,'script-job.json'),'utf8')).status).toBe('running');
 if(boundary==='before-publication'){expect(state.result).toEqual(previous);expect(await readFile(path.join(f.folder,'script.json'),'utf8')).toBe(exact);}
 else{expect(state.result?.revision).not.toBe(previous.revision);expect(state.result?.segments[0]).toMatchObject({text:'Una voz advierte que el puente está cerrado.',evidence:['l1'],sourceRanges:[{start:2,end:5}]});expect(await readFile(path.join(f.folder,'script-history',previous.revision+'.json'),'utf8')).toBe(exact);}
 failure.mockRestore();f.control.available=true;await f.scripts.start('p',f.options);await finished(f.scripts);
 expect((await f.scripts.state('p')).job.status).toBe('completed');
});
