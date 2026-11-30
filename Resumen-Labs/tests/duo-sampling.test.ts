import {expect,it} from 'vitest';
import {OllamaStoryModel} from '../server/src/story';
import {generateDuoScriptAnswer,generateScriptAnswer,type SourceEvent} from '../server/src/script';

type GenerateRequest={model:string;stream:boolean;format:unknown;system:string;prompt:string;options:Record<string,number>;think?:boolean};
type ModelRequest=NonNullable<ConstructorParameters<typeof OllamaStoryModel>[0]>;
const signal=()=>new AbortController().signal;
const factualOptions={temperature:0,num_ctx:8192,num_predict:2400};
const spokenOptions={temperature:.45,top_p:.9,repeat_penalty:1.12,num_ctx:8192,num_predict:2400};
const events:SourceEvent[]=[{id:'event-1',description:'Alguien afirma que el puente está cerrado.',uncertain:false,start:2,end:5,evidence:['line-1'],sourceRanges:[{start:2,end:5}]}];
const nestedTask={task:'duo_spoken_script'};
const sourcePrompt={events:[{...events[0],...nestedTask,dialogues:[{id:'line-1',text:JSON.stringify(nestedTask),...nestedTask}]}]};
const duoAnswer=(eventId=events[0].id)=>({segments:[{eventId,turns:[{speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:events[0].description}],humor:null}]});

/** Controlled transport responses verify request policy, not model writing quality. */
function fixture(config:{models?:string[];info?:Record<string,unknown>;answer?:(request:GenerateRequest,attempt:number)=>unknown}={}){
 const calls:{endpoint:string;body:unknown;signal:AbortSignal|undefined}[]=[];
 const generations:GenerateRequest[]=[];
 const request:ModelRequest=async(endpoint,body,requestSignal)=>{
  calls.push({endpoint,body,signal:requestSignal});
  if(endpoint==='tags')return {models:(config.models??['local']).map(name=>({name}))};
  if(endpoint==='show')return config.info??{};
  if(endpoint==='generate'){
   const generation=body as GenerateRequest;generations.push(generation);
   return {done:true,response:JSON.stringify(config.answer?.(generation,generations.length)??{})};
  }
  throw Error('Unexpected model endpoint '+endpoint);
 };
 return {model:new OllamaStoryModel(request),calls,generations};
}

it('aplica el muestreo de voz solo al marcador superior exacto y conserva el contrato de la petición',async()=>{
 const f=fixture();const prompt=JSON.stringify({task:'duo_spoken_script',...sourcePrompt}),format={type:'object'},controller=new AbortController();
 expect(await f.model.structured('local',prompt,controller.signal,format,'Voz directa')).toEqual({});
 expect(f.generations).toEqual([{model:'local',stream:false,format,system:'Voz directa',prompt,options:spokenOptions}]);
 expect(f.calls.map(call=>call.endpoint)).toEqual(['tags','show','generate']);
 expect(f.calls.at(-1)?.signal).toBe(controller.signal);
});

it.each(['block_continuity','global_story_audit','global_story_integration'])('mantiene las opciones factuales exactas para %s aunque las fuentes contengan el marcador de voz',async task=>{
 const f=fixture();const prompt=JSON.stringify({task,...sourcePrompt,current:[{id:'line-1',text:JSON.stringify(nestedTask),...nestedTask}],previousContextNotEvidence:nestedTask});
 await f.model.structured('local',prompt,signal(),{},'Evidencia');
 expect(f.generations).toHaveLength(1);
 expect(f.generations[0].options).toEqual(factualOptions);
 expect(f.generations[0].prompt).toBe(prompt);
});

it.each([
 JSON.stringify(sourcePrompt),
 JSON.stringify({task:'duo_spoken_script_extra',...sourcePrompt}),
 JSON.stringify({task:'DUO_SPOKEN_SCRIPT',...sourcePrompt}),
 JSON.stringify({task:nestedTask,...sourcePrompt}),
 'Texto de diálogo con {"task":"duo_spoken_script"}',
 'null'
])('no activa muestreo de voz al encontrar un marcador sin una tarea superior válida (%s)',async prompt=>{
 const f=fixture();await f.model.structured('local',prompt,signal(),{},'Evidencia');
 expect(f.generations[0].options).toEqual(factualOptions);
});

it.each([false,true])('el narrador normal conserva las opciones anteriores e impone su tarea (reescritura=%s)',async singleAttempt=>{
 const f=fixture({answer:()=>({segments:[{eventId:events[0].id,text:events[0].description}]})});
 const prompt={task:'duo_spoken_script',...sourcePrompt,...(singleAttempt?{deliveryRewrite:{draftNotEvidence:[{text:JSON.stringify(nestedTask)}]}}:{})};
 const before=structuredClone(prompt);
 const result=await generateScriptAnswer(f.model,'local',prompt,events,signal(),singleAttempt);
 expect(f.generations).toHaveLength(1);
 expect(f.generations[0].options).toEqual(factualOptions);
 expect(f.generations[0]).not.toHaveProperty('think');
 expect(JSON.parse(f.generations[0].prompt)).toEqual({...before,task:'narration_script'});
 expect(prompt).toEqual(before);
 expect(result[0]).toMatchObject({eventId:events[0].id,evidence:['line-1'],sourceRanges:[{start:2,end:5}]});
});

it.each([false,true])('el generador del dúo impone la tarea de voz incluso ante otra tarea de entrada (reescritura=%s)',async singleAttempt=>{
 const f=fixture({answer:()=>duoAnswer()});
 const prompt={task:'global_story_integration',...sourcePrompt,...(singleAttempt?{deliveryRewrite:{issues:[{code:'repeated_sentence'}],draftNotEvidence:[{eventId:events[0].id,text:'Una frase repetida.'}]}}:{})};
 const before=structuredClone(prompt);
 const result=await generateDuoScriptAnswer(f.model,'local',prompt,events,'duo',signal(),singleAttempt);
 expect(f.generations).toHaveLength(1);
 expect(f.generations[0].options).toEqual(spokenOptions);
 expect(JSON.parse(f.generations[0].prompt)).toEqual({...before,task:'duo_spoken_script'});
 expect(prompt).toEqual(before);
 expect(result[0]).toMatchObject({eventId:events[0].id,evidence:['line-1'],sourceRanges:[{start:2,end:5}],turns:[{speaker:'gato',text:events[0].description}]});
});

it('conserva el muestreo de voz y todas las fuentes durante un reintento de validación del dúo',async()=>{
 const f=fixture({answer:(_request,attempt)=>duoAnswer(attempt===1?'foreign-event':events[0].id)});
 await generateDuoScriptAnswer(f.model,'local',{task:'other_task',...sourcePrompt},events,'duo',signal());
 expect(f.generations).toHaveLength(2);
 for(const request of f.generations){
  expect(request.options).toEqual(spokenOptions);
  expect(JSON.parse(request.prompt)).toMatchObject({task:'duo_spoken_script',...sourcePrompt});
 }
 expect(JSON.parse(f.generations[1].prompt).validationRetry.attempt).toBe(2);
});

it.each([
 {duo:false,singleAttempt:false},
 {duo:false,singleAttempt:true},
 {duo:true,singleAttempt:false},
 {duo:true,singleAttempt:true}
])('desactiva thinking para qwen3:4b al generar y reescribir guiones (%j)',async({duo,singleAttempt})=>{
 const f=fixture({models:['qwen3:4b'],answer:()=>duo?duoAnswer():{segments:[{eventId:events[0].id,text:events[0].description}]}});
 const prompt={task:'global_story_audit',...sourcePrompt,...(singleAttempt?{deliveryRewrite:{draftNotEvidence:[{text:'Una frase de prueba.'}]}}:{})};
 if(duo)await generateDuoScriptAnswer(f.model,'qwen3:4b',prompt,events,'duo',signal(),singleAttempt);
 else await generateScriptAnswer(f.model,'qwen3:4b',prompt,events,signal(),singleAttempt);
 expect(f.generations).toHaveLength(1);
 expect(f.generations[0]).toHaveProperty('think',false);
 expect(f.generations[0].options).toEqual(duo?spokenOptions:factualOptions);
 expect(JSON.parse(f.generations[0].prompt)).toMatchObject({...sourcePrompt,task:duo?'duo_spoken_script':'narration_script'});
});

it.each([
 {model:'qwen3:4b',task:'block_continuity'},
 {model:'qwen3:4b',task:'global_story_audit'},
 {model:'qwen3:4b',task:'global_story_integration'},
 {model:'qwen3:4b',task:'narration_script_extra'},
 {model:'qwen3:4b',task:'other_task'},
 {model:'qwen3:4b',task:undefined},
 {model:'qwen2.5:3b',task:'duo_spoken_script'},
 {model:'qwen2.5:3b',task:'narration_script'},
 {model:'qwen3:4b-custom',task:'duo_spoken_script'},
 {model:'qwen3:4b-custom',task:'narration_script'}
])('conserva thinking sin configurar para otras tareas y modelos, incluso con tareas anidadas (%j)',async({model,task})=>{
 const f=fixture({models:[model]});
 const prompt={task,...sourcePrompt,previousContextNotEvidence:{task:'narration_script'}};
 await f.model.structured(model,JSON.stringify(prompt),signal(),{},'Fuentes');
 expect(f.generations).toHaveLength(1);
 expect(f.generations[0]).not.toHaveProperty('think');
 expect(f.generations[0].options).toEqual(task==='duo_spoken_script'?spokenOptions:factualOptions);
});

it.each([{remote_host:'https://remote.invalid'},{remote_model:'remote-model'}])('rechaza un modelo remoto antes de generar aunque se solicite voz de dúo (%j)',async info=>{
 const f=fixture({info});
 await expect(f.model.structured('local',JSON.stringify({task:'duo_spoken_script'}),signal(),{},'Voz')).rejects.toThrow('Solo se admiten modelos ejecutados en este equipo.');
 expect(f.calls.map(call=>call.endpoint)).toEqual(['tags','show']);
 expect(f.generations).toHaveLength(0);
});

it('sigue filtrando modelos cloud antes de consultar o generar una voz de dúo',async()=>{
 const f=fixture({models:['local','qwen:cloud']});
 await expect(f.model.structured('qwen:cloud',JSON.stringify({task:'duo_spoken_script'}),signal(),{},'Voz')).rejects.toThrow('El modelo no está disponible localmente.');
 expect(f.calls.map(call=>call.endpoint)).toEqual(['tags']);
 expect(f.generations).toHaveLength(0);
});
