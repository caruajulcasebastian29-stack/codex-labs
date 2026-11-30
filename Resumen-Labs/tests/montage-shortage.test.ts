import {afterEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,rm,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Montage,MontageOptions,makePlan,validatePlan,type MontageSettings,type MontagePlan} from '../server/src/montage';
import {Engine} from '../server/src/engine';
import type {Projects} from '../server/src/projects';
import type {Voices,VoiceResult} from '../server/src/voices';

const options:MontageSettings={format:'youtube',resolution:'720',fit:'contain'};
const folders:string[]=[];
afterEach(async()=>{await Promise.all(folders.splice(0).map(folder=>rm(folder,{recursive:true,force:true})));});
function voice(duration:number,ranges=[{start:1,end:3}]):VoiceResult{return {
 version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026',duration,
 options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,
 segments:[{id:'paragraph-1',text:'Un relato con evidencia.',voice:'test~0',start:0,end:duration,sourceStart:ranges[0].start,sourceEnd:ranges.at(-1)!.end,sourceRanges:ranges,cacheKey:'test',samples:Math.round(duration*48000)}]
};}
function noRepeatedFrames(plan:MontagePlan){for(const [i,clip] of plan.clips.entries())for(const other of plan.clips.slice(0,i))if(other.paragraphId===clip.paragraphId)expect(Math.min(clip.sourceStart+clip.frames/30,other.sourceStart+other.frames/30)-Math.max(clip.sourceStart,other.sourceStart)).toBeLessThanOrEqual(1e-7);}
async function fixture(result:VoiceResult){
 const directory=await mkdtemp(path.join(os.tmpdir(),'montage-shortage-'));folders.push(directory);await mkdir(path.join(directory,'p'));
 const projects={get:async()=>({duration:60}),folder:()=>path.join(directory,'p')} as unknown as Projects;
 const voices={state:async()=>({result,stale:false,job:{status:'completed'}})} as unknown as Voices;
 return {directory,voices,montage:new Montage(new Engine(directory),projects,voices)};
}

it('detiene por defecto una nueva propuesta e indica párrafo y segundos faltantes',()=>{
 const result=voice(9);
 expect(()=>makePlan(result,60,options)).toThrow(/párrafo 1.*7\.00 segundos.*9\.00 s.*2\.00 s/);
 expect(()=>makePlan(result,60,options)).toThrow(/Acorta el texto o añade evidencia pertinente/);
 expect(()=>makePlan(result,60,{...options,repetition:'reject'})).toThrow(/Permitir repetir imágenes/);
});

it('mide el déficit en fotogramas y no usa los huecos entre referencias como material',()=>{
 expect(()=>makePlan(voice(2+1/30),60,options)).toThrow(/0\.03 segundos/);
 expect(()=>makePlan(voice(8,[{start:1,end:3},{start:30,end:35}]),60,options)).toThrow(/1\.00 segundos/);
 expect(()=>makePlan(voice(4,[{start:1,end:3},{start:2,end:4}]),60,options)).toThrow(/1\.00 segundos/);
});

it('permite repetir solo mediante una opción explícita y conserva tiempo y referencias',()=>{
 const plan=makePlan(voice(9),60,{...options,repetition:'allow'});
 expect(plan.settings.repetition).toBe('allow');expect(plan.totalFrames).toBe(270);
 expect(plan.clips.length).toBeGreaterThan(1);
 expect(plan.clips.every(clip=>clip.sourceStart>=1&&clip.sourceStart+clip.frames/30<=3+1e-7)).toBe(true);
 validatePlan(plan,60);
});

it('reparte referencias muy desiguales sin repetir un intervalo de un fotograma',()=>{
 const plan=makePlan(voice(1001/30,[{start:1,end:1+1/30},{start:10,end:10+1000/30}]),60,options);
 expect(plan.settings.repetition).toBe('reject');expect(plan.totalFrames).toBe(1001);
 expect(plan.clips.filter(clip=>clip.sourceStart<2).reduce((sum,clip)=>sum+clip.frames,0)).toBe(1);
 noRepeatedFrames(plan);validatePlan(plan,60);
 // An explicit allowance must not introduce repetitions when footage is sufficient.
 noRepeatedFrames(makePlan(voice(1001/30,[{start:1,end:1+1/30},{start:10,end:10+1000/30}]),60,{...options,repetition:'allow'}));
});

it('no cambia planes antiguos ni ajustes manuales al abrir o rechazar otra propuesta',async()=>{
 const result=voice(9),{directory,montage}=await fixture(result),plan=makePlan(result,60,{...options,repetition:'allow'});
 delete plan.settings.repetition;plan.clips[0].sourceStart=20;plan.reviewedAt='2026-01-01';
 const file=path.join(directory,'p','montage-plan.json'),saved=JSON.stringify(plan,null,2);await writeFile(file,saved);
 expect((await montage.state('p')).plan).toEqual(plan);
 await expect(montage.prepare('p',options)).rejects.toThrow('faltan');
 expect(await readFile(file,'utf8')).toBe(saved);
 const edited=await montage.edit('p',plan.clips[0].id,plan.revision,21);
 expect(edited.clips[0].sourceStart).toBe(21);expect(edited.settings.repetition).toBeUndefined();
});

it('ajustar a un plano no consume imágenes reservadas para otro corte',async()=>{
 const {directory,montage}=await fixture(voice(8,[{start:0,end:10}]));
 await writeFile(path.join(directory,'p','analysis.json'),JSON.stringify({shots:[{id:'middle',start:2,end:6}],transcript:[]}));
 const plan=await montage.prepare('p',options);
 expect(plan.clips.map(clip=>clip.sourceStart)).toEqual([0,4]);noRepeatedFrames(plan);
});

it('acepta opciones antiguas y rechaza una política desconocida',()=>{
 expect(MontageOptions.parse(options)).toEqual(options);
 expect(MontageOptions.safeParse({...options,repetition:'automatic'}).success).toBe(false);
});

it('no anuncia una interrupción si el trabajo termina mientras se consulta el estado',async()=>{
 const result=voice(2),{directory,voices,montage}=await fixture(result);
 const job={status:'running',progress:90,message:'Uniendo cortes y narración…'},file=path.join(directory,'p','montage-job.json');
 await writeFile(file,JSON.stringify(job));
 Object.assign(montage,{active:{id:'p',controller:new AbortController(),job}});
 let release!:()=>void,reading!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{reading=resolve;});
 voices.state=async()=>{reading();await gate;return {result,stale:false,scriptReady:true,scriptRevision:result.scriptRevision,paragraphs:[],job:{status:'completed',progress:100,message:'Lista'}};};
 const pending=montage.state('p');await entered;
 // Production replaces job files atomically. A truncating write here tests
 // partially written JSON rather than the concurrent state transition.
 await writeFile(file+'.next',JSON.stringify({status:'completed',progress:100,message:'MP4 terminado.'}));
 await rename(file+'.next',file);
 Object.assign(montage,{active:null});release();
 expect((await pending).job.status).not.toBe('interrupted');
 expect((await montage.state('p')).job.status).toBe('completed');
});

it('recupera el resultado terminado si la exportación acaba durante la lectura del mapa semántico',async()=>{
 const result=voice(2),{directory,montage}=await fixture(result),plan=makePlan(result,60,options),revision=randomUUID(),folder=path.join(directory,'p');
 plan.synchronization='semantic';plan.reviewedAt='today';plan.semantic={revision,analysisHash:'test',storyStart:0,storyEnd:60};
 await writeFile(path.join(folder,'montage-plan.json'),JSON.stringify(plan));
 const job={status:'running',progress:90,message:'Uniendo cortes…'},file=path.join(folder,'montage-job.json');await writeFile(file,JSON.stringify(job));
 let release!:()=>void,reading!:()=>void;
 const gate=new Promise<void>(resolve=>{release=resolve;}),entered=new Promise<void>(resolve=>{reading=resolve;});
 Object.assign(montage,{active:{id:'p',controller:new AbortController(),job},semantic:{isRunning:()=>false,state:async()=>{reading();await gate;return {stale:false,result:{revision,reviewedAt:'today',voiceRunId:result.runId}};}}});
 const pending=montage.state('p');await entered;
 const completed={runId:randomUUID(),planRevision:plan.revision,voiceRunId:result.runId,duration:2,width:1280,height:720,reusedClips:0,renderedClips:1,createdAt:'today'};
 await writeFile(path.join(folder,'montage-result.json'),JSON.stringify(completed));
 await writeFile(file+'.next',JSON.stringify({status:'completed',progress:100,message:'MP4 terminado.'}));await rename(file+'.next',file);
 Object.assign(montage,{active:null});release();
 const state=await pending;expect(state.job.status).toBe('completed');expect(state.result).toEqual(completed);expect(state.resultStale).toBe(false);expect(state.contentSynchronized).toBe(true);
});
