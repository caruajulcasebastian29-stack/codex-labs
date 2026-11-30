import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {Story,MODEL_PROMPT_BUDGET,type StoryResult,type StoryModel} from '../server/src/story';
import {Scripts,storyHash,type ScriptModel} from '../server/src/script';
import {generateHighlightAnswer,type HighlightModel,type Unit} from '../server/src/highlights';
import type {Projects} from '../server/src/projects';import type {Analysis} from '../server/src/analysis';
import type {AnalysisResult} from '../shared/src/types';

let folder:string;
beforeEach(async()=>{folder=await mkdtemp(path.join(os.tmpdir(),'prompt-budget-'));});
afterEach(async()=>{await rm(folder,{recursive:true,force:true});});
const source=():AnalysisResult=>({schemaVersion:1,projectId:'p',createdAt:'technical',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot',start:0,end:90}],transcript:Array.from({length:12},(_,i)=>({id:'current-line-'+i,start:i*6+1,end:i*6+4,text:`Declaración ${i}: `+'contenido '.repeat(340),words:[],language:'es'})),dialogueStatus:'done'});
async function finish<T extends {job:{status:string;message:string}}>(state:()=>Promise<T>):Promise<T>{
 const deadline=Date.now()+4000;while(Date.now()<deadline){const result=await state();if(result.job.status!=='running')return result;await new Promise(resolve=>setTimeout(resolve,10));}throw Error('The bounded test task did not complete.');
}
async function fixture(data:AnalysisResult){
 const projectFolder=path.join(folder,'p');await mkdir(projectFolder);
 return {projects:{get:async()=>({duration:90}),folder:()=>projectFolder} as unknown as Projects,analysis:{state:async()=>({job:{status:'completed'},result:data})} as unknown as Analysis};
}

it('subdivide el mapa antiguo por tamaño sin perder diálogos, IDs ni tiempos al reintentar',async()=>{
 const data=source(),f=await fixture(data),prompts:Record<string,any>[]=[];
 const model:StoryModel={models:async()=>['local'],generate:async(_model,text)=>{
  const prompt=JSON.parse(text);prompts.push(prompt);expect(text.length).toBeLessThanOrEqual(24000);
  return {events:prompt.current.map((line:any,i:number)=>({description:'Se expresa una declaración.',characters:[],evidence:[!prompt.validationRetry&&i===0?'foreign-line':line.id],uncertain:false})),questions:[]};
 }};
 const story=new Story(f.projects,f.analysis,model);await story.start('p','local');
 const result=await finish(()=>story.state('p'));expect(result.job.status,result.job.message).toBe('completed');
 const firstRequests=prompts.filter(prompt=>!prompt.validationRetry);expect(firstRequests.length).toBeGreaterThan(1);
 expect(firstRequests.flatMap(prompt=>prompt.current)).toEqual(data.transcript.map(({id,start,end,text})=>({id,start,end,text})));
 expect(result.result!.blocks.flatMap(block=>block.events).map(event=>({id:event.evidence[0],start:event.start,end:event.end}))).toEqual(data.transcript.map(line=>({id:line.id,start:line.start,end:line.end})));
 expect(prompts).toHaveLength(firstRequests.length*2);
});

it('redacta lotes densos adaptativos conservando orden, fuentes completas e intervalos',async()=>{
 const data=source();data.transcript=Array.from({length:80},(_,i)=>({...data.transcript[0],id:'current-line-'+i,start:i+.1,end:i+.9,text:'evidencia completa '.repeat(130)}));
 const f=await fixture(data),prompts:Record<string,any>[]=[];
 const mapped:StoryResult={version:1,projectId:'p',sourceHash:'controlled',model:'local',createdAt:'technical',mode:'dialogue',blocks:[{id:'block',start:0,end:90,shotIds:['shot'],status:'analyzed',questions:[],events:data.transcript.map(line=>({description:'Una declaración respaldada. '.repeat(6),characters:[],evidence:[line.id],uncertain:false,start:line.start,end:line.end}))}]};
 const provider={state:async()=>({job:{status:'completed'},result:mapped,stale:false})} as unknown as Story;
 const model:ScriptModel={models:async()=>['local'],generate:async(_model,text)=>{const prompt=JSON.parse(text);prompts.push(prompt);expect(text.length).toBeLessThanOrEqual(24000);return {segments:prompt.events.map((event:any)=>({eventId:event.id,text:'Narración respaldada. '.repeat(160)}))};}};
 const scripts=new Scripts(f.projects,provider,f.analysis,model),ids=data.transcript.map((_,i)=>'block:event-'+(i+1));
 await scripts.start('p',{model:'local',format:'youtube',targetSeconds:900,wordsPerMinute:160,sourceHash:storyHash(mapped),eventIds:ids});
 const result=await finish(()=>scripts.state('p'));expect(result.job.status,result.job.message).toBe('completed');expect(prompts.length).toBeGreaterThan(2);
 expect(prompts.flatMap(prompt=>prompt.events.map((event:any)=>event.id))).toEqual(ids);
 expect(prompts.flatMap(prompt=>prompt.events.flatMap((event:any)=>event.dialogues))).toEqual(data.transcript.map(({id,text})=>({id,text})));
 expect(result.result!.segments.map(segment=>({eventId:segment.eventId,evidence:segment.evidence,sourceRanges:segment.sourceRanges}))).toEqual(data.transcript.map((line,i)=>({eventId:ids[i],evidence:[line.id],sourceRanges:[{start:line.start,end:line.end}]})));
 expect(prompts.some(prompt=>prompt.editorialContextCompacted)).toBe(true);
 expect(prompts[0].position).toBe('inicio');expect(prompts.slice(0,-1).every(prompt=>!prompt.isFinal)).toBe(true);expect(prompts.at(-1)!.isFinal).toBe(true);
});

it('reserva espacio para corregir un destacado con el prompt justo en el límite permitido',async()=>{
 const units:Unit[]=[{id:'current-line',start:1,end:12,text:'Evidencia completa.',kind:'dialogue'}];
 const base={evidence:units,padding:''},prompt={...base,padding:'x'.repeat(MODEL_PROMPT_BUDGET-JSON.stringify(base).length)};let calls=0;
 const model:HighlightModel={models:async()=>['local'],generate:async(_model,text)=>{calls++;expect(text.length).toBeLessThanOrEqual(24000);return {moments:[{first:calls===1?'foreign-line':units[0].id,last:units[0].id,hook:units[0].id,payoff:units[0].id,title:'Una declaración',category:'tension',reason:'Ejemplo técnico, sin calidad editorial certificada.',opening:4,clarity:4,ending:4,intensity:4}]};}};
 expect(JSON.stringify(prompt).length).toBe(MODEL_PROMPT_BUDGET);
 const result=await generateHighlightAnswer(model,'local',prompt,units,90,{model:'local',count:4,minSeconds:5,maxSeconds:30},new AbortController().signal);
 expect(calls).toBe(2);expect(result.moments[0].evidence?.first).toBe(units[0].id);
});

it('rechaza una fuente individual demasiado grande sin truncarla ni fingir un mapa válido',async()=>{
 const data=source();data.transcript=[{...data.transcript[0],text:'x'.repeat(25000)}];const f=await fixture(data);let calls=0;
 const story=new Story(f.projects,f.analysis,{models:async()=>['local'],generate:async()=>{calls++;return {events:[],questions:[]};}});
 await story.start('p','local');const result=await finish(()=>story.state('p'));expect(result.job.status).toBe('failed');expect(result.job.message).toContain('Se conservaron todas sus fuentes');expect(calls).toBe(0);expect(result.result).toBeNull();
});
