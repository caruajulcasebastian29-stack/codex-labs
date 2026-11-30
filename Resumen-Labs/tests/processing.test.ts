import {it,expect,beforeEach,afterEach} from 'vitest';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import os from 'node:os';import path from 'node:path';
import {Processing,ProcessingOptions,processingBlocks,ownRange} from '../server/src/processing';
import type {Engine} from '../server/src/engine';import type {Projects} from '../server/src/projects';import type {Analysis} from '../server/src/analysis';
import {emptyContinuityMemory,type Continuity,type ContinuityMemory} from '../server/src/continuity';
import {fingerprint,type StoryBlock,type StoryResult} from '../server/src/story';
import type {AnalysisResult} from '../shared/src/types';
import type {Highlights,HighlightOptionsType,Highlight,HighlightPlan} from '../server/src/highlights';
const options=ProcessingOptions.parse({analysis:{dialogue:true,audioIndex:0,language:'es',threshold:.3},model:'controlled-local'});
let dir:string;beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'processing-test-'));});afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
async function fixture(duration=1800){
 const folder=path.join(dir,'p');await mkdir(folder);const media=path.join(folder,'source.mp4');await writeFile(media,'synthetic metadata fixture, not a film');
 let identity:string|null='digest-a',analyzerIdentity='asr-a',physical=0,semantic=0,global=0,failAt=0,publishFail=false,highlightCalls=0,highlightPublished=0,highlightFailAt=0;
 let onRange:((start:number,signal:AbortSignal)=>Promise<void>)|undefined;
 let onIntegrate:(()=>Promise<void>)|undefined;
 let onGlobalOptions:((context:Parameters<Continuity['integrate']>[5])=>Promise<void>)|undefined;
 let onPublish:(()=>Promise<void>)|undefined;
 let transform:((value:AnalysisResult)=>AnalysisResult)|undefined;
 let onHighlight:(()=>Promise<void>)|undefined;
 const contexts:number[][]=[];
 const projects={get:async()=>({id:'p',duration,audioTracks:[{index:0}],resolution:{width:64,height:64}}),folder:()=>folder,media:async()=>media} as unknown as Projects;
 const engine={directory:dir,settings:async()=>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'}),health:async()=>({ready:true})} as unknown as Engine;
 const analysis={cacheIdentity:async()=>analyzerIdentity,analyzeRange:async(_id:string,_opts:unknown,start:number,end:number,signal:AbortSignal)=>{
  physical++;await onRange?.(start,signal);signal.throwIfAborted();
  const result:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'controlled',options:options.analysis,shots:[{id:'range-shot',start,end}],transcript:Array.from({length:Math.ceil(duration/600)},(_,i)=>({id:`range-line-${i}`,start:i*600+40,end:i*600+45,text:`Acontecimiento controlado ${i+1}`,words:[],language:'es'})).filter(l=>l.start>=start&&l.end<=end),dialogueStatus:'done'};
  return transform?transform(result):result;
 },publish:async(_id:string,value:AnalysisResult)=>{await onPublish?.();await writeFile(path.join(folder,'analysis.json'),JSON.stringify(value,null,2));if(publishFail)throw Error('Fallo de publicación controlado');}} as unknown as Analysis;
 const continuity={identity:async()=>identity,analyze:async(_model:string,source:AnalysisResult,_duration:number,memory:ContinuityMemory,signal:AbortSignal,interval:{start:number;end:number})=>{
  semantic++;signal.throwIfAborted();if(failAt===semantic)throw Error('Fallo semántico controlado');
  const blocks:StoryBlock[]=[{id:`narrative-${interval.start}`,start:interval.start,end:interval.end,shotIds:source.shots.map(s=>s.id),status:source.transcript.length?'analyzed':'no_dialogue',questions:[],events:source.transcript.map(l=>({description:l.text,characters:[],evidence:[l.id],uncertain:false,start:l.start,end:l.end}))}];
  return {blocks,memory:{...memory,events:blocks.flatMap(b=>b.events.map((e,i)=>({id:`${b.id}:event-${i+1}`,description:e.description,evidence:e.evidence,uncertain:false,revealedAt:e.end})))},summary:'Resumen controlado para pruebas de protocolo'};
 },integrate:async(model:string,source:AnalysisResult,blocks:StoryBlock[],_memory:ContinuityMemory,signal:AbortSignal,context?:Parameters<Continuity['integrate']>[5]):Promise<StoryResult>=>{global++;await onGlobalOptions?.(context);await onIntegrate?.();signal.throwIfAborted();return {version:1,projectId:'p',sourceHash:fingerprint(source),model,createdAt:'controlled',mode:'dialogue',blocks};}} as unknown as Continuity;
 const highlights={collectRange:async(_options:HighlightOptionsType,source:AnalysisResult,core:{start:number;end:number})=>{
  highlightCalls++;contexts.push(source.transcript.map(l=>l.start));await onHighlight?.();if(highlightFailAt===highlightCalls)throw Error('Fallo controlado en candidatos');
  const line=source.transcript.find(l=>l.start>=core.start)!;
  const candidate:Highlight={id:randomUUID(),start:line.start-.4,end:line.end+.5,title:'Candidato controlado',category:'tension',reason:'Prueba de protocolo, no juicio editorial real.',score:20,hook:line.text,payoff:line.text,evidence:{first:'d:'+line.id,last:'d:'+line.id,hook:'d:'+line.id,payoff:'d:'+line.id}};
  let windows=0;for(let start=0;start<duration;start+=90){const end=Math.min(duration,start+180);if(end>core.start&&end<=core.end)windows++;}
  return {candidates:[candidate],windows};
 },publishCollected:async(_id:string,opts:HighlightOptionsType,collected:{candidates:Highlight[];windows:number},expected:AnalysisResult)=>{
  expect(JSON.parse(await readFile(path.join(folder,'analysis.json'),'utf8'))).toEqual(expected);highlightPublished++;
  const plan:HighlightPlan={revision:randomUUID(),sourceHash:'controlled',createdAt:'controlled',options:opts,clips:collected.candidates.slice(0,opts.count),reviewedAt:null,windows:collected.windows,dialogues:expected.transcript.length,visuals:0,candidates:collected.candidates.length};
  await writeFile(path.join(folder,'highlights.json'),JSON.stringify(plan));return plan;
 }} as unknown as Highlights;
 const create=()=>new Processing(engine,projects,analysis,continuity,highlights);
 return {processing:create(),create,folder,media,counts:()=>({physical,semantic,global}),highlightCounts:()=>({calls:highlightCalls,published:highlightPublished,contexts}),failHighlights:(call:number)=>highlightFailAt=call,onHighlight:(v:typeof onHighlight)=>onHighlight=v,setIdentity:(v:string|null)=>identity=v,setAnalyzerIdentity:(v:string)=>analyzerIdentity=v,setFailure:(v:number)=>failAt=v,onRange:(v:typeof onRange)=>onRange=v,onIntegrate:(v:typeof onIntegrate)=>onIntegrate=v,onGlobalOptions:(v:typeof onGlobalOptions)=>onGlobalOptions=v,onPublish:(v:typeof onPublish)=>onPublish=v,transform:(v:typeof transform)=>transform=v,publishFail:()=>publishFail=true,setPublishFailure:(v:boolean)=>publishFail=v};
}
async function finish(p:Processing){for(let i=0;i<1000;i++){const state=await p.state('p');if(state.job.status!=='running')return state;await new Promise(r=>setTimeout(r,5));}throw Error('timeout');}
it('indexa dos horas en doce unidades de trabajo con contexto acotado sin confundir escenas',()=>{const b=processingBlocks(7200);expect(b).toHaveLength(12);expect(b[0]).toMatchObject({start:0,end:600,readStart:0,readEnd:620});expect(b[1]).toMatchObject({start:600,end:1200,readStart:580,readEnd:1220});expect(b.at(-1)?.readEnd).toBe(7200);expect(Math.max(...b.map(v=>v.readEnd-v.readStart))).toBe(640);expect(()=>processingBlocks(NaN)).toThrow();});
it('avanza automáticamente por doce bloques y publica referencias absolutas (modelos controlados)',async()=>{const f=await fixture(7200);await f.processing.start('p',options);const s=await finish(f.processing);expect(s.job.status,s.job.message).toBe('completed');expect(s.job.completedBlocks).toBe(12);expect(f.counts()).toEqual({physical:12,semantic:12,global:1});const analysis=JSON.parse(await readFile(path.join(f.folder,'analysis.json'),'utf8'));expect(analysis.transcript.at(-1).start).toBe(6640);expect(new Set(analysis.transcript.map((l:{id:string})=>l.id)).size).toBe(12);const story=JSON.parse(await readFile(path.join(f.folder,'story.json'),'utf8'));expect(story.sourceHash).toBe(fingerprint(analysis));expect(s.resources!.peakRssBytes).toBeGreaterThan(0);});
it('asigna frases de frontera una sola vez por su centro y conserva palabras absolutas',()=>{const b=processingBlocks(1200);const s:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'test',options:options.analysis,shots:[{id:'s',start:580,end:620}],transcript:[{id:'cross',start:595,end:610,text:'Frase continua',words:[{start:595,end:610,text:'Frase continua'}],language:'es'}],dialogueStatus:'done'};expect(ownRange(s,b[0],1200).transcript).toHaveLength(0);expect(ownRange(s,b[1],1200).transcript[0]).toMatchObject({start:595,end:610,words:[{start:595,end:610}]});expect(()=>ownRange({...s,transcript:[{...s.transcript[0],end:NaN}]},b[1],1200)).toThrow('inválidas');});
it('guarda análisis físico antes de inferencia y retoma tras fallo sin repetirlo',async()=>{const f=await fixture();f.setFailure(2);await f.processing.start('p',options);expect((await finish(f.processing)).job.status).toBe('failed');expect(f.counts()).toMatchObject({physical:2,semantic:2});const reopened=f.create();f.setFailure(0);await reopened.start('p',options);const resumed=await finish(reopened);expect(resumed.job.status,resumed.job.message).toBe('completed');expect(resumed.job.reusedBlocks).toBe(2);expect(f.counts()).toEqual({physical:3,semantic:4,global:1});});
it('cancela y reabre conservando bloques terminados, sin trabajos paralelos',async()=>{const f=await fixture();let entered!:()=>void;const ready=new Promise<void>(r=>entered=r);f.onRange(async(start,signal)=>{if(start>0){entered();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelado')),{once:true}));}});await f.processing.start('p',options);await ready;await expect(f.processing.start('p',options)).rejects.toThrow('proceso');await f.processing.cancel('p');expect((await finish(f.processing)).job.status).toBe('cancelled');f.onRange(undefined);const reopened=f.create();await reopened.start('p',options);const s=await finish(reopened);expect(s.job.status,s.job.message).toBe('completed');expect(s.job.reusedBlocks).toBe(1);expect(f.counts().semantic).toBe(3);});
it('invalida la caché por cambio del modelo, original u opciones',async()=>{const f=await fixture(600);await f.processing.start('p',options);await finish(f.processing);f.setIdentity('digest-b');await f.processing.start('p',{...options,replaceExisting:true});await finish(f.processing);expect(f.counts().physical).toBe(2);await writeFile(f.media,'source changed size');await f.processing.start('p',{...options,replaceExisting:true});await finish(f.processing);expect(f.counts().physical).toBe(3);await f.processing.start('p',{...options,analysis:{...options.analysis,language:'en'},replaceExisting:true});await finish(f.processing);expect(f.counts().physical).toBe(4);});
it('sin identidad estable del modelo no anuncia ni reutiliza caché entre ejecuciones',async()=>{const f=await fixture(600);f.setIdentity(null);await f.processing.start('p',options);await finish(f.processing);await f.processing.start('p',{...options,replaceExisting:true});const s=await finish(f.processing);expect(s.job.reusedBlocks).toBe(0);expect(f.counts().physical).toBe(2);});
it('regenera un bloque corrupto y vuelve a calcular memoria posterior sin perder análisis válidos',async()=>{const f=await fixture();await f.processing.start('p',options);await finish(f.processing);const m=JSON.parse(await readFile(path.join(f.folder,'processing-cache.json'),'utf8'));await writeFile(path.join(f.folder,'.processing',m.storageKey,m.entries[1].file),'truncado');await f.processing.start('p',{...options,replaceExisting:true});const s=await finish(f.processing);expect(s.job.status,s.job.message).toBe('completed');expect(f.counts()).toEqual({physical:4,semantic:5,global:2});});
it('protege modificaciones manuales y exige confirmación antes de reemplazar resultados',async()=>{const f=await fixture(600);await writeFile(path.join(f.folder,'analysis.json'),'mi edición');await expect(f.processing.start('p',options)).rejects.toThrow('Confirma');f.onIntegrate(async()=>{await writeFile(path.join(f.folder,'analysis.json'),'edición durante trabajo');});await f.processing.start('p',{...options,replaceExisting:true});const s=await finish(f.processing);expect(s.job.status).toBe('failed');expect(s.job.message).toContain('modificaciones');expect(await readFile(path.join(f.folder,'analysis.json'),'utf8')).toBe('edición durante trabajo');});
it('detecta cambio del archivo durante un bloque y no publica avance inválido',async()=>{const f=await fixture(600);f.onRange(async()=>{await writeFile(f.media,'source changed during inference');});await f.processing.start('p',options);const s=await finish(f.processing);expect(s.job.status).toBe('failed');expect(s.job.message).toContain('original cambió');await expect(readFile(path.join(f.folder,'analysis.json'))).rejects.toThrow();});
it('recupera publicación fallida y conserva resultados anteriores',async()=>{const f=await fixture(600);await writeFile(path.join(f.folder,'analysis.json'),'análisis previo manual');await writeFile(path.join(f.folder,'story.json'),'mapa previo manual');f.publishFail();await f.processing.start('p',{...options,replaceExisting:true});const s=await finish(f.processing);expect(s.job.status).toBe('failed');expect(await readFile(path.join(f.folder,'analysis.json'),'utf8')).toBe('análisis previo manual');expect(await readFile(path.join(f.folder,'story.json'),'utf8')).toBe('mapa previo manual');expect(JSON.parse(await readFile(path.join(f.folder,'processing-publication.json'),'utf8')).status).toBe('rolled_back');});
it('informa una ejecución interrumpida al abrir sin anunciar completado',async()=>{const f=await fixture(600);await writeFile(path.join(f.folder,'processing-job.json'),JSON.stringify({status:'running',phase:'shots',progress:15,message:'viejo',blockIndex:1,totalBlocks:1,completedBlocks:0,reusedBlocks:0,updatedAt:'test'}));expect((await f.processing.state('p')).job.status).toBe('interrupted');});
it('no convierte fronteras de trabajo en cortes y remapea referencias a planos fusionados',async()=>{
 const f=await fixture(1200);await f.processing.start('p',options);const s=await finish(f.processing);expect(s.job.status,s.job.message).toBe('completed');
 const analysis:AnalysisResult=JSON.parse(await readFile(path.join(f.folder,'analysis.json'),'utf8'));
 expect(analysis.shots).toEqual([{id:'work-1-shot-1',start:0,end:1200}]);
 const story:StoryResult=JSON.parse(await readFile(path.join(f.folder,'story.json'),'utf8'));
 expect(story.blocks[1].shotIds).toEqual(['work-1-shot-1']);
});
it('conserva un cambio de plano real situado exactamente en la frontera de diez minutos',async()=>{
 const f=await fixture(1200);f.transform(s=>({...s,shots:[{id:'before',start:s.shots[0].start,end:600},{id:'after',start:600,end:s.shots[0].end}].filter(shot=>shot.end>shot.start)}));
 await f.processing.start('p',options);const s=await finish(f.processing);expect(s.job.status,s.job.message).toBe('completed');
 const analysis:AnalysisResult=JSON.parse(await readFile(path.join(f.folder,'analysis.json'),'utf8'));
 expect(analysis.shots.map(shot=>({start:shot.start,end:shot.end}))).toEqual([{start:0,end:600},{start:600,end:1200}]);
});
it('deduplica diálogo solapado sin perder los acontecimientos que lo citaban',async()=>{
 const f=await fixture(1200);f.transform(s=>({...s,transcript:[{id:'raw',start:s.shots[0].start===0?595:596,end:s.shots[0].start===0?604:605,text:'Una frase repetida por el contexto compartido.',words:[],language:'es'}]}));
 await f.processing.start('p',options);const s=await finish(f.processing);expect(s.job.status,s.job.message).toBe('completed');
 const analysis:AnalysisResult=JSON.parse(await readFile(path.join(f.folder,'analysis.json'),'utf8'));
 const story:StoryResult=JSON.parse(await readFile(path.join(f.folder,'story.json'),'utf8'));
 expect(analysis.transcript).toHaveLength(1);expect(story.blocks.flatMap(b=>b.events)).toHaveLength(2);
 expect(story.blocks.flatMap(b=>b.events).every(e=>e.evidence[0]===analysis.transcript[0].id)).toBe(true);
});
it('invalida los avances cuando cambian los componentes de transcripción',async()=>{
 const f=await fixture(600);await f.processing.start('p',options);await finish(f.processing);
 f.setAnalyzerIdentity('asr-b');await f.processing.start('p',{...options,replaceExisting:true});const state=await finish(f.processing);
 expect(state.job.status,state.job.message).toBe('completed');expect(state.job.reusedBlocks).toBe(0);expect(f.counts().physical).toBe(2);
});
it('no cancela a medias la publicación final de análisis y mapa',async()=>{
 const f=await fixture(600);let entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(r=>entered=r),continuePublishing=new Promise<void>(r=>release=r);
 f.onPublish(async()=>{entered();await continuePublishing;});
 await f.processing.start('p',options);await ready;
 await expect(f.processing.cancel('p')).rejects.toThrow('guardando');
 release();const state=await finish(f.processing);expect(state.job.status,state.job.message).toBe('completed');
 expect(JSON.parse(await readFile(path.join(f.folder,'processing-publication.json'),'utf8')).status).toBe('completed');
});
it('recupera un cierre entre los dos archivos finales y retoma los bloques válidos',async()=>{
 const f=await fixture(1200);await f.processing.start('p',options);await finish(f.processing);
 const previousAnalysis=await readFile(path.join(f.folder,'analysis.json')),previousStory=await readFile(path.join(f.folder,'story.json'));
 const archive=path.join('.processing-history',randomUUID());await mkdir(path.join(f.folder,archive),{recursive:true});
 await writeFile(path.join(f.folder,archive,'analysis.json'),previousAnalysis);await writeFile(path.join(f.folder,archive,'story.json'),previousStory);
 const digest=(b:Buffer|string)=>createHash('sha256').update(b).digest('hex');
 const nextAnalysis='new analysis written before simulated process exit',nextStory='not written yet';
 const manifest=JSON.parse(await readFile(path.join(f.folder,'processing-cache.json'),'utf8'));
 await writeFile(path.join(f.folder,'processing-publication.json'),JSON.stringify({status:'committing',archive,baseline:{analysis:digest(previousAnalysis),story:digest(previousStory)},next:{analysis:digest(nextAnalysis),story:digest(nextStory)},createdAt:'controlled',manifestKey:manifest.key}));
 await writeFile(path.join(f.folder,'analysis.json'),nextAnalysis);
 const reopened=f.create();await reopened.start('p',{...options,replaceExisting:true});const state=await finish(reopened);
 expect(state.job.status,state.job.message).toBe('completed');expect(state.job.reusedBlocks).toBe(2);expect(f.counts().physical).toBe(2);
 expect(await readFile(path.join(f.folder,archive,'analysis.json'))).toEqual(previousAnalysis);
});
it('guarda candidatos por bloque con contexto anterior y compara todos al terminar',async()=>{
 const f=await fixture(1800);const input={...options,highlights:{count:4 as const,minSeconds:5,maxSeconds:90}};
 await f.processing.start('p',input);const state=await finish(f.processing);expect(state.job.status,state.job.message).toBe('completed');
 expect(f.highlightCounts()).toEqual({calls:3,published:1,contexts:[[40],[40,640],[640,1240]]});
 const plan:HighlightPlan=JSON.parse(await readFile(path.join(f.folder,'highlights.json'),'utf8'));
 expect(plan.windows).toBe(20);expect(plan.candidates).toBe(3);expect(plan.options.count).toBe(4);
 // Quantity affects the final comparison only, never inference identity.
 await f.processing.start('p',{...input,replaceExisting:true,highlights:{...input.highlights,count:5}});const again=await finish(f.processing);
 expect(again.job.status,again.job.message).toBe('completed');expect(again.job.reusedBlocks).toBe(3);expect(f.highlightCounts().calls).toBe(3);expect(f.counts().physical).toBe(3);
 expect(JSON.parse(await readFile(path.join(f.folder,'highlights.json'),'utf8')).options.count).toBe(5);
});
it('retoma candidatos fallidos sin repetir el análisis ni la comprensión ya guardados',async()=>{
 const f=await fixture(1800);const input={...options,highlights:{count:4 as const,minSeconds:5,maxSeconds:90}};f.failHighlights(2);
 await f.processing.start('p',input);const failed=await finish(f.processing);expect(failed.job.status).toBe('failed');expect(f.counts()).toEqual({physical:2,semantic:2,global:0});
 const reopened=f.create();await reopened.start('p',input);const state=await finish(reopened);expect(state.job.status,state.job.message).toBe('completed');
 expect(f.counts()).toEqual({physical:3,semantic:3,global:1});expect(f.highlightCounts().calls).toBe(4);expect(f.highlightCounts().published).toBe(1);
});
it('conserva ajustes manuales de momentos modificados durante el procesamiento',async()=>{
 const f=await fixture(600);await writeFile(path.join(f.folder,'highlights.json'),'selección anterior');
 const input={...options,highlights:{count:4 as const,minSeconds:5,maxSeconds:90}};
 await expect(f.processing.start('p',input)).rejects.toThrow('Confirma');
 f.onHighlight(async()=>{await writeFile(path.join(f.folder,'highlights.json'),'nueva corrección manual');});
 await f.processing.start('p',{...input,replaceExisting:true});const state=await finish(f.processing);
 expect(state.job.status).toBe('failed');expect(state.job.message).toContain('momentos cambió');
 expect(await readFile(path.join(f.folder,'highlights.json'),'utf8')).toBe('nueva corrección manual');expect(f.highlightCounts().published).toBe(0);
});

it('retoma la integración interrumpida con sus puntos guardados sin repetir los ocho bloques (protocolo controlado)',async()=>{
 const f=await fixture(4800);const key='b'.repeat(64);let resumed=false;
 f.onGlobalOptions(async context=>{
  expect(context?.checkpoint).toBeDefined();const saved=await context!.checkpoint!.load(key);
  if(!saved){await context!.checkpoint!.save(key,{validatedTechnicalFixture:true});throw Error('Interrupción controlada después de guardar una etapa global');}
  expect(saved).toEqual({validatedTechnicalFixture:true});resumed=true;
 });
 await f.processing.start('p',options);const first=await finish(f.processing);expect(first.job.status).toBe('failed');expect(first.job.completedBlocks).toBe(8);
 const reopened=f.create();await reopened.start('p',options);const second=await finish(reopened);expect(second.job.status,second.job.message).toBe('completed');expect(second.job.reusedBlocks).toBe(8);expect(resumed).toBe(true);expect(f.counts()).toEqual({physical:8,semantic:8,global:2});
});

it('reanuda ocho bloques desde el quinto tras un fallo ASR conservando cuatro bloques terminados (respuestas controladas)',async()=>{
 const f=await fixture(4800);
 f.onRange(async(start)=>{if(start>=2380)throw Error('WinError 1455: fallo controlado del transcriptor en el quinto bloque');});
 await f.processing.start('p',options);const failed=await finish(f.processing);
 expect(failed.job.status).toBe('failed');expect(failed.job.completedBlocks).toBe(4);expect(f.counts()).toEqual({physical:5,semantic:4,global:0});
 f.onRange(undefined);const reopened=f.create();await reopened.start('p',options);const resumed=await finish(reopened);
 expect(resumed.job.status,resumed.job.message).toBe('completed');expect(resumed.job.reusedBlocks).toBe(4);expect(resumed.job.completedBlocks).toBe(8);expect(f.counts()).toEqual({physical:9,semantic:8,global:1});
});
