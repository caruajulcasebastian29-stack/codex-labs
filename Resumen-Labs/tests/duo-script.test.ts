import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Scripts,ScriptOptions,storyHash,type ScriptModel,type ScriptOptionsType,type ScriptResult} from '../server/src/script';
import {readHumorMemory} from '../server/src/duo';
import type {Story,StoryResult} from '../server/src/story';
import type {Projects} from '../server/src/projects';
import type {Analysis} from '../server/src/analysis';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'duo-script-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
type Prompt={events:{id:string;description:string;dialogues:{id:string;text:string}[]}[];globalOutlineNotEvidence:unknown[];characterWriting?:{previousHumorNotEvidence:unknown[]};humorPlans?:{allowHumor:boolean}[];deliveryRewrite?:{issues:{code:string}[];draftNotEvidence:{eventId:string;text:string}[]}};
const joke='El puente cobra peaje incluso cuando está cerrado.';
function answer(prompt:Prompt,comment=joke){return {segments:prompt.events.map(event=>({eventId:event.id,turns:[{speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:event.description},...(comment?[{speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:comment}]:[])],humor:comment?{mechanism:'practical_cost',premise:event.description}:null}))};}
async function fixture(generate:(prompt:Prompt,signal:AbortSignal)=>Promise<unknown>=async p=>answer(p)){
 const folder=path.join(directory,'p');await mkdir(folder);
 let source:StoryResult={version:1,projectId:'p',sourceHash:'transcript',model:'test-local',createdAt:'2026-01-01',mode:'dialogue',blocks:[{id:'b1',start:0,end:90,shotIds:['s1'],status:'analyzed',questions:[],events:[
  {description:'Una voz advierte que el puente está cerrado y otra propone buscar otro camino.',characters:[],evidence:['l1','l2'],uncertain:false,start:2,end:25},
  {description:'Al final, alguien revela la contraseña FINALE_ZAFIRO.',characters:[],evidence:['l3'],uncertain:false,start:82,end:85}
 ]}]};
 let sourceStale=false;
 const projects={get:async()=>({duration:90}),folder:()=>folder} as unknown as Projects;
 const story={state:async()=>({job:{status:'completed'},result:source,stale:sourceStale})} as unknown as Story;
 const analysis={state:async()=>({job:{status:'completed'},result:{transcript:[{id:'l1',start:2,end:5,text:'El puente está cerrado.'},{id:'l2',start:22,end:25,text:'Busquemos otro camino.'},{id:'l3',start:82,end:85,text:'La contraseña es FINALE_ZAFIRO.'}]}})} as unknown as Analysis;
 const prompts:Prompt[]=[];
 const model:ScriptModel={models:async()=>['test-local'],generate:async(_model,text,signal)=>{const p=JSON.parse(text) as Prompt;prompts.push(p);return generate(p,signal);}};
 const scripts=new Scripts(projects,story,analysis,model);
 const options:ScriptOptionsType={model:'test-local',format:'youtube',narratorMode:'duo',humorLevel:'bold',targetSeconds:60,wordsPerMinute:160,sourceHash:storyHash(source),eventIds:['b1:event-1']};
 return {scripts,options,prompts,folder,memory:path.join(directory,'.duo-humor-memory.json'),reopen:()=>new Scripts(projects,story,analysis,model),stale:()=>{sourceStale=true;},grief:()=>{source.blocks[0].events[0].description='Una voz cuenta que su padre murió y la familia llora.';options.sourceHash=storyHash(source);},change:()=>{source={...source,createdAt:'changed'};}};
}
async function finish(scripts:Scripts){
 const deadline=Date.now()+4000;
 while(Date.now()<deadline){const state=await scripts.state('p');if(state.job.status!=='running')return state;await new Promise(resolve=>setTimeout(resolve,10));}
 throw Error('El guion no llegó a un estado final.');
}

it('redacta un solo acontecimiento revelado por petición, sin incluir hechos ni diálogos futuros',async()=>{
 const f=await fixture(async p=>answer(p,p.events[0].id==='b1:event-1'?joke:'Esa contraseña merece una libreta con cerradura.'));
 await f.scripts.start('p',{...f.options,eventIds:['b1:event-1','b1:event-2']});const state=await finish(f.scripts);
 expect(state.job.status,state.job.message).toBe('completed');expect(f.prompts).toHaveLength(2);
 expect(f.prompts.map(p=>p.events.map(e=>e.id))).toEqual([['b1:event-1'],['b1:event-2']]);
 expect(JSON.stringify(f.prompts[0])).not.toContain('FINALE_ZAFIRO');expect(JSON.stringify(f.prompts[0])).not.toContain('l3');
 expect(f.prompts[0].globalOutlineNotEvidence).toEqual([]);expect(f.prompts[1].globalOutlineNotEvidence).toHaveLength(1);
 expect(f.prompts[0].events[0].dialogues).toEqual([{id:'l1',text:'El puente está cerrado.'},{id:'l2',text:'Busquemos otro camino.'}]);
 expect(state.result?.segments[0]).toMatchObject({eventId:'b1:event-1',start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect((await f.reopen().state('p')).result).toEqual(state.result);
 const memory=await readHumorMemory(f.memory);expect(memory.every(entry=>entry.revision===state.result!.revision)).toBe(true);
 expect(memory.map(entry=>entry.punchline)).toEqual(state.result!.segments.flatMap(segment=>segment.turns!.filter(turn=>turn.kind!=='story').map(turn=>turn.text)));
 for(const segment of state.result!.segments)expect(segment.humor?.punchline).toBe(segment.turns!.filter(turn=>turn.kind!=='story').at(-1)!.text);
});

const pilotRepeated='El portero sonríe, contento por la aceptación de Nora.';
const pilotBadTexts=['Nora entra en la oficina. Gato con Botas se queda mirando, sorprendido.',...Array.from({length:4},()=>pilotRepeated),'Burro asiente, satisfecho.'];
const pilotBadAnswer=(prompt:Prompt)=>({segments:prompt.events.map(event=>({eventId:event.id,turns:pilotBadTexts.map((text,index)=>({speaker:index%2?'burro':'gato',kind:index===0?'story':'comment',intent:'neutral',action:'talk',text})),humor:null}))});

it('reescribe una sola vez las acotaciones y oraciones repetidas del piloto conservando todos los diálogos y rangos',async()=>{
 const f=await fixture(async prompt=>prompt.deliveryRewrite?answer(prompt):pilotBadAnswer(prompt));
 await f.scripts.start('p',f.options);const state=await finish(f.scripts);expect(state.job.status,state.job.message).toBe('completed');
 expect(f.prompts).toHaveLength(2);expect(f.prompts[1].events).toEqual(f.prompts[0].events);
 expect(f.prompts[1].deliveryRewrite?.issues.map(issue=>issue.code)).toEqual(['presenter_direction']);
 expect(f.prompts[1].deliveryRewrite?.draftNotEvidence[0].text).toBe(pilotBadTexts.join(' '));
 expect(state.result?.segments[0]).toMatchObject({text:f.prompts[0].events[0].description+' '+joke,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(state.result?.editorial?.deliveryReview).toEqual({rewriteAttempted:1,paragraphsRewritten:1,issues:[]});expect(state.result?.reviewedAt).toBeNull();
 expect((await readHumorMemory(f.memory)).map(entry=>entry.punchline)).toEqual([joke]);
 expect(await f.scripts.history('p')).toEqual([]);
});

it.each(['still-bad','unavailable'] as const)('conserva el original en historial y compacta solo sus repeticiones cuando falla la reparación del piloto: %s',async failure=>{
 const f=await fixture(async prompt=>{if(prompt.deliveryRewrite&&failure==='unavailable')throw Error('El modelo local no responde.');return pilotBadAnswer(prompt);});
 await f.scripts.start('p',f.options);const state=await finish(f.scripts);expect(state.job.status,state.job.message).toBe('completed');expect(f.prompts).toHaveLength(2);
 const retained=[pilotBadTexts[0],pilotRepeated,pilotBadTexts.at(-1)!];
 expect(state.result?.segments[0].turns?.map(turn=>turn.text)).toEqual(retained);expect(state.result?.segments[0].text).toBe(retained.join(' '));
 expect(state.result?.segments[0].turns?.map(turn=>turn.id)).toEqual(['b1:event-1:turn-1','b1:event-1:turn-2','b1:event-1:turn-6']);
 expect(state.result?.segments[0]).toMatchObject({evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(state.result?.editorial?.deliveryReview).toMatchObject({rewriteAttempted:1,paragraphsRewritten:0});
 expect(state.result?.editorial?.deliveryReview?.issues.map(issue=>issue.code)).toEqual(['presenter_direction']);
 expect(state.result?.editorial?.warnings.join(' ')).toContain('primer borrador completo');expect(state.result?.reviewedAt).toBeNull();
 expect(state.result?.editorial?.warnings.join(' ')).toContain('Se retiraron 3 repeticiones literales');
 const history=await f.scripts.history('p');expect(history).toHaveLength(1);
 expect(history[0]).toMatchObject({origin:'before-repetition-cleanup',sourceCompatible:true,paragraphs:1,editedParagraphs:0,reviewedAt:null});
 const raw=JSON.parse(await readFile(path.join(f.folder,'script-history',history[0].revision+'.json'),'utf8')) as ScriptResult;
 expect(raw.segments[0].turns?.map(turn=>turn.text)).toEqual(pilotBadTexts);expect(raw.segments[0].text).toBe(pilotBadTexts.join(' '));
 expect(raw.segments[0]).toMatchObject({evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(raw.editorial?.deliveryReview?.issues.map(issue=>issue.code)).toEqual(['presenter_direction','repeated_sentence']);
 expect(await readHumorMemory(f.memory)).toEqual([]);
});

it('compacta dos párrafos sin otra llamada al modelo, conserva el relato y permite restaurar el original exacto sin contaminar la memoria',async()=>{
 const reactions=['Con ese desvío acabaré gastando hasta los cordones.','A esa contraseña solo le falta pedir un documento.'];
 const f=await fixture(async prompt=>({segments:prompt.events.map(event=>({eventId:event.id,turns:[
  {speaker:'burro',kind:'comment',intent:'neutral',action:'talk',text:event.description},
  {speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:event.description},
  {speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:reactions[event.id==='b1:event-1'?0:1]}
 ],humor:{mechanism:'practical_cost',premise:event.description}}))}));
 await f.scripts.start('p',{...f.options,eventIds:['b1:event-1','b1:event-2']});const state=await finish(f.scripts),cleaned=state.result!;
 expect(state.job.status,state.job.message).toBe('completed');expect(f.prompts).toHaveLength(2);
 expect(f.prompts.map(prompt=>prompt.events.map(event=>event.id))).toEqual([['b1:event-1'],['b1:event-2']]);
 expect(f.prompts.every(prompt=>!prompt.deliveryRewrite)).toBe(true);
 expect(cleaned.origin).toBeUndefined();expect(cleaned.editorial?.deliveryReview).toEqual({rewriteAttempted:0,paragraphsRewritten:0,issues:[]});
 expect(cleaned.editorial?.warnings.join(' ')).toContain('Se retiraron 2 repeticiones literales');
 for(const [index,segment] of cleaned.segments.entries()){
  expect(segment.turns?.map(turn=>({id:turn.id,kind:turn.kind,text:turn.text}))).toEqual([
   {id:segment.eventId+':turn-2',kind:'story',text:f.prompts[index].events[0].description},
   {id:segment.eventId+':turn-3',kind:'comment',text:reactions[index]}
  ]);
  expect(segment.text).toBe(f.prompts[index].events[0].description+' '+reactions[index]);
 }
 expect(cleaned.segments[0]).toMatchObject({start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(cleaned.segments[1]).toMatchObject({start:82,end:85,evidence:['l3'],sourceRanges:[{start:82,end:85}]});
 expect((await readHumorMemory(f.memory)).map(entry=>({punchline:entry.punchline,revision:entry.revision}))).toEqual(reactions.map(punchline=>({punchline,revision:cleaned.revision})));
 const memory=await readFile(f.memory,'utf8'),history=await f.reopen().history('p');expect(history).toHaveLength(1);
 expect(history[0]).toMatchObject({origin:'before-repetition-cleanup',sourceCompatible:true,paragraphs:2,editedParagraphs:0});
 const raw=JSON.parse(await readFile(path.join(f.folder,'script-history',history[0].revision+'.json'),'utf8')) as ScriptResult;
 for(const [index,segment] of raw.segments.entries()){
  const sentence=f.prompts[index].events[0].description;
  expect(segment.turns?.map(turn=>turn.text)).toEqual([sentence,sentence,reactions[index]]);expect(segment.text).toBe([sentence,sentence,reactions[index]].join(' '));
  expect(segment.turns?.map(turn=>turn.id)).toEqual([1,2,3].map(turn=>segment.eventId+':turn-'+turn));
  expect({...segment,text:cleaned.segments[index].text,turns:cleaned.segments[index].turns}).toEqual(cleaned.segments[index]);
 }
 expect(raw.editorial?.deliveryReview?.issues.map(issue=>({paragraph:issue.paragraph,code:issue.code}))).toEqual([{paragraph:1,code:'repeated_sentence'},{paragraph:2,code:'repeated_sentence'}]);
 const restored=await f.reopen().restore('p',raw.revision);
 expect(restored.revision).not.toBe(raw.revision);expect(restored.origin).toBe('before-repetition-cleanup');expect(restored.segments).toEqual(raw.segments);expect(restored.reviewedAt).toBeNull();
 expect((await f.reopen().state('p')).result).toEqual(restored);expect(await readFile(f.memory,'utf8')).toBe(memory);
 const savedCleaned=JSON.parse(await readFile(path.join(f.folder,'script-history',cleaned.revision+'.json'),'utf8')) as ScriptResult;
 expect(savedCleaned).toEqual(cleaned);
});

it('reescribe acotaciones una sola vez y compacta las repeticiones del borrador corregido sin otra llamada al modelo',async()=>{
 const f=await fixture(async prompt=>!prompt.deliveryRewrite?pilotBadAnswer(prompt):{segments:prompt.events.map(event=>({eventId:event.id,turns:[
  {speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:event.description},
  {speaker:'burro',kind:'comment',intent:'neutral',action:'talk',text:event.description},
  {speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:joke}
 ],humor:{mechanism:'practical_cost',premise:event.description}}))});
 await f.scripts.start('p',f.options);const state=await finish(f.scripts);
 expect(state.job.status,state.job.message).toBe('completed');expect(f.prompts).toHaveLength(2);
 expect(f.prompts[1].deliveryRewrite?.issues.map(issue=>issue.code)).toEqual(['presenter_direction']);
 const sentence=f.prompts[0].events[0].description,segment=state.result!.segments[0];
 expect(segment.turns?.map(turn=>({id:turn.id,text:turn.text}))).toEqual([{id:'b1:event-1:turn-1',text:sentence},{id:'b1:event-1:turn-3',text:joke}]);
 expect(segment).toMatchObject({text:sentence+' '+joke,start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(state.result?.editorial?.deliveryReview).toEqual({rewriteAttempted:1,paragraphsRewritten:1,issues:[]});
 const history=await f.scripts.history('p');expect(history).toHaveLength(1);expect(history[0].origin).toBe('before-repetition-cleanup');
 const raw=JSON.parse(await readFile(path.join(f.folder,'script-history',history[0].revision+'.json'),'utf8')) as ScriptResult;
 expect(raw.segments[0].turns?.map(turn=>turn.text)).toEqual([sentence,sentence,joke]);expect(raw.segments[0].text).toBe([sentence,sentence,joke].join(' '));
 expect(raw.editorial?.deliveryReview).toMatchObject({rewriteAttempted:1,paragraphsRewritten:1,issues:[{paragraph:1,code:'repeated_sentence'}]});
 expect((await readHumorMemory(f.memory)).map(entry=>entry.punchline)).toEqual([joke]);
});

it.each(['turn','paragraph'] as const)('una edición manual de %s conserva repeticiones, limpia la etiqueta de origen y se restaura sin limpieza automática',async mode=>{
 const f=await fixture(async prompt=>({segments:prompt.events.map(event=>({eventId:event.id,turns:[
  {speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:event.description},
  {speaker:'burro',kind:'comment',intent:'neutral',action:'talk',text:event.description}
 ],humor:null}))}));
 await f.scripts.start('p',f.options);await finish(f.scripts);
 const raw=(await f.scripts.history('p')).find(entry=>entry.origin==='before-repetition-cleanup')!;
 const restored=await f.scripts.restore('p',raw.revision),segment=restored.segments[0],sentence=segment.turns![0].text,text=[sentence,sentence,sentence].join(' ');
 const memory=await readHumorMemory(f.memory);
 const manual=mode==='turn'?await f.scripts.editTurn('p',segment.id,segment.turns![0].id,restored.revision,text):await f.scripts.edit('p',segment.id,restored.revision,text);
 expect(manual.origin).toBeUndefined();expect(manual.reviewedAt).toBeNull();expect(manual.segments[0]).toMatchObject({edited:true,start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(manual.segments[0].text).toBe(mode==='turn'?text+' '+sentence:text);
 if(mode==='turn')expect(manual.segments[0].turns?.map(turn=>turn.text)).toEqual([text,sentence]);else expect(manual.segments[0].turns).toBeUndefined();
 const exact=await readFile(path.join(f.folder,'script.json'),'utf8');
 expect((await f.reopen().state('p')).result).toEqual(manual);expect(await readHumorMemory(f.memory)).toEqual(memory);
 await f.scripts.start('p',f.options);expect((await finish(f.scripts)).job.status).toBe('completed');
 expect(await readFile(path.join(f.folder,'script-history',manual.revision+'.json'),'utf8')).toBe(exact);
 const restoredManual=await f.reopen().restore('p',manual.revision);
 expect(restoredManual.segments).toEqual(manual.segments);expect(restoredManual.origin).toBeUndefined();expect(await readHumorMemory(f.memory)).toEqual(memory);
});

it('editar un turno conserva sus fuentes, actualiza el agregado, invalida revisión y guarda la revisión manual en el historial',async()=>{
 const f=await fixture();await f.scripts.start('p',f.options);const first=(await finish(f.scripts)).result!;
 const reviewed=await f.scripts.review('p',first.revision);const segment=reviewed.segments[0];
 const manual=await f.scripts.editTurn('p',segment.id,segment.turns![1].id,reviewed.revision,'Mejor buscamos un camino que sí deje pasar.');
 expect(manual.reviewedAt).toBeNull();expect(manual.revision).not.toBe(reviewed.revision);
 expect(manual.segments[0]).toMatchObject({text:segment.turns![0].text+' Mejor buscamos un camino que sí deje pasar.',edited:true,start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}]});
 expect(manual.segments[0].humor).toBeUndefined();
 await expect(f.scripts.editTurn('p',segment.id,segment.turns![0].id,reviewed.revision,'Cambio viejo')).rejects.toThrow('cambió');
 const exact=await readFile(path.join(f.folder,'script.json'),'utf8');await f.scripts.start('p',f.options);expect((await finish(f.scripts)).job.status).toBe('completed');
 expect(await readFile(path.join(f.folder,'script-history',manual.revision+'.json'),'utf8')).toBe(exact);
 const restored=await f.scripts.restore('p',manual.revision);expect(restored.segments).toEqual(manual.segments);expect(restored.reviewedAt).toBeNull();
 expect(await f.scripts.text('p')).toContain('no se locutan');expect(await f.scripts.text('p')).toContain('MAX (');
});

it.each(['cancelled','failed','stale'] as const)('los turnos parciales no contaminan memoria ni reemplazan el guion anterior al terminar: %s',async outcome=>{
 let trial=false,enter!:()=>void,release!:()=>void;
 const ready=new Promise<void>(resolve=>enter=resolve),gate=new Promise<void>(resolve=>release=resolve);
 const f=await fixture(async(p,signal)=>{
  if(trial&&p.events[0].id==='b1:event-2'){
   enter();await new Promise<void>((resolve,reject)=>{gate.then(resolve,reject);signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});
   if(outcome==='failed')throw Error('El modelo local dejó de responder.');
  }
  return answer(p,trial?'Para ese desvío voy a necesitar zapatos nuevos.':joke);
 });
 await f.scripts.start('p',f.options);const previous=(await finish(f.scripts)).result!;const memory=await readFile(f.memory,'utf8');trial=true;
 await f.scripts.start('p',{...f.options,eventIds:['b1:event-1','b1:event-2']});await ready;
 expect(await readFile(f.memory,'utf8')).toBe(memory);expect((await f.scripts.state('p')).result).toEqual(previous);
 await expect(f.scripts.start('p',f.options)).rejects.toThrow('curso');
 if(outcome==='cancelled')await f.scripts.cancel('p');else{if(outcome==='stale')f.stale();release();}
 const state=await finish(f.scripts);expect(state.job.status).toBe(outcome==='cancelled'?'cancelled':'failed');expect(state.result).toEqual(previous);
 expect(await readFile(f.memory,'utf8')).toBe(memory);
});

it.each([joke,'El puente cobra peaje incluso cuando está clausurado.'])('elimina un remate publicado repetido, manteniendo toda la narración: %s',async repeated=>{
 let current=joke;const f=await fixture(async p=>answer(p,current));await f.scripts.start('p',f.options);await finish(f.scripts);current=repeated;
 await f.scripts.start('p',f.options);const state=await finish(f.scripts);expect(state.job.status,state.job.message).toBe('completed');
 const segment=state.result!.segments[0];expect(segment.turns).toHaveLength(1);expect(segment.turns![0].kind).toBe('story');expect(segment.text).toBe(f.prompts[0].events[0].description);
 expect(segment.evidence).toEqual(['l1','l2']);expect(state.result!.editorial!.warnings.join(' ')).toContain('repetido');expect(await readHumorMemory(f.memory)).toHaveLength(1);
});

it('una escena de duelo conserva solo relato con indicaciones serenas aunque el modelo proponga un chiste',async()=>{
 const f=await fixture();f.grief();await f.scripts.start('p',f.options);const state=await finish(f.scripts);
 expect(state.job.status,state.job.message).toBe('completed');expect(f.prompts[0].humorPlans?.[0].allowHumor).toBe(false);
 expect(state.result?.segments[0].turns).toEqual([expect.objectContaining({kind:'story',intent:'tender',action:'talk'})]);
 expect(state.result?.segments[0].text).toContain('padre murió');expect(await readHumorMemory(f.memory)).toEqual([]);
});

it.each(['gato','burro'] as const)('el modo individual de %s conserva el personaje elegido y las fuentes sin inventar un compañero',async speaker=>{
 const f=await fixture(async p=>({segments:p.events.map(event=>({eventId:event.id,turns:[{speaker,kind:'story',intent:'neutral',action:'talk',text:event.description}],humor:null}))}));
 await f.scripts.start('p',{...f.options,narratorMode:speaker});const state=await finish(f.scripts);
 expect(state.job.status,state.job.message).toBe('completed');expect(state.result?.segments[0].turns).toEqual([expect.objectContaining({speaker,kind:'story'})]);
 expect(state.result?.segments[0].evidence).toEqual(['l1','l2']);expect(await readHumorMemory(f.memory)).toEqual([]);
});

it('los parámetros anteriores conservan la narración individual sin turnos ni memoria de personajes',async()=>{
 const f=await fixture(async p=>({segments:p.events.map(e=>({eventId:e.id,text:e.description}))}));
 const {narratorMode:_,humorLevel:__,...legacy}=f.options;expect(ScriptOptions.parse(legacy).narratorMode).toBe('single');
 await f.scripts.start('p',legacy);const state=await finish(f.scripts);expect(state.job.status,state.job.message).toBe('completed');expect(state.result?.segments[0].turns).toBeUndefined();
 expect(f.prompts[0].characterWriting).toBeUndefined();expect(await readHumorMemory(f.memory)).toEqual([]);
});
