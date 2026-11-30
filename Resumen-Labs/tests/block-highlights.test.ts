import {it,expect,beforeEach,afterEach} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Highlights,selectHighlights,type HighlightModel,type Highlight,type HighlightOptionsType} from '../server/src/highlights';
import {Engine} from '../server/src/engine';
import type {Projects} from '../server/src/projects';
import type {Analysis} from '../server/src/analysis';
import type {AnalysisResult} from '../shared/src/types';

let dir:string;
beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'block-highlights-'));});
afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
const options:HighlightOptionsType={model:'controlled-local',count:4,minSeconds:5,maxSeconds:90};
const answer=(first:string,last:string)=>({moments:[{first,last,hook:first,payoff:last,title:'Momento de prueba controlada',category:'sorpresa',reason:'Una pregunta y su respuesta completan este ejemplo de prueba.',opening:4,clarity:4,ending:4,intensity:4}]});
async function fixture(model?:HighlightModel,duration=1800){
 const folder=path.join(dir,'p');await mkdir(folder);
 let source:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'fixture',options:{dialogue:true,audioIndex:1,language:'es',threshold:.3},shots:[{id:'shot',start:0,end:duration}],transcript:[
  {id:'first-a',start:10,end:12,text:'Una pregunta inicial.',words:[],language:'es'},
  {id:'first-b',start:20,end:22,text:'Su respuesta inicial.',words:[],language:'es'},
  {id:'boundary-a',start:590,end:592,text:'La pregunta antes del límite.',words:[],language:'es'},
  {id:'boundary-b',start:610,end:612,text:'La respuesta después del límite.',words:[],language:'es'},
  {id:'last-a',start:1700,end:1702,text:'La última pregunta.',words:[],language:'es'},
  {id:'last-b',start:1710,end:1712,text:'Su última respuesta.',words:[],language:'es'}
 ],dialogueStatus:'done'};
 const projects={get:async()=>({duration,audioTracks:[{index:1}]}),folder:()=>folder} as unknown as Projects;
 const analysis={state:async()=>({job:{status:'completed'},result:source})} as unknown as Analysis;
 const seen:{start:number;end:number;ids:string[]}[]=[];
 const provider=model||{models:async()=>['controlled-local'],identity:async()=> 'controlled-fixture',generate:async(_m:string,text:string)=>{
  const prompt=JSON.parse(text);seen.push({...prompt.window,ids:prompt.evidence.map((line:{id:string})=>line.id)});
  const evidence=prompt.evidence;
  return evidence.length>=2&&evidence[1].end-evidence[0].start<=89?answer(evidence[0].id,evidence[1].id):{moments:[]};
 }};
 return {h:new Highlights(new Engine(dir),projects,analysis,provider),source,folder,seen,change:()=>{source={...source,createdAt:'changed'};}};
}
it('asigna cada ventana por su final y conserva el contexto de un momento entre bloques',async()=>{
 const f=await fixture(),signal=new AbortController().signal;
 const parts=[];
 for(const core of [{start:0,end:600},{start:600,end:1200},{start:1200,end:1800}])parts.push(await f.h.collectRange(options,f.source,core,1800,signal));
 expect(parts.reduce((n,p)=>n+p.windows,0)).toBe(Math.ceil(1800/90));
 expect(new Set(f.seen.map(window=>window.start)).size).toBe(f.seen.length);
 const boundary=f.seen.filter(window=>window.ids.includes('d:boundary-a')&&window.ids.includes('d:boundary-b'));
 expect(boundary.length).toBeGreaterThan(0);expect(boundary.every(window=>window.end>600)).toBe(true);
 expect(parts[0].candidates.some(candidate=>candidate.start>=590)).toBe(false);
 expect(parts[1].candidates.some(candidate=>candidate.start<600&&candidate.end>600)).toBe(true);
 expect(parts[2].candidates.some(candidate=>candidate.start>=1700-.4)).toBe(true);
});
it('publica una comparación global de todos los bloques conservando citas y sin rellenar',async()=>{
 const f=await fixture(),pool:{candidates:Highlight[];windows:number}={candidates:[],windows:0};
 for(const core of [{start:0,end:600},{start:600,end:1200},{start:1200,end:1800}]){
  const part=await f.h.collectRange(options,f.source,core,1800,new AbortController().signal);pool.candidates.push(...part.candidates);pool.windows+=part.windows;
 }
 const plan=await f.h.publishCollected('p',options,pool,f.source,false);
 expect(plan.clips).toHaveLength(3);expect(plan.clips.some(c=>c.start>1600)).toBe(true);
 expect(plan.clips.every(c=>c.evidence?.first.startsWith('d:'))).toBe(true);
 expect(plan.reviewedAt).toBeNull();expect(plan.visuals).toBe(0);
 expect((await f.h.state('p')).stale).toBe(false);
 expect((await f.h.state('p')).job.message).toContain('3 de 4');
});
it('prefiere variedad temporal entre candidatos equivalentes sin prometer visitas',async()=>{
 const f=await fixture(),part=await f.h.collectRange(options,f.source,{start:0,end:1800},1800,new AbortController().signal);
 const base=part.candidates[0];
 const selected=selectHighlights([{...base,id:'early-a',start:0,end:10},{...base,id:'early-b',start:20,end:30},{...base,id:'late',start:1200,end:1210}],2);
 expect(selected.map(c=>c.id)).toEqual(['early-a','late']);
});
it('incluye todas las ventanas finales abreviadas una sola vez',async()=>{
 const f=await fixture(undefined,1250);f.source.transcript=[];
 const first=await f.h.collectRange(options,f.source,{start:0,end:600},1250,new AbortController().signal);
 const middle=await f.h.collectRange(options,f.source,{start:600,end:1200},1250,new AbortController().signal);
 const last=await f.h.collectRange(options,f.source,{start:1200,end:1250},1250,new AbortController().signal);
 expect(first.windows+middle.windows+last.windows).toBe(Math.ceil(1250/90));expect(last.windows).toBe(2);expect(last.candidates).toEqual([]);
});
it('falla sin modelo y no crea selecciones simuladas',async()=>{
 let calls=0;
 const f=await fixture({models:async()=>[],generate:async()=>{calls++;return {moments:[]};}});
 await expect(f.h.collectRange(options,f.source,{start:0,end:600},1800,new AbortController().signal)).rejects.toThrow('Falta el modelo');
 expect(calls).toBe(0);await expect(readFile(path.join(f.folder,'highlights.json'))).rejects.toThrow();
});
it('cancela una inferencia en curso, libera el bloqueo y no publica candidatos parciales',async()=>{
 let entered!:()=>void;const ready=new Promise<void>(resolve=>entered=resolve);let slow=true;
 const f=await fixture({models:async()=>['controlled-local'],generate:async(_m,_text,signal)=>{
  if(!slow)return {moments:[]};entered();return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('Cancelled controlled inference')),{once:true}));
 }});
 const controller=new AbortController(),pending=f.h.collectRange(options,f.source,{start:0,end:600},1800,controller.signal);
 await ready;
 await expect(f.h.collectRange(options,f.source,{start:600,end:1200},1800,new AbortController().signal)).rejects.toThrow('Espera');
 controller.abort();await expect(pending).rejects.toThrow('Cancelled');slow=false;
 expect((await f.h.collectRange(options,f.source,{start:0,end:600},1800,new AbortController().signal)).candidates).toEqual([]);
 await expect(readFile(path.join(f.folder,'highlights.json'))).rejects.toThrow();
});
it('rechaza cambios del modelo durante la inferencia',async()=>{
 let digest='one';const f=await fixture({models:async()=>['controlled-local'],identity:async()=>digest,generate:async()=>{digest='two';return {moments:[]};}});
 await expect(f.h.collectRange(options,f.source,{start:0,end:600},1800,new AbortController().signal)).rejects.toThrow('modelo cambió');
});
it('exige confirmar el reemplazo y conserva copia exacta de ajustes previos y exportación',async()=>{
 const f=await fixture(),collected=await f.h.collectRange(options,f.source,{start:0,end:1800},1800,new AbortController().signal);
 const first=await f.h.publishCollected('p',options,collected,f.source,false);
 first.reviewedAt='reviewed-by-user';first.clips[0].edited=true;
 const previous=JSON.stringify(first,null,2);await writeFile(path.join(f.folder,'highlights.json'),previous);
 await writeFile(path.join(f.folder,'highlights-export.json'),JSON.stringify({runId:'old-export',revision:first.revision,files:[]}));
 await expect(f.h.publishCollected('p',options,collected,f.source,false)).rejects.toThrow('Confirma');
 expect(await readFile(path.join(f.folder,'highlights.json'),'utf8')).toBe(previous);
 const next=await f.h.publishCollected('p',options,collected,f.source,true);
 expect(next.reviewedAt).toBeNull();expect(next.revision).not.toBe(first.revision);
 const history=await readdir(path.join(f.folder,'.highlights-history'));
 expect(await readFile(path.join(f.folder,'.highlights-history',history[0],'highlights.json'),'utf8')).toBe(previous);
 expect(JSON.parse(await readFile(path.join(f.folder,'highlights-export.json'),'utf8')).runId).toBe('old-export');
});
it('rechaza búsquedas incompletas, referencias perdidas y fuentes modificadas sin reemplazar selección',async()=>{
 const f=await fixture(),collected=await f.h.collectRange(options,f.source,{start:0,end:1800},1800,new AbortController().signal);
 await f.h.publishCollected('p',options,collected,f.source,false);
 const previous=await readFile(path.join(f.folder,'highlights.json'),'utf8');
 await expect(f.h.publishCollected('p',options,{...collected,windows:1},f.source,true)).rejects.toThrow('ventanas');
 await expect(f.h.publishCollected('p',options,{...collected,candidates:[{...collected.candidates[0],evidence:{first:'d:missing',last:'d:first-b',hook:'d:first-a',payoff:'d:first-b'}}]},f.source,true)).rejects.toThrow('referencias');
 f.change();await expect(f.h.publishCollected('p',options,collected,f.source,true)).rejects.toThrow('análisis cambió');
 expect(await readFile(path.join(f.folder,'highlights.json'),'utf8')).toBe(previous);
});
it('revisa las frases vecinas descubiertas al terminar toda la película antes de publicar',async()=>{
 const f=await fixture(),collected=await f.h.collectRange(options,f.source,{start:0,end:1800},1800,new AbortController().signal);
 f.source.transcript.push({id:'neighbor-discovered-later',start:22.4,end:25,text:'Una reacción que no debe cortarse.',words:[],language:'es'});
 const plan=await f.h.publishCollected('p',options,collected,f.source,false);
 expect(plan.clips.find(candidate=>candidate.start<20)?.end).toBe(25);
 const previous=await readFile(path.join(f.folder,'highlights.json'),'utf8');
 f.source.transcript.at(-1)!.end=50;
 await expect(f.h.publishCollected('p',{...options,maxSeconds:15},{...collected,candidates:[collected.candidates[0]]},f.source,true)).rejects.toThrow('más contexto');
 expect(await readFile(path.join(f.folder,'highlights.json'),'utf8')).toBe(previous);
});
it('permite guardar la identidad de la publicación antes de reemplazar el plan',async()=>{
 const f=await fixture(),collected=await f.h.collectRange(options,f.source,{start:0,end:1800},1800,new AbortController().signal);
 await expect(f.h.publishCollected('p',options,collected,f.source,false,async()=>{throw Error('No se pudo guardar el manifiesto.');})).rejects.toThrow('manifiesto');
 await expect(readFile(path.join(f.folder,'highlights.json'))).rejects.toThrow();
 let preparedRevision='';
 const plan=await f.h.publishCollected('p',options,collected,f.source,false,async prepared=>{
  preparedRevision=prepared.revision;await expect(readFile(path.join(f.folder,'highlights.json'))).rejects.toThrow();
 });
 expect(plan.revision).toBe(preparedRevision);
});
