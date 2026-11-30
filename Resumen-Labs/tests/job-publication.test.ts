import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,readFile,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {randomUUID} from 'node:crypto';
import {Engine} from '../server/src/engine';
import type {Projects} from '../server/src/projects';
import type {Scripts,ScriptResult} from '../server/src/script';
import {Voices,type VoiceProvider,type VoiceResult} from '../server/src/voices';
import {Montage} from '../server/src/montage';
import type {StoryJob} from '../server/src/story';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'job-publication-'));await mkdir(path.join(directory,'p'));});
afterEach(async()=>{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
const deferred=()=>{let resolve!:()=>void;return {promise:new Promise<void>(r=>resolve=r),resolve:()=>resolve()};};
type Internals={active:unknown;write:(id:string,file:string,value:unknown)=>Promise<void>};
const internals=(service:unknown)=>service as Internals;
function projects(){return {get:async()=>({duration:30}),folder:()=>path.join(directory,'p')} as unknown as Projects;}
function failTerminalSave(service:unknown){
 const owner=internals(service),write=owner.write.bind(owner);
 vi.spyOn(owner,'write').mockImplementation(async(id,file,value)=>{
  if((value as StoryJob).status&&((value as StoryJob).status!=='running'))throw Object.assign(Error('archivo bloqueado'),{code:'EPERM'});
  await write(id,file,value);
 });
}
async function finished(service:unknown){await vi.waitFor(()=>expect(internals(service).active).toBeNull(),{timeout:3000,interval:5});}

it('informa un fallo persistente al guardar el estado final de voz y conserva el checkpoint previo',async()=>{
 const revision=randomUUID(),script={revision,reviewedAt:'reviewed',segments:[{id:'one',text:'El camino está cerrado.',start:0,end:3}]} as unknown as ScriptResult;
 const scripts={state:async()=>({result:script,stale:false,job:{status:'completed'}})} as unknown as Scripts;
 const provider={ready:async()=>false} as VoiceProvider;
 const voices=new Voices(new Engine(directory),projects(),scripts,provider);failTerminalSave(voices);
 await voices.start('p',{revision,voice:'test~0',speed:1,overrides:[]});await finished(voices);
 const state=await voices.state('p');expect(state.job.status).toBe('failed');expect(state.job.message).toContain('guardar el estado final');expect(state.result).toBeNull();
 expect(JSON.parse(await readFile(path.join(directory,'p','voice-job.json'),'utf8')).status).toBe('running');
});

it('vuelve a leer el estado cuando la narración termina durante una consulta concurrente',async()=>{
 const revision=randomUUID(),script={revision,reviewedAt:'reviewed',segments:[{id:'one',text:'El camino está cerrado.',start:0,end:3}]} as unknown as ScriptResult;
 const providerGate=deferred(),queryGate=deferred(),queryEntered=deferred();let blockNextQuery=false;
 const scripts={state:async()=>{if(blockNextQuery){blockNextQuery=false;queryEntered.resolve();await queryGate.promise;}return {result:script,stale:false,job:{status:'completed'}};}} as unknown as Scripts;
 const voices=new Voices(new Engine(directory),projects(),scripts,{ready:async()=>{await providerGate.promise;return false;}} as VoiceProvider);
 await voices.start('p',{revision,voice:'test~0',speed:1,overrides:[]});blockNextQuery=true;
 const pending=voices.state('p');await queryEntered.promise;
 providerGate.resolve();await finished(voices);queryGate.resolve();
 const state=await pending;expect(state.job.status).toBe('failed');expect(state.job.message).toContain('motor local');
});

it('no oculta un fallo al guardar el estado terminal del montaje',async()=>{
 const voice={runId:randomUUID(),duration:1,segments:[{id:'a',text:'Una decisión.',start:0,end:1,sourceStart:0,sourceEnd:3}]} as VoiceResult;
 const voices={state:async()=>({result:voice,stale:false,job:{status:'completed'}})} as unknown as Voices;
 const engine=new Engine(directory);vi.spyOn(engine,'settings').mockRejectedValue(Error('motor no disponible'));
 const montage=new Montage(engine,projects(),voices);
 const plan=await montage.prepare('p',{format:'youtube',resolution:'720',fit:'contain'}),reviewed=await montage.review('p',plan.revision);
 failTerminalSave(montage);await montage.start('p',reviewed.revision);await finished(montage);
 const state=await montage.state('p');expect(state.job.status).toBe('failed');expect(state.job.message).toContain('guardar el estado final');expect(state.result).toBeNull();
 expect(JSON.parse(await readFile(path.join(directory,'p','montage-job.json'),'utf8')).status).toBe('running');
});
