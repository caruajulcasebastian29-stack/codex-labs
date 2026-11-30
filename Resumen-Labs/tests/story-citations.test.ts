import {afterEach,expect,it} from 'vitest';
import {createServer,type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {createOllamaClientForTests} from '../server/src/ollama-http';
import {Continuity,emptyMemory} from '../server/src/continuity';
import {generateStoryAnswer,OllamaStoryModel,ModelOutputLimitError,type StoryBlock,type StoryModel} from '../server/src/story';
import type {AnalysisResult,TranscriptSegment} from '../shared/src/types';

const lines:TranscriptSegment[]=[
 {id:'work-2-line-143',start:605,end:608,text:'Ana afirma que la salida está cerrada.',words:[],language:'es'},
 {id:'work-2-line-144',start:609,end:612,text:'Tenemos que buscar otra salida.',words:[],language:'es'}
];
const prompt={task:'block_continuity',previousContextNotEvidence:{events:[{description:'Una puerta fue abierta antes.'}]},current:lines.map(({id,start,end,text})=>({id,start,end,text}))};
const answer=(evidence=lines.map(line=>line.id))=>({events:[{description:'Se afirma que una salida está cerrada y hay que buscar otra.',characters:['Ana'],evidence,uncertain:true}],questions:[]});
const signal=()=>new AbortController().signal;
const servers:Server[]=[];
afterEach(async()=>{await Promise.all(servers.splice(0).map(server=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})));});
async function httpModel(handler:(endpoint:string,body:Record<string,any>|null)=>unknown){
 const server=createServer(async(req,res)=>{try{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const text=Buffer.concat(chunks).toString('utf8');const result=handler(req.url!,text?JSON.parse(text):null);res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));}catch{res.writeHead(500);res.end('{}');}});servers.push(server);
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));return new OllamaStoryModel(createOllamaClientForTests((server.address() as AddressInfo).port));
}

it('no acepta JSON aparentemente cerrado cuando Ollama indica que agotó los tokens',async()=>{
 const model=await httpModel(endpoint=>endpoint==='/api/tags'?{models:[{name:'local'}]}:endpoint==='/api/show'?{}:{done:true,done_reason:'length',eval_count:2400,response:'{"selectedEventIds":[],"connections":[],"conflicts":[],"notes":[]}'});
 await expect(model.structured('local',JSON.stringify({task:'global_story_integration'}),signal(),{},'Editorial')).rejects.toMatchObject({name:'ModelOutputLimitError',code:'MODEL_OUTPUT_LIMIT',task:'global_story_integration',outputTokens:2400});
});

it('reintenta una cita ajena y sólo devuelve la respuesta corregida con tiempos originales',async()=>{
 let calls=0;
 const retries:number[]=[];
 const model:StoryModel={models:async()=>['local'],generate:async()=>++calls===1?answer(['work-1-line-143']):answer()};
 const result=await generateStoryAnswer(model,'local',prompt,lines,signal(),attempt=>retries.push(attempt));
 expect(calls).toBe(2);
 expect(retries).toHaveLength(1);
 expect(result.events).toHaveLength(1);
 expect(result.events[0]).toMatchObject({evidence:lines.map(line=>line.id),start:605,end:612,uncertain:true});
});

it('agota tres intentos sin borrar la cita inválida ni fabricar un resultado vacío',async()=>{
 let calls=0;
 const model:StoryModel={models:async()=>['local'],generate:async()=>{calls++;return answer(['inventado']);}};
 await expect(generateStoryAnswer(model,'local',prompt,lines,signal())).rejects.toThrow();
 expect(calls).toBe(3);
});

it('rechaza una respuesta con citas válidas mezcladas con ajenas y solicita una respuesta completa',async()=>{
 let calls=0;
 const model:StoryModel={models:async()=>['local'],generate:async()=>++calls===1?answer([lines[0].id,'inventado']):answer([lines[1].id])};
 const result=await generateStoryAnswer(model,'local',prompt,lines,signal());
 expect(calls).toBe(2);
 expect(result.events[0].evidence).toEqual([lines[1].id]);
 expect(result.events[0]).toMatchObject({start:609,end:612});
});

it('reintenta respuestas sin estructura y JSON incompleto dentro del mismo límite',async()=>{
 let calls=0;
 const model:StoryModel={models:async()=>['local'],generate:async()=>{
  calls++;
  if(calls===1)return {events:[{}]};
  if(calls===2)throw new SyntaxError('Unexpected end of JSON input');
  return answer();
 }};
 const result=await generateStoryAnswer(model,'local',prompt,lines,signal());
 expect(calls).toBe(3);
 expect(result.events[0].evidence).toEqual(lines.map(line=>line.id));
});

it('detiene los reintentos cuando se cancela mientras llega una respuesta inválida',async()=>{
 let calls=0;
 const controller=new AbortController();
 const model:StoryModel={models:async()=>['local'],generate:async()=>{calls++;controller.abort();return answer(['inventado']);}};
 await expect(generateStoryAnswer(model,'local',prompt,lines,controller.signal)).rejects.toThrow();
 expect(calls).toBe(1);
});

it('no repite errores de conexión como si fueran respuestas corregibles del modelo',async()=>{
 let calls=0;
 const failure=new Error('Connection refused');
 const model:StoryModel={models:async()=>['local'],generate:async()=>{calls++;throw failure;}};
 await expect(generateStoryAnswer(model,'local',prompt,lines,signal())).rejects.toBe(failure);
 expect(calls).toBe(1);
});

it('envía a Ollama un esquema HTTP que sólo permite los IDs exactos del tramo actual',async()=>{
 const requests:{endpoint:string;body:Record<string,any>|null}[]=[];
 const model=await httpModel((endpoint,body)=>{
  requests.push({endpoint,body});
  if(endpoint==='/api/tags')return {models:[{name:'local',digest:'local-digest'}]};
  if(endpoint==='/api/show')return {};
  if(endpoint==='/api/generate')return {done:true,response:JSON.stringify(answer())};
  throw Error('Unexpected model endpoint '+endpoint);
 });
 const result=await generateStoryAnswer(model,'local',prompt,lines,signal());
 const generation=requests.filter(request=>request.endpoint==='/api/generate');
 expect(generation).toHaveLength(1);
 const schema=generation[0].body!.format;
 expect(schema.properties.events.items.properties.evidence.items.enum).toEqual(lines.map(line=>line.id));
 expect(generation[0].body!.stream).toBe(false);
 expect(result.events[0].evidence).toEqual(lines.map(line=>line.id));
});

it('no convierte las referencias de memoria en fuentes del nuevo tramo',async()=>{
 const oldId='work-1-line-999';
 const memory={
  characters:[{name:'Ana',evidence:[oldId],revealedAt:12,status:'mentioned' as const}],
  events:[{id:'prior-event',description:'Ana preguntó por una puerta.',evidence:[oldId],revealedAt:12,uncertain:true}],
  questions:[{text:'¿Quién abrió la puerta?',evidence:[oldId],revealedAt:12}]
 };
 const prompts:Record<string,any>[]=[];
 const formats:Record<string,any>[]=[];
 const model:StoryModel={
  models:async()=>['local'],
  generate:async()=>{throw Error('Structured model output is required by this adapter.');},
  structured:async(_model,text,_signal,format)=>{
   prompts.push(JSON.parse(text));formats.push(format as Record<string,any>);
   return prompts.length===1?answer([oldId]):answer();
  }
 };
 const source:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'controlled',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot',start:600,end:690}],transcript:lines,dialogueStatus:'done'};
 const result=await new Continuity(model).analyze('local',source,1200,memory,signal(),{start:600,end:690});
 expect(prompts).toHaveLength(2);
 for(const sent of prompts){
  expect(sent.previousContextNotEvidence.events[0].uncertain).toBe(true);
  expect(JSON.stringify(sent.previousContextNotEvidence)).not.toContain(oldId);
 }
 for(const format of formats)expect(format.properties.events.items.properties.evidence.items.enum).toEqual(lines.map(line=>line.id));
 expect(result.blocks.flatMap(block=>block.events.flatMap(event=>event.evidence))).toEqual(lines.map(line=>line.id));
 expect(result.memory.events.find(event=>event.id==='prior-event')?.evidence).toEqual([oldId]);
});

it('reintenta una respuesta truncada de Ollama manteniendo el esquema de fuentes actuales',async()=>{
 let generations=0;
 const model=await httpModel(endpoint=>{
  if(endpoint==='/api/tags')return {models:[{name:'local'}]};
  if(endpoint==='/api/show')return {};
  if(endpoint==='/api/generate')return {done:++generations>1,response:JSON.stringify(answer())};
  throw Error('Unexpected model endpoint '+endpoint);
 });
 const result=await generateStoryAnswer(model,'local',prompt,lines,signal());
 expect(generations).toBe(2);
 expect(result.events[0].evidence).toEqual(lines.map(line=>line.id));
});

it('restringe también la auditoría e integración global y reintenta sus referencias inválidas',async()=>{
 const source:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'controlled',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot',start:600,end:690}],transcript:lines,dialogueStatus:'done'};
 const blocks:StoryBlock[]=[{id:'narrative-controlled',start:600,end:690,shotIds:['shot'],status:'analyzed',questions:[],events:lines.map(line=>({description:line.text,characters:[],evidence:[line.id],start:line.start,end:line.end,uncertain:false}))}];
 const requests:{task:string;format:Record<string,any>}[]=[];
 let audits=0,integrations=0;
 const model:StoryModel={models:async()=>['local'],generate:async()=>{throw Error('Structured output expected.');},structured:async(_model,text,_signal,format)=>{
  const request=JSON.parse(text);
  requests.push({task:request.task,format:format as Record<string,any>});
  if(request.task==='global_story_audit'){
   audits++;
   return {events:request.events.map((event:any,index:number)=>({eventId:audits===1&&index===0?'foreign-event':event.id,importance:3,role:'desarrollo'})),conflicts:[],omissions:[]};
  }
  integrations++;
  return {selectedEventIds:integrations===1?['foreign-event']:request.events.map((event:any)=>event.id),connections:[],conflicts:[],notes:[]};
 }};
 const result=await new Continuity(model).integrate('local',source,blocks,emptyMemory(),signal());
 const eventIds=blocks[0].events.map((_event,index)=>blocks[0].id+':event-'+(index+1));
 expect(audits).toBe(2);expect(integrations).toBe(2);
 for(const request of requests.filter(request=>request.task==='global_story_audit')){
  const schema=request.format.properties;
  expect(schema.events.items.properties.eventId.enum).toEqual(['e1','e2']);
  expect(schema.conflicts.items.properties.eventIds.items.enum).toEqual(['e1','e2']);
  expect(schema.omissions.items.properties.evidence.items.enum).toEqual(['d1','d2']);
  expect(schema.conflicts.maxItems).toBe(3);expect(schema.omissions.maxItems).toBe(3);
 }
 for(const request of requests.filter(request=>request.task==='global_story_integration')){
  const schema=request.format.properties;
  expect(schema.selectedEventIds.items.enum).toEqual(['e1','e2']);
  expect(schema.connections.items.properties.from.enum).toEqual(['e1','e2']);
  expect(schema.connections.items.properties.to.enum).toEqual(['e1','e2']);
  expect(schema.conflicts.items.properties.eventIds.items.enum).toEqual(['e1','e2']);
  expect(schema.connections.maxItems).toBe(8);expect(schema.conflicts.maxItems).toBe(3);expect(schema.notes.maxItems).toBe(4);
 }
 expect(result.globalMap?.selectedEventIds).toEqual(eventIds);
 expect(result.blocks).toBe(blocks);
});

it('limita las omisiones a sus diálogos originales sin inventar acontecimientos para rellenarlas',async()=>{
 const source:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'controlled',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot',start:600,end:690}],transcript:lines,dialogueStatus:'done'};
 const formats:Record<string,any>[]=[];
 let calls=0;
 const model:StoryModel={models:async()=>['local'],generate:async()=>{throw Error('Structured output expected.');},structured:async(_model,text,_signal,format)=>{
  formats.push(format as Record<string,any>);calls++;
  return {events:[],conflicts:[],omissions:[{description:'Se debe revisar la afirmación sobre la salida.',evidence:calls===1?['foreign-line']:[JSON.parse(text).originalEvidence[0].id]}]};
 }};
 const result=await new Continuity(model).integrate('local',source,[],emptyMemory(),signal());
 expect(calls).toBe(2);
 for(const format of formats){
  expect(format.properties.events.maxItems).toBe(0);
  expect(format.properties.conflicts.maxItems).toBe(0);
  expect(format.properties.omissions.items.properties.evidence.items.enum).toEqual(['d1','d2']);
 }
 expect(result.globalMap?.omissions[0].evidence).toEqual([lines[0].id]);
 expect(result.blocks).toEqual([]);expect(result.globalMap?.selectedEventIds).toEqual([]);
});
