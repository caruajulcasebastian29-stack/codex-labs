import {it,expect} from 'vitest';
import {Continuity,emptyMemory} from '../server/src/continuity';
import type {AnalysisResult,TranscriptSegment} from '../shared/src/types';
import type {StoryBlock,StoryModel} from '../server/src/story';

const line=(id:string,start:number,text='Ana busca la llave.'):TranscriptSegment=>({id,start,end:start+2,text,words:[],language:'es'});
const source=(lines:TranscriptSegment[],start=600,end=1200):AnalysisResult=>({schemaVersion:1,projectId:'p',createdAt:'2026-01-01',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot-1',start,end}],transcript:lines,dialogueStatus:'done'});
function model(){
  const prompts:any[]=[];
  const adapter:StoryModel={models:async()=>['local'],generate:async(_model,prompt)=>{
    const p=JSON.parse(prompt);prompts.push(p);
    if(p.task==='global_story_audit')return {events:p.events.map((e:any)=>({eventId:e.id,importance:e.description.includes('final')?5:3,role:e.description.includes('final')?'desenlace':'desarrollo'})),conflicts:[],omissions:[]};
    if(p.task==='global_story_integration')return {selectedEventIds:p.events.map((e:any)=>e.id),connections:[],conflicts:[],notes:[]};
    return {events:p.current.map((l:any)=>({description:l.text,characters:['Ana','Nombre inventado'],evidence:[l.id],uncertain:l.text.includes('quizá')})),questions:[]};
  }};
  return {prompts,adapter};
}
it('analiza solo el intervalo absoluto del bloque y conserva referencias y revelaciones',async()=>{
  const {adapter,prompts}=model(),data=source([line('l1',605),line('l2',1198,'Ana encuentra la llave al final.')]);
  const result=await new Continuity(adapter).analyze('local',data,7200,emptyMemory(),new AbortController().signal,{start:600,end:1200});
  expect(result.blocks).toHaveLength(7);
  expect(result.blocks.every(b=>b.start>=600&&b.end<=1200)).toBe(true);
  expect(prompts).toHaveLength(2);
  expect(result.blocks.flatMap(b=>b.events.flatMap(e=>e.evidence))).toEqual(['l1','l2']);
  expect(result.memory.events[0].revealedAt).toBe(607);
  expect(result.memory.characters.map(c=>c.name)).toEqual(['Ana']);
});
it('separa ventanas densas sin perder diálogos ni producir IDs repetidos',async()=>{
  const {adapter}=model(),data=source(Array.from({length:85},(_,i)=>line(`l${i}`,605+i*.1)));
  adapter.generate=async(_m,p)=>{const lines=JSON.parse(p).current;return {events:Array.from({length:Math.ceil(lines.length/20)},(_,i)=>({description:'Ana busca una llave.',characters:['Ana'],evidence:lines.slice(i*20,(i+1)*20).map((l:any)=>l.id),uncertain:false})),questions:[]};};
  const result=await new Continuity(adapter).analyze('local',data,7200,emptyMemory(),new AbortController().signal,{start:600,end:690});
  expect(result.blocks.flatMap(b=>b.events.flatMap(e=>e.evidence))).toHaveLength(85);
  expect(new Set(result.blocks.map(b=>b.id)).size).toBe(result.blocks.length);
});
it('transporta dudas como dudas y limita la memoria sin inventar confirmación',async()=>{
  const {adapter,prompts}=model(),continuity=new Continuity(adapter);
  const first=await continuity.analyze('local',source([line('l1',605,'Ana quizá conoce la clave.')]),7200,emptyMemory(),new AbortController().signal,{start:600,end:690});
  const second=await continuity.analyze('local',source([line('l2',1205)],1200,1800),7200,first.memory,new AbortController().signal,{start:1200,end:1290});
  expect(second.memory.events.find(e=>e.evidence.includes('l1'))?.uncertain).toBe(true);
  expect(prompts[1].previousContextNotEvidence.events[0].uncertain).toBe(true);
  expect(second.memory.events.length).toBeLessThanOrEqual(48);
  expect(second.memory.characters.length).toBeLessThanOrEqual(32);
  expect(second.memory.questions.length).toBeLessThanOrEqual(24);
});
it('mantiene completas las frases que cruzan el límite y pertenecen al bloque por su centro',async()=>{
  const {adapter,prompts}=model(),data=source([{...line('boundary',595),end:610}]);
  const result=await new Continuity(adapter).analyze('local',data,7200,emptyMemory(),new AbortController().signal,{start:600,end:1200});
  expect(prompts[0].current[0]).toMatchObject({id:'boundary',start:595,end:610});
  expect(result.blocks[0].events[0]).toMatchObject({start:595,end:610});
  expect(result.memory.events[0].revealedAt).toBe(610);
});
it('rechaza modelo ausente, citas inventadas y cancelación sin simular resultados',async()=>{
  const {adapter}=model(),data=source([line('l1',605)]),signal=new AbortController();
  await expect(new Continuity({...adapter,models:async()=>[]}).analyze('local',data,7200,emptyMemory(),signal.signal)).rejects.toThrow('Falta el modelo');
  await expect(new Continuity({...adapter,generate:async()=>({events:[{description:'Inventado',characters:[],evidence:['ajeno'],uncertain:false}],questions:[]})}).analyze('local',data,7200,emptyMemory(),signal.signal)).rejects.toThrow('diálogo ajeno');
  signal.abort();await expect(new Continuity(adapter).analyze('local',data,7200,emptyMemory(),signal.signal)).rejects.toThrow();
});
it('integra globalmente con fuentes originales y preserva bloques y IDs editables',async()=>{
  const {adapter,prompts}=model(),continuity=new Continuity(adapter),data=source([line('l1',605),line('l2',1198,'Ana encuentra la llave al final.')]);
  const analyzed=await continuity.analyze('local',data,7200,emptyMemory(),new AbortController().signal);
  const story=await continuity.integrate('local',data,analyzed.blocks,analyzed.memory,new AbortController().signal);
  expect(story.blocks).toBe(analyzed.blocks);
  expect(story.globalMap?.selectedEventIds).toHaveLength(2);
  expect(story.globalMap?.assessments.map(a=>a.importance)).toEqual([3,5]);
  const global=prompts.find(p=>p.task==='global_story_integration');
  expect(global.originalEvidence).toEqual(data.transcript.map((l,i)=>({id:'d'+(i+1),start:l.start,end:l.end,text:l.text})));
  expect(story.blocks.flatMap(b=>b.events.flatMap(e=>e.evidence))).toEqual(['l1','l2']);
});
it('deduplica únicamente descripción y evidencia coincidentes; registra contradicciones pendientes',async()=>{
  const {adapter}=model(),continuity=new Continuity(adapter),data=source([line('l1',605),line('l2',695)]);
  const analyzed=await continuity.analyze('local',data,7200,emptyMemory(),new AbortController().signal);
  const copy:StoryBlock={...analyzed.blocks[0],id:'duplicate',events:[{...analyzed.blocks[0].events[0]}]};
  const story=await continuity.integrate('local',data,[...analyzed.blocks,copy],analyzed.memory,new AbortController().signal);
  expect(story.globalMap?.duplicates).toHaveLength(1);
  expect(story.globalMap?.selectedEventIds).toHaveLength(2);
  expect(story.blocks).toHaveLength(analyzed.blocks.length+1);
});
it('rechaza referencias inventadas y revelaciones fuera de orden en la integración',async()=>{
  const {adapter}=model(),data=source([line('l1',605),line('l2',695)]),continuity=new Continuity(adapter);
  const analyzed=await continuity.analyze('local',data,7200,emptyMemory(),new AbortController().signal);
  for(const invented of [false,true]){
    const bad:StoryModel={...adapter,generate:async(m,p,s)=>{const parsed=JSON.parse(p);if(parsed.task==='global_story_integration')return {selectedEventIds:invented?['inexistente']:parsed.events.map((e:any)=>e.id).reverse(),connections:[],conflicts:[],notes:[]};return adapter.generate(m,p,s);}};
    await expect(new Continuity(bad).integrate('local',data,analyzed.blocks,analyzed.memory,new AbortController().signal)).rejects.toThrow(invented?'referencias':'revelación');
  }
});
it('ordena una revelación por su última fuente, aunque su primera cita sea anterior',async()=>{
  const {adapter,prompts}=model(),data=source([line('early',605),line('middle',650),line('late',695)]),continuity=new Continuity(adapter);
  const event=(description:string,evidence:string[],start:number,end:number)=>({description,characters:[],evidence,uncertain:false,start,end});
  const blocks:StoryBlock[]=[{id:'b',start:600,end:720,shotIds:['shot-1'],status:'analyzed',questions:[],events:[event('Una revelación requiere ambas pistas.', ['early','late'],605,697),event('Un obstáculo ya conocido.', ['middle'],650,652)]}];
  const story=await continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal);
  expect(story.globalMap?.orderedEventIds).toEqual(['b:event-2','b:event-1']);
  expect(story.globalMap?.selectedEventIds).toEqual(['b:event-2','b:event-1']);
  expect(prompts.find(p=>p.task==='global_story_integration').events.map((e:any)=>e.id)).toEqual(['e1','e2']);
  const bad:StoryModel={...adapter,generate:async(m,p,s)=>{
    const parsed=JSON.parse(p);
    if(parsed.task==='global_story_integration')return {selectedEventIds:parsed.events.map((event:any)=>event.id).reverse(),connections:[],conflicts:[],notes:[]};
    return adapter.generate(m,p,s);
  }};
  await expect(new Continuity(bad).integrate('local',data,blocks,emptyMemory(),new AbortController().signal)).rejects.toThrow('revelación');
});
it('no aporta contexto revelado después del tramo y conserva la primera mención del personaje',async()=>{
  const {adapter,prompts}=model(),continuity=new Continuity(adapter);
  const future={...emptyMemory(),events:[{id:'future',description:'El desenlace todavía no se ha revelado.',evidence:['later'],revealedAt:1500,uncertain:true}]};
  const first=await continuity.analyze('local',source([line('l1',605)]),7200,future,new AbortController().signal,{start:600,end:690});
  expect(prompts[0].previousContextNotEvidence.events).toEqual([]);
  const second=await continuity.analyze('local',source([line('l2',695)]),7200,first.memory,new AbortController().signal,{start:690,end:780});
  const character=second.memory.characters.find(c=>c.name==='Ana');
  expect(character?.revealedAt).toBe(607);expect(character?.evidence).toEqual(['l1','l2']);
});

function globalInput(count:number,longIds=false){
  const lines=Array.from({length:count},(_,i)=>line(`original-line-${i}-${longIds?'x'.repeat(400):'saved'}`,605+i*3,`Ana confirma la pista ${i}.`));
  const blocks:StoryBlock[]=[{id:'original-narrative-'+(longIds?'n'.repeat(400):'saved'),start:600,end:7200,shotIds:['shot-1'],questions:[],status:'analyzed',events:lines.map(l=>({description:l.text,characters:['Ana'],evidence:[l.id],start:l.start,end:l.end,uncertain:false}))}];
  return {data:source(lines,600,7200),blocks};
}
function checkpointStore(){
  const values=new Map<string,unknown>();
  return {values,checkpoint:{load:async(key:string)=>values.get(key)??null,save:async(key:string,value:unknown)=>{values.set(key,structuredClone(value));}}};
}
it('compacta un mapa grande sin alterar diálogos, tiempos ni referencias guardadas',async()=>{
  const {data,blocks}=globalInput(24,true),{adapter}=model();const requests:{prompt:any;format:any;system:string}[]=[];
  adapter.structured=async(name,text,signal,format,system)=>{requests.push({prompt:JSON.parse(text),format,system});return adapter.generate(name,text,signal);};
  const result=await new Continuity(adapter).integrate('local',data,blocks,emptyMemory(),new AbortController().signal);
  expect(result.blocks).toBe(blocks);expect(result.globalMap?.assessments).toHaveLength(24);expect(result.globalMap?.orderedEventIds).toHaveLength(24);
  expect(result.blocks[0].events.map(event=>event.evidence[0])).toEqual(data.transcript.map(l=>l.id));
  for(const request of requests){
    expect(JSON.stringify(request.prompt).length+JSON.stringify(request.format).length+request.system.length).toBeLessThanOrEqual(19000);
    expect(request.prompt.events.every((event:any)=>/^e\d+$/.test(event.id))).toBe(true);
    expect(request.prompt.originalEvidence.every((line:any)=>/^d\d+$/.test(line.id))).toBe(true);
    for(const evidence of request.prompt.originalEvidence){const original=data.transcript.find(line=>line.start===evidence.start)!;expect(evidence).toMatchObject({text:original.text,end:original.end});}
  }
  expect(result.globalMap?.selectedEventIds.every(id=>id.startsWith(blocks[0].id+':event-'))).toBe(true);
});
it('reanuda auditorías e integración únicamente desde respuestas guardadas que vuelven a validarse',async()=>{
  const {data,blocks}=globalInput(10),{adapter,prompts}=model(),store=checkpointStore(),continuity=new Continuity(adapter);
  const first=await continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal,{checkpoint:store.checkpoint});
  const calls=prompts.length;expect(calls).toBe(3);expect(store.values.size).toBe(3);
  const second=await continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal,{checkpoint:store.checkpoint});
  expect(prompts).toHaveLength(calls);expect(second.globalMap).toEqual(first.globalMap);
  const audit=[...store.values.entries()].find(([,value])=>Array.isArray((value as any).events))!;
  const corrupt=structuredClone(audit[1]) as any;corrupt.events[0].eventId='invented-handle';store.values.set(audit[0],corrupt);
  const third=await continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal,{checkpoint:store.checkpoint});
  expect(prompts).toHaveLength(calls+1);expect(third.globalMap).toEqual(first.globalMap);
});
it('conserva las auditorías válidas si falla el último JSON y no guarda respuestas parciales',async()=>{
  const {data,blocks}=globalInput(10),{adapter}=model(),store=checkpointStore();const original=adapter.generate;
  let fail=true,audits=0,finals=0;
  adapter.generate=async(name,text,signal)=>{
    if(JSON.parse(text).task==='global_story_integration'){finals++;if(fail)throw new SyntaxError('Incomplete JSON');}
    else audits++;
    return original(name,text,signal);
  };
  const continuity=new Continuity(adapter);
  await expect(continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal,{checkpoint:store.checkpoint})).rejects.toThrow('JSON');
  expect(audits).toBe(2);expect(finals).toBe(3);expect(store.values.size).toBe(2);
  fail=false;
  const result=await continuity.integrate('local',data,blocks,emptyMemory(),new AbortController().signal,{checkpoint:store.checkpoint});
  expect(audits).toBe(2);expect(finals).toBe(4);expect(store.values.size).toBe(3);expect(result.globalMap?.selectedEventIds).toHaveLength(10);
});
