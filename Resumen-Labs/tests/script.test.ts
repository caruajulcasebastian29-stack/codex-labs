import {it,expect,beforeEach,afterEach} from 'vitest';
import {mkdtemp,mkdir,rm,writeFile,readFile} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {Scripts,storyHash,sourceEvents,validateScript,estimatedSeconds,ScriptOptions,type ScriptModel,type ScriptOptionsType} from '../server/src/script';
import type {Story,StoryResult} from '../server/src/story';import type {Projects} from '../server/src/projects';import type {Analysis} from '../server/src/analysis';
let dir:string;
beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'script-test-'));});afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
const map=():StoryResult=>({version:1,projectId:'p',sourceHash:'original',model:'test-local',createdAt:'2026-01-01',mode:'dialogue',blocks:[{id:'b1',start:0,end:90,shotIds:['s1'],status:'analyzed',questions:[],events:[{description:'Se afirma que el puente está cerrado.',characters:[],evidence:['l1'],uncertain:false,start:2,end:5}]}]});
const good:ScriptModel={models:async()=>['test-local'],generate:async(_m,p)=>({segments:JSON.parse(p).events.map((e:{id:string})=>({eventId:e.id,text:'Alguien advierte que el puente está cerrado.'}))})};
async function fixture(model:ScriptModel=good,split=false){await mkdir(path.join(dir,'p'));let source=map(),stale=false,analyzing=false;if(split){source.blocks[0].events[0].evidence=['l1','l2'];source.blocks[0].events[0].end=25;}const projects={get:async()=>({duration:90}),folder:()=>path.join(dir,'p')} as unknown as Projects;const story={state:async()=>({job:{status:'completed'},result:source,stale})} as unknown as Story;const analysis={state:async()=>({job:{status:analyzing?'running':'completed'},result:{transcript:[{id:'l1',start:2,end:5,text:'El puente está cerrado.'},...(split?[{id:'l2',start:22,end:25,text:'Busquemos otro camino.'}]:[])]}})} as unknown as Analysis;const scripts=new Scripts(projects,story,analysis,model);const options:ScriptOptionsType={model:'test-local',format:'youtube',targetSeconds:60,wordsPerMinute:160,sourceHash:storyHash(source),eventIds:['b1:event-1']};return {scripts,options,reopen:()=>new Scripts(projects,story,analysis,model),change:()=>{source={...source,createdAt:'new'};},stale:()=>{stale=true;},analyzing:()=>{analyzing=true;}};}
async function finish(scripts:Scripts){
 // A Windows atomic replacement may legitimately wait up to two seconds for
 // a sharing lock. Wait for its saved terminal state, with a finite deadline.
 const deadline=Date.now()+4000;let message='';
 while(Date.now()<deadline){const s=await scripts.state('p');message=s.job.message;if(s.job.status!=='running')return s;await new Promise(r=>setTimeout(r,20));}
 throw Error('El guion no terminó dentro del plazo de guardado: '+message);
}
it('rechaza omisiones, duplicados, orden cambiado y referencias inventadas',()=>{const e=sourceEvents(map());expect(()=>validateScript({segments:[]},e)).toThrow();expect(()=>validateScript({segments:[{eventId:'fake',text:'Algo'}]},e)).toThrow();expect(()=>validateScript({segments:[{eventId:e[0].id,text:'Algo'},{eventId:e[0].id,text:'Otra cosa'}]},e)).toThrow();expect(validateScript({segments:[{eventId:e[0].id,text:'Algo'}]},e)[0]).toMatchObject({start:2,end:5,evidence:['l1']});});
it('calcula tiempo estimado desde palabras, no desde duración de evidencia',()=>{expect(estimatedSeconds([{text:'uno dos tres cuatro'}],120)).toBe(2);});
it('valida duración y formato sin aceptar opciones desconocidas',()=>{const o={model:'m',format:'youtube',targetSeconds:901,wordsPerMinute:160,sourceHash:'a'.repeat(64),eventIds:['a']};expect(ScriptOptions.safeParse(o).success).toBe(false);expect(ScriptOptions.safeParse({...o,targetSeconds:60,remoteUrl:'https://x'}).success).toBe(false);});
it('genera, conserva referencias y reabre el borrador sin marcarlo como revisado',async()=>{const f=await fixture();await f.scripts.start('p',f.options);const s=await finish(f.scripts);expect(s.job.status).toBe('completed');expect(s.result?.reviewedAt).toBeNull();expect(s.result?.segments[0]).toMatchObject({start:2,end:5,evidence:['l1']});expect((await f.reopen().state('p')).result).toEqual(s.result);expect(await f.scripts.text('p')).toContain('BORRADOR SIN REVISAR');});
it('editar conserva tiempos, invalida revisión y rechaza guardar una versión vieja',async()=>{const f=await fixture();await f.scripts.start('p',f.options);const r=(await finish(f.scripts)).result!;const reviewed=await f.scripts.review('p',r.revision);expect(reviewed.reviewedAt).not.toBeNull();const edited=await f.scripts.edit('p',r.segments[0].id,reviewed.revision,'Texto corregido');expect(edited.reviewedAt).toBeNull();expect(edited.segments[0]).toMatchObject({start:2,end:5,text:'Texto corregido',edited:true});await expect(f.scripts.edit('p',r.segments[0].id,reviewed.revision,'No guardar')).rejects.toThrow('cambió');});
it('bloquea mapa desactualizado o transcripción en proceso',async()=>{const f=await fixture();f.analyzing();await expect(f.scripts.start('p',f.options)).rejects.toThrow('mapa');});
it('señala guion desactualizado y bloquea revisión después de cambiar el mapa',async()=>{const f=await fixture();await f.scripts.start('p',f.options);const r=(await finish(f.scripts)).result!;f.change();expect((await f.scripts.state('p')).stale).toBe(true);await expect(f.scripts.review('p',r.revision)).rejects.toThrow();expect(await f.scripts.text('p')).toContain('DESACTUALIZADO');});
it('conserva el borrador previo si el modelo devuelve referencias inválidas',async()=>{let bad=false;const f=await fixture({models:good.models,generate:async(...args)=>bad?{segments:[{eventId:'inventado',text:'x'}]}:good.generate(...args)});await f.scripts.start('p',f.options);const first=await finish(f.scripts);bad=true;await f.scripts.start('p',f.options);const second=await finish(f.scripts);expect(second.job.status).toBe('failed');expect(second.result).toEqual(first.result);});
it('cancela sin guardar resultados parciales y bloquea generación simultánea',async()=>{let enter!:()=>void;const ready=new Promise<void>(r=>enter=r);const f=await fixture({models:good.models,generate:async(_m,_p,signal)=>new Promise((_r,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancel')),{once:true});})});await f.scripts.start('p',f.options);await ready;await expect(f.scripts.start('p',f.options)).rejects.toThrow();await f.scripts.cancel('p');const s=await finish(f.scripts);expect(s.job.status).toBe('cancelled');expect(s.result).toBeNull();},10000);
it('un cambio de transcripción durante la redacción impide guardar',async()=>{let release!:(v:unknown)=>void,enter!:()=>void;const ready=new Promise<void>(r=>enter=r);const f=await fixture({models:good.models,generate:async()=>{enter();return new Promise(r=>release=r);}});await f.scripts.start('p',f.options);await ready;f.stale();release({segments:[{eventId:'b1:event-1',text:'Un puente cerrado.'}]});const s=await finish(f.scripts);expect(s.job.status).toBe('failed');expect(s.result).toBeNull();});
it('marca interrupciones y falla claramente sin modelo',async()=>{const f=await fixture({models:async()=>[],generate:good.generate});await writeFile(path.join(dir,'p','script-job.json'),JSON.stringify({status:'running',progress:3,message:'x'}));expect((await f.scripts.state('p')).job.status).toBe('interrupted');await f.scripts.start('p',f.options);expect((await finish(f.scripts)).job.status).toBe('failed');});
it('rechaza selección duplicada o inexistente',async()=>{const f=await fixture();await expect(f.scripts.start('p',{...f.options,eventIds:['b1:event-1','b1:event-1']})).rejects.toThrow('duplicados');await expect(f.scripts.start('p',{...f.options,eventIds:['unknown']})).rejects.toThrow('disponibles');});

it('guarda por separado los momentos citados sin rellenar el hueco entre diálogos',async()=>{const f=await fixture(good,true);await f.scripts.start('p',f.options);const s=await finish(f.scripts);expect(s.job.status,s.job.message).toBe('completed');expect(s.result!.segments[0].sourceRanges).toEqual([{start:2,end:5},{start:22,end:25}]);expect((await f.reopen().state('p')).result!.segments[0].sourceRanges).toEqual(s.result!.segments[0].sourceRanges);});
it('redacta después de la última fuente de una revelación, no desde la primera pista',async()=>{
 const folder=path.join(dir,'p');await mkdir(folder);
 const source=map();source.blocks[0].events=[
  {description:'El puente se cerró por una decisión revelada al final.',characters:[],evidence:['l1','l3'],uncertain:false,start:2,end:85},
  {description:'Se busca un camino alternativo.',characters:[],evidence:['l2'],uncertain:false,start:22,end:25}
 ];
 const projects={get:async()=>({duration:90}),folder:()=>folder} as unknown as Projects;
 const story={state:async()=>({job:{status:'completed'},result:source,stale:false})} as unknown as Story;
 const analysis={state:async()=>({job:{status:'completed'},result:{transcript:[{id:'l1',start:2,end:5,text:'El puente está cerrado.'},{id:'l2',start:22,end:25,text:'Busquemos otro camino.'},{id:'l3',start:82,end:85,text:'Ordené cerrar el puente.'}]}})} as unknown as Analysis;
 const scripts=new Scripts(projects,story,analysis,good);
 await scripts.start('p',{model:'test-local',format:'youtube',targetSeconds:60,wordsPerMinute:160,sourceHash:storyHash(source),eventIds:['b1:event-1','b1:event-2']});
 const state=await finish(scripts);expect(state.job.status).toBe('completed');
 expect(state.result?.segments.map(s=>s.eventId)).toEqual(['b1:event-2','b1:event-1']);
 expect(state.result?.segments[1].sourceRanges).toEqual([{start:2,end:5},{start:82,end:85}]);
});

it('normaliza el estilo anterior y rechaza estilos desconocidos',async()=>{
 const f=await fixture();expect(ScriptOptions.parse(f.options).narrationStyle).toBe('storyteller');
 expect(ScriptOptions.safeParse({...f.options,narrationStyle:'imitacion'}).success).toBe(false);
 await f.scripts.start('p',f.options);expect((await finish(f.scripts)).result?.options.narrationStyle).toBe('storyteller');
});

it('reescribe una vez la voz de informe conservando todos los diálogos, IDs y rangos',async()=>{
 const prompts:Record<string,any>[]=[];const systems:string[]=[];
 const f=await fixture({models:good.models,generate:good.generate,structured:async(_model,prompt,_signal,_schema,system)=>{
  const p=JSON.parse(prompt);prompts.push(p);systems.push(system);
  return {segments:p.events.map((e:{id:string})=>({eventId:e.id,text:p.deliveryRewrite?'Alguien advierte que el puente está cerrado. Otra voz propone buscar un camino diferente.':'Se menciona que el puente está cerrado. Se pregunta por otra ruta.'}))};
 }},true);
 await f.scripts.start('p',{...f.options,narrationStyle:'comedy'});const state=await finish(f.scripts);
 expect(state.job.status).toBe('completed');expect(prompts).toHaveLength(2);
 expect(prompts[0].narrationStyle.id).toBe('comedy');expect(prompts[0].narrationStyle.writingGuidance.join(' ')).toContain('contradice');
 expect(prompts[0].writingExamplesNotEvidence[0].inventedFacts).toBeDefined();
 expect(systems[0]).toContain('Conserva la diferencia entre un personaje que afirma algo y un hecho confirmado');
 expect(prompts[1].events).toEqual(prompts[0].events);expect(prompts[1].events[0].dialogues).toEqual([{id:'l1',text:'El puente está cerrado.'},{id:'l2',text:'Busquemos otro camino.'}]);
 expect(state.result?.segments[0]).toMatchObject({eventId:'b1:event-1',evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(state.result?.editorial?.deliveryReview).toEqual({rewriteAttempted:1,paragraphsRewritten:1,issues:[]});
 expect(state.result?.editorial?.status).toBe('requires_human_review');expect(state.result?.reviewedAt).toBeNull();
});

it.each(['invalid','report','unavailable'])('conserva el primer borrador completo y avisa si falla la reescritura: %s',async failure=>{
 let calls=0;const draft='Se menciona que alguien afirma que el puente está cerrado.';
 const f=await fixture({models:good.models,generate:async()=>{
  calls++;if(calls===1)return {segments:[{eventId:'b1:event-1',text:draft}]};
  if(failure==='unavailable')throw Error('modelo desconectado');
  return {segments:[{eventId:failure==='invalid'?'ajeno':'b1:event-1',text:'Se pregunta si el puente está cerrado.'}]};
 }});
 await f.scripts.start('p',f.options);const state=await finish(f.scripts);
 expect(calls).toBe(2);expect(state.job.status).toBe('completed');expect(state.result?.segments[0]).toMatchObject({text:draft,evidence:['l1']});
 expect(state.result?.editorial?.deliveryReview).toMatchObject({rewriteAttempted:1,paragraphsRewritten:0,issues:[{paragraph:1,code:'report_voice'}]});
 expect(state.result?.editorial?.warnings.join(' ')).toContain('primer borrador completo');
 expect(state.result?.editorial?.checks.find(check=>check.id==='storytelling_voice')?.status).toBe('needs_review');
});

it('guarda la revisión exacta con correcciones manuales antes de regenerar y restaura sin perder la actual',async()=>{
 const f=await fixture();await f.scripts.start('p',f.options);const first=(await finish(f.scripts)).result!;
 const manual=await f.scripts.edit('p',first.segments[0].id,first.revision,'Una voz advierte que el puente está cerrado.');
 const exact=await readFile(path.join(dir,'p','script.json'),'utf8');
 await f.scripts.start('p',{...f.options,narrationStyle:'drama'});const regenerated=(await finish(f.scripts)).result!;
 expect(await readFile(path.join(dir,'p','script-history',manual.revision+'.json'),'utf8')).toBe(exact);
 expect(await f.scripts.history('p')).toEqual([expect.objectContaining({revision:manual.revision,editedParagraphs:1,sourceCompatible:true})]);
 const restored=await f.scripts.restore('p',manual.revision);
 expect(restored.segments).toEqual(manual.segments);expect(restored.revision).not.toBe(manual.revision);expect(restored.reviewedAt).toBeNull();
 expect(JSON.parse(await readFile(path.join(dir,'p','script-history',regenerated.revision+'.json'),'utf8'))).toEqual(regenerated);
 f.change();expect((await f.scripts.history('p')).every(entry=>!entry.sourceCompatible)).toBe(true);
 await expect(f.scripts.restore('p',manual.revision)).rejects.toThrow('fuentes');
 expect((await f.scripts.state('p')).result).toEqual(restored);
 await expect(f.scripts.restore('p','../script')).rejects.toThrow('válida');
});
