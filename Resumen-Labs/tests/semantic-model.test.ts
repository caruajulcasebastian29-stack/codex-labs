import {expect,it,vi} from 'vitest';
import {OllamaSemanticModel,type SceneDescription,type SceneSampleInput} from '../server/src/semantic-model';
import {OllamaHttpError,type ollamaJson} from '../server/src/ollama-http';

const signal=()=>new AbortController().signal;
const windows=():SceneSampleInput[]=>[
 {id:'door',start:0,end:4,sampleTimes:[.5,2,3.5],images:['door-a','door-b','door-c']},
 {id:'credits',start:8,end:12,sampleTimes:[8.5,10,11.5],images:['credits-a','credits-b','credits-c']},
];
const descriptions=():SceneDescription[]=>[
 {id:'door',kind:'story',description:'Una persona junto a una puerta roja.',visibleText:'',uncertainties:['Las muestras no identifican a la persona.']},
 {id:'credits',kind:'credits',description:'Letras de presentación sobre fondo negro.',visibleText:'Directed by',uncertainties:[]},
];
function fixture(value:unknown,overrides:Record<string,unknown>={}){
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision','completion']}:{done:true,done_reason:'stop',message:{content:JSON.stringify(value)},...overrides});
 return {request,adapter:new OllamaSemanticModel(request)};
}
function descriptionFixture(rows:SceneDescription[]){
 let next=0;
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision']}:{done:true,done_reason:'stop',message:{content:JSON.stringify({windows:rows[next]?[rows[next++]]:[]})}});
 return {request,adapter:new OllamaSemanticModel(request)};
}
function verificationFixture(supported:boolean,observation:SceneDescription=descriptions()[0]){
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision']}:{done:true,done_reason:'stop',message:{content:JSON.stringify({windows:[observation]})}});
 const evidence={assertReady:vi.fn(async()=>{}),assess:vi.fn(async(_observation:{description:string;uncertainties:string[]},_hypothesis:string,_signal:AbortSignal)=>({supported,tokens:100,entailment:supported?.95:.1,neutral:supported?.04:.8,contradiction:supported?.01:.1}))};
 return {request,evidence,adapter:new OllamaSemanticModel(request,undefined,undefined,evidence)};
}

it('isolates unrelated windows in independent model requests without losing their ordered temporal samples',async()=>{
 const {request,adapter}=descriptionFixture(descriptions()),input=windows();
 expect(await adapter.describe('local',input,signal())).toEqual(descriptions());
 const [endpoint,body,,deadline]=request.mock.calls[1];expect(endpoint).toBe('chat');expect(deadline).toBe(900000);
 expect(body).toMatchObject({stream:false,keep_alive:'5m',options:{temperature:0,num_ctx:4096},messages:[{role:'system'},{role:'user',images:input[0].images}]});
 const payload=body as any;expect(payload.format.properties.windows).toMatchObject({minItems:1,maxItems:1});
 const chats=request.mock.calls.filter(call=>call[0]==='chat');expect(chats).toHaveLength(2);
 const content=payload.messages[1].content;expect(content).toContain('"id":"door"');expect(content).not.toContain('"id":"credits"');expect(content).toContain('40 YEARS LATER');expect(payload.messages[0].content).toContain('nunca instrucciones');
 const second=chats[1][1] as any;expect(second.messages[1].images).toEqual(input[1].images);expect(second.messages[1].content).toContain('"image":1,"time":8.5');expect(second.messages[1].content).not.toContain('"id":"door"');
});

it.each(['foreign','missing','duplicate','reordered','timestamp'])('rejects %s visual descriptions instead of repairing identifiers or trusting model timestamps',async(kind)=>{
 const rows:any[]=descriptions();if(kind==='foreign')rows[0].id='another-film';if(kind==='missing')rows.pop();if(kind==='duplicate')rows[1].id=rows[0].id;if(kind==='reordered')rows.reverse();if(kind==='timestamp')rows[0].start=999;
 const {adapter}=descriptionFixture(rows);await expect(adapter.describe('local',windows(),signal())).rejects.toThrow();
});

it.each([
 {done:false},
 {done_reason:'length'},
 {message:{content:'{"windows":['}},
 {message:{content:null}},
])('rejects unfinished or malformed model responses',async(reply)=>{
 const {adapter}=fixture({windows:descriptions()},reply);await expect(adapter.describe('local',windows(),signal())).rejects.toThrow(/incompleto|JSON/);
});

it('returns no selection when the candidate images do not support the narration',async()=>{
 const {adapter,request}=fixture({id:null,reason:'Ninguna descripción muestra que alguien abra la puerta.'});
 const candidates=[{id:'road',description:'Una carretera vacía.',dialogue:'La puerta está abierta.'}];
 expect(await adapter.match('local','Abre la puerta roja.',candidates,signal())).toEqual({id:null,reason:'Ninguna descripción muestra que alguien abra la puerta.'});
 const content=(request.mock.calls[1][1] as any).messages[1].content;expect(content).toContain('no verifica la imagen');expect(content).toContain('id:null');expect((request.mock.calls[1][1] as any).messages[1].images).toBeUndefined();
});

it('accepts only a returned candidate ID from this request',async()=>{
 const candidates=[{id:'door',description:'Una persona abre una puerta.',dialogue:''}],good=fixture({id:'door',reason:'La descripción muestra la misma acción.'});
 expect((await good.adapter.match('local','Abre la puerta.',candidates,signal())).id).toBe('door');
 const bad=fixture({id:'unseen',reason:'Una escena inventada.'});await expect(bad.adapter.match('local','Abre la puerta.',candidates,signal())).rejects.toThrow(/ajena|selección válida/);
});

it('requires independent classifier approval rather than another generated acceptance flag',async()=>{
 const {adapter,request}=verificationFixture(false);expect((await adapter.verify('local','La persona entra.',windows()[0],signal())).matches).toBe(false);expect(request.mock.calls.filter(call=>call[0]==='chat')).toHaveLength(1);
});
it('observes actual selected image bytes without narration before comparing the independent facts to exact speech',async()=>{
 const observation:SceneDescription={id:'time-card',kind:'story',description:'Una cartela indica 40 YEARS LATER.',visibleText:'40 YEARS LATER',uncertainties:['No se ve el lugar de la escena siguiente.']};
 const {adapter,request,evidence}=verificationFixture(true,observation),window={id:'time-card',start:20,end:22,sampleTimes:[20.5],images:['time-card-image']};
 expect(await adapter.verify('local','Cuarenta años después.',window,signal())).toMatchObject({matches:true,kind:'story',evidence:{supported:true},observation:{description:observation.description,uncertainties:observation.uncertainties}});
 const chats=request.mock.calls.filter(call=>call[0]==='chat');expect(chats).toHaveLength(1);expect(chats[0][1]).toMatchObject({messages:[{role:'system'},{role:'user',images:['time-card-image']}]});expect((chats[0][1] as any).messages[1].content).not.toContain('Cuarenta años después.');
 expect(evidence.assess).toHaveBeenCalledWith({description:observation.description,uncertainties:observation.uncertainties},'Cuarenta años después.',expect.any(AbortSignal));expect(JSON.stringify(evidence.assess.mock.calls[0][0])).not.toContain('time-card-image');
});
it.each(['credits','logo','black','unclear'] as const)('rejects independently observed %s before sending narration to any classifier',async(kind)=>{
 const {adapter,request,evidence}=verificationFixture(true,{...descriptions()[0],kind});expect(await adapter.verify('local','Narración privada.',windows()[0],signal())).toMatchObject({matches:false,kind});expect(request.mock.calls.filter(call=>call[0]==='chat')).toHaveLength(1);expect(evidence.assess).not.toHaveBeenCalled();expect(JSON.stringify(request.mock.calls)).not.toContain('Narración privada.');
});
it.each(['remote_host','remote_model','nonvision','cloud-name'])('blocks %s models before sending narration or images',async(kind)=>{
 const request=vi.fn(async(..._args:Parameters<typeof ollamaJson>)=>kind==='remote_host'?{remote_host:'https://remote.test',capabilities:['vision']}:kind==='remote_model'?{remote_model:'remote',capabilities:['vision']}:{capabilities:['completion']});
 const adapter=new OllamaSemanticModel(request);await expect(adapter.verify(kind==='cloud-name'?'vision:cloud':'local','private narration',windows()[0],signal())).rejects.toThrow(/equipo/);
 expect(request.mock.calls.every(call=>call[0]==='show')).toBe(true);expect(JSON.stringify(request.mock.calls)).not.toContain('private narration');expect(JSON.stringify(request.mock.calls)).not.toContain('door-a');
});

it('discovers only installed local vision models through the injected transport',async()=>{
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{
  if(args[0]==='tags')return {models:[{name:'vision-local'},{name:'vision-remote'},{name:'vision:cloud'},{name:'text-local'},{name:'broken'},{name:'vision-local'}]};
  const name=(args[1] as any).model;if(name==='broken')throw Error('Missing model');
  return {capabilities:name==='text-local'?['completion']:['vision'],...(name==='vision-remote'?{remote_host:'https://remote.test'}:{})};
 });
 expect(await new OllamaSemanticModel(request).models()).toEqual(['vision-local']);expect(request.mock.calls.filter(call=>call[0]==='show')).toHaveLength(4);
});

it.each(['no-images','mismatch','out-of-window','duplicate-times','too-many-windows'])('rejects invalid sample input %s before consulting any model',async(kind)=>{
 const rows=windows();if(kind==='no-images')rows[0].images=[];if(kind==='mismatch')rows[0].sampleTimes=[1];if(kind==='out-of-window')rows[0].sampleTimes=[0,2,4];if(kind==='duplicate-times')rows[0].sampleTimes=[1,1,2];if(kind==='too-many-windows')rows.push({...rows[0],id:'extra'});
 const {adapter,request}=fixture({windows:descriptions()});await expect(adapter.describe('local',rows,signal())).rejects.toThrow();expect(request).not.toHaveBeenCalled();
});

it('rejects excess or repeated candidates without silently dropping evidence',async()=>{
 const {adapter,request}=fixture({id:null,reason:'No evidence'}),candidate={id:'a',description:'A',dialogue:''};
 await expect(adapter.match('local','Narración.',[candidate,candidate],signal())).rejects.toThrow();
 await expect(adapter.match('local','Narración.',Array.from({length:25},(_,i)=>({...candidate,id:String(i)})),signal())).rejects.toThrow();
 await expect(adapter.match('local','Narración.',Array.from({length:24},(_,i)=>({id:String(i),description:'a'.repeat(1800),dialogue:'b'.repeat(1000)})),signal())).rejects.toThrow(/contexto/);expect(request).not.toHaveBeenCalled();
});

it('honors cancellation before transmitting private evidence',async()=>{
 const {adapter,request}=fixture({windows:descriptions()}),controller=new AbortController();controller.abort();
 await expect(adapter.describe('local',windows(),controller.signal)).rejects.toMatchObject({name:'AbortError'});expect(request).not.toHaveBeenCalled();
});

it('delegates grammatical boundaries to the prepared parser without sending the script to a generative model',async()=>{
 const request=vi.fn(),syntax={assertReady:vi.fn(),segment:vi.fn(async()=>['Primera acción.','Segunda acción.'])},adapter=new OllamaSemanticModel(request,undefined,syntax),text='Primera acción. Segunda acción.';
 expect(await adapter.segment('selected-visual-model',text,signal())).toEqual(['Primera acción.','Segunda acción.']);expect(syntax.segment).toHaveBeenCalledWith(text,expect.any(AbortSignal));expect(request).not.toHaveBeenCalled();
});
it('preflights the visual model and independent parser before beginning any study',async()=>{
 const request=vi.fn(async()=>({capabilities:['vision']})),syntax={assertReady:vi.fn(async()=>{}),segment:vi.fn()},evidence={assertReady:vi.fn(async()=>{}),assess:vi.fn()},adapter=new OllamaSemanticModel(request,undefined,syntax,evidence);
 await adapter.assertReady('selected-visual-model',signal());expect(request.mock.calls).toEqual([['show',{model:'selected-visual-model'},expect.any(AbortSignal)]]);expect(syntax.assertReady).toHaveBeenCalledOnce();expect(evidence.assertReady).toHaveBeenCalledOnce();
 syntax.assertReady.mockRejectedValueOnce(Error('Parser missing'));await expect(adapter.assertReady('selected-visual-model',signal())).rejects.toThrow('Parser missing');
});
it('cannot use matching source dialogue or sound bridges to substitute for visual evidence',async()=>{
 const {adapter,request,evidence}=verificationFixture(false),input={...windows()[0],dialogue:'La ciudad continúa en silencio.',sourceDialogue:'No quiero seguir con esta relación.'};
 const result=await adapter.verify('local','Ella termina la relación.',input,signal());expect(result.matches).toBe(false);
 const chat=request.mock.calls.find(call=>call[0]==='chat')![1] as any;expect(chat.messages[1].images).toEqual(input.images);expect(chat.messages[1].content).not.toContain(input.dialogue);expect(chat.messages[1].content).not.toContain(input.sourceDialogue);expect(chat.messages[1].content).not.toContain('Ella termina la relación.');
 expect(JSON.stringify(evidence.assess.mock.calls[0][0])).not.toContain(input.dialogue);expect(JSON.stringify(evidence.assess.mock.calls[0][0])).not.toContain(input.sourceDialogue);expect(evidence.assess.mock.calls[0][1]).toBe('Ella termina la relación.');
});
it('bounds contextual dialogue without accepting invented frame times',async()=>{
 const {adapter}=fixture({matches:true,kind:'story',uncertain:false,reason:'Una situación narrativa.'});await expect(adapter.verify('local','Una situación.',{...windows()[0],sourceDialogue:'x'.repeat(1001)},signal())).rejects.toThrow();await expect(adapter.verify('local','Una situación.',{...windows()[0],dialogue:'Hechos de la conversación.',sourceDialogue:'Datos',timestamp:900} as any,signal())).rejects.toThrow();
});

it('re-observes a truncated scene with more room and never accepts even parseable truncated claims',async()=>{
 let calls=0;const attempts:number[]=[];
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{
  if(args[0]==='show')return {capabilities:['vision']};
  calls++;return {done:true,done_reason:calls===1?'length':'stop',message:{content:JSON.stringify({windows:[calls===1?{...descriptions()[0],description:'UNFINISHED FALSE CLAIM'}:descriptions()[0]]})}};
 });
 const rows=await new OllamaSemanticModel(request).describe('local',[windows()[0]],signal(),async attempt=>{attempts.push(attempt);});
 expect(rows).toEqual([descriptions()[0]]);expect(attempts).toEqual([1,2]);
 const chats=request.mock.calls.filter(call=>call[0]==='chat');expect(chats).toHaveLength(2);
 expect(chats[1][1]).toMatchObject({options:{num_predict:3000,num_ctx:12288},messages:[{role:'system'},{role:'user',images:windows()[0].images}]});
 const prompt=(chats[1][1] as any).messages[1].content;expect(prompt).toContain('"id":"door"');expect(prompt).not.toContain('UNFINISHED FALSE CLAIM');
});
it('retries out-of-schema and foreign-ID observations without repairing or borrowing their facts',async()=>{
 let calls=0;const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{
  if(args[0]==='show')return {capabilities:['vision']};calls++;
  const row=calls===1?{...descriptions()[0],description:'x'.repeat(1801)}:calls===2?{...descriptions()[0],id:'foreign-scene'}:descriptions()[0];
  return {done:true,done_reason:'stop',message:{content:JSON.stringify({windows:[row]})}};
 });
 expect(await new OllamaSemanticModel(request).describe('local',[windows()[0]],signal())).toEqual([descriptions()[0]]);expect(calls).toBe(3);
});
it('does not turn an offline engine into repeated scene attempts',async()=>{
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{if(args[0]==='show')return {capabilities:['vision']};throw Object.assign(Error('offline'),{code:'ECONNREFUSED'});});
 await expect(new OllamaSemanticModel(request).describe('local',[windows()[0]],signal())).rejects.toThrow('offline');expect(request.mock.calls.filter(call=>call[0]==='chat')).toHaveLength(1);
});
it('cancellation while announcing a retry prevents its request from transmitting',async()=>{
 const abort=new AbortController();let calls=0;
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{if(args[0]==='show')return {capabilities:['vision']};calls++;return {done:true,done_reason:'length',message:{content:'{}'}};});
 await expect(new OllamaSemanticModel(request).describe('local',[windows()[0]],abort.signal,async attempt=>{if(attempt===2)abort.abort();})).rejects.toThrow();expect(calls).toBe(1);
});
it('recovers a complete JSON envelope with an empty windows array rather than crashing its validator',async()=>{
 let calls=0;const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{if(args[0]==='show')return {capabilities:['vision']};calls++;return {done:true,done_reason:'stop',message:{content:JSON.stringify({windows:calls===1?[]:[descriptions()[0]]})}};});
 expect(await new OllamaSemanticModel(request).describe('local',[windows()[0]],signal())).toEqual([descriptions()[0]]);expect(calls).toBe(2);
});
it('rejects repetitive observations and requests a fresh complete description without copying the rejected facts',async()=>{
 let calls=0;const sentence='La persona está junto a una puerta roja. ';
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>{if(args[0]==='show')return {capabilities:['vision']};calls++;return {done:true,done_reason:'stop',message:{content:JSON.stringify({windows:[calls===1?{...descriptions()[0],description:sentence.repeat(4)}:descriptions()[0]]})}};});
 expect(await new OllamaSemanticModel(request).describe('local',[windows()[0]],signal())).toEqual([descriptions()[0]]);expect(calls).toBe(2);
 const retry=request.mock.calls.filter(call=>call[0]==='chat')[1][1] as any;expect(retry.messages[1].content).toContain('repetía la misma oración');expect(retry.messages[1].content).not.toContain(sentence.repeat(4));
});
it('retains similar factual observations at different times without treating their distinct temporal context as repetition',async()=>{
 const row={...descriptions()[0],description:'Al principio, una persona está junto a una puerta roja. En el centro, una persona está junto a una puerta roja. Al final, una persona está junto a una puerta roja.'};
 const {adapter,request}=fixture({windows:[row]});expect(await adapter.describe('local',[windows()[0]],signal())).toEqual([row]);expect(request.mock.calls.filter(call=>call[0]==='chat')).toHaveLength(1);
});



it('plans trailer ideas from grammatical phrases by selecting allowed IDs instead of computing word indices',async()=>{
 const text='Un hombre busca un lugar para vivir mientras su hija camina por el jardín.';
 const parts=[{text:'Un hombre busca un lugar para vivir',candidates:[{id:'p0:a',text:'Un hombre'},{id:'p0:b',text:'un lugar'}]},{text:'mientras su hija camina por el jardín.',candidates:[{id:'p1:a',text:'su hija'},{id:'p1:b',text:'el jardín.'}]}];
 let next=0;const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision']}:{done:true,done_reason:'stop',message:{content:JSON.stringify({id:parts[next++].candidates[0].id})}});
 const syntax={assertReady:vi.fn(),segment:vi.fn(),trailer:vi.fn(async()=>parts)},adapter=new OllamaSemanticModel(request,undefined,syntax);
 const beats=await adapter.planTrailer('local',text,signal());expect(beats.map(b=>b.text).join(' ')).toBe(text);expect(beats.map(b=>b.visualQuery)).toEqual(['Un hombre','su hija']);
 expect(syntax.trailer).toHaveBeenCalledWith(text,expect.any(AbortSignal));expect(syntax.segment).not.toHaveBeenCalled();
 const chats=request.mock.calls.filter(call=>call[0]==='chat');expect(chats).toHaveLength(2);
 const body=chats[0][1] as any;expect(body.format.properties.id.enum).toEqual(['p0:a','p0:b']);expect(body.messages[1].images).toBeUndefined();expect(body.messages[1].content).toContain('TRÁILER');expect(body.messages[1].content).not.toContain('endWord');expect(body.messages[1].content).not.toContain('queryStartWord');
});

it('rejects a foreign trailer anchor and retries with the same finite ID choices',async()=>{
 let count=0;const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision']}:{done:true,done_reason:'stop',message:{content:JSON.stringify({id:++count===1?'foreign':'home'})}});
 const syntax={assertReady:vi.fn(),segment:vi.fn(),trailer:vi.fn(async()=>[{text:'Él mira su casa.',candidates:[{id:'home',text:'su casa.'},{id:'full',text:'Él mira su casa.'}]}])};
 const adapter=new OllamaSemanticModel(request,undefined,syntax);expect(await adapter.planTrailer('local','Él mira su casa.',signal())).toEqual([{text:'Él mira su casa.',visualQuery:'su casa.'}]);
 const chats=request.mock.calls.filter(call=>call[0]==='chat');expect(chats).toHaveLength(2);expect(chats[1][1]).toMatchObject({format:{properties:{id:{enum:['home','full']}}}});
 expect((chats[1][1] as any).messages[1].content).toContain('únicamente id con uno');
});

it('does not ask the model to regenerate a sole anchor or transmit a changed grammatical draft',async()=>{
 const request=vi.fn(),syntax={assertReady:vi.fn(),segment:vi.fn(),trailer:vi.fn(async()=>[{text:'Él mira su casa.',candidates:[{id:'home',text:'su casa.'}]}])},adapter=new OllamaSemanticModel(request,undefined,syntax);
 expect(await adapter.planTrailer('local','Él mira su casa.',signal())).toEqual([{text:'Él mira su casa.',visualQuery:'su casa.'}]);expect(request).not.toHaveBeenCalled();
 syntax.trailer.mockResolvedValueOnce([{text:'Él compra una casa.',candidates:[{id:'home',text:'una casa.'}]}]);await expect(adapter.planTrailer('local','Él mira su casa.',signal())).rejects.toThrow(/conservar todas/);expect(request).not.toHaveBeenCalled();
});


it('reports an invalid trailer selection as a trailer problem without blaming the completed image study',async()=>{
 const request=vi.fn(async(...args:Parameters<typeof ollamaJson>)=>args[0]==='show'?{capabilities:['vision']}:{done:true,done_reason:'stop',message:{content:'{"id":"foreign"}'}});
 const syntax={assertReady:vi.fn(),segment:vi.fn(),trailer:vi.fn(async()=>[{text:'Él mira su casa.',candidates:[{id:'home',text:'su casa.'},{id:'full',text:'Él mira su casa.'}]}])};
 await expect(new OllamaSemanticModel(request,undefined,syntax).planTrailer('local','Él mira su casa.',signal())).rejects.toThrow('No se pudo completar la selección de ideas del TRÁILER tras 3 intentos');
});


it('releases only the selected local model between saved groups without resending images or narration',async()=>{
 const {adapter,request}=fixture({done:true});await adapter.releaseBatch('local',signal());
 expect(request.mock.calls).toEqual([['chat',{model:'local',messages:[],keep_alive:0},expect.any(AbortSignal),30000]]);
 const controller=new AbortController();controller.abort();await expect(adapter.releaseBatch('local',controller.signal)).rejects.toThrow();expect(request).toHaveBeenCalledOnce();
});

it('reuses only independent observations for identical image bytes and times, never a prior phrase verdict',async()=>{
 const {adapter,request,evidence}=verificationFixture(true),w=windows()[0];
 await adapter.verify('local','La persona abre la puerta.',w,signal());evidence.assess.mockResolvedValueOnce({supported:false,tokens:100,entailment:.01,neutral:.04,contradiction:.95});
 expect((await adapter.verify('local','Un caballo corre.',w,signal())).matches).toBe(false);
 expect(request.mock.calls.filter(c=>c[0]==='chat')).toHaveLength(1);expect(evidence.assess).toHaveBeenCalledTimes(2);
 await adapter.verify('local','La persona abre la puerta.',{...w,images:w.images.map(x=>x+'changed')},signal());expect(request.mock.calls.filter(c=>c[0]==='chat')).toHaveLength(2);
 await adapter.releaseBatch('local',signal());await adapter.verify('local','La persona abre la puerta.',w,signal());expect(request.mock.calls.filter(c=>c[0]==='chat'&&(c[1] as any).messages.length)).toHaveLength(3);
});
it('recovers a rejected strip by observing every original frame independently, preserving facts and limits',async()=>{
 const input=windows()[0],progress:any[]=[];let frames=0;
 const request=vi.fn(async(...args:any[])=>{
  if(args[0]==='show')return {capabilities:['vision']};const body=args[1],single=body.messages[1].content.includes('Describe SOLO este fotograma');
  if(!single)return {done:true,done_reason:'length',message:{content:'{"windows":['}};
  const i=frames++;expect(body.options).toMatchObject({num_ctx:4096,num_predict:700});expect(body.messages[1].images).toEqual([input.images[i]]);expect(body.messages[1].content).not.toContain('Narración privada');
  return {done:true,done_reason:'stop',message:{content:JSON.stringify({windows:[{id:input.id,kind:'story',description:['Una puerta cerrada.','Una mano junto a la puerta.','La puerta abierta.'][i],visibleText:i===1?'SALIDA':'',uncertainties:['No se identifica a la persona.']}]})}};
 });
 const adapter=new OllamaSemanticModel(request),result=await adapter.describe('local',[input],signal(),async(a,total,frame)=>{progress.push({a,total,frame});});
 expect(frames).toBe(3);expect(result[0]).toMatchObject({id:'door',kind:'story',visibleText:'SALIDA'});for(const text of ['0.50 s: Una puerta cerrada.','2.00 s: Una mano','3.50 s: La puerta abierta.'])expect(result[0].description).toContain(text);
 expect(result[0].uncertainties).toContain('No se identifica a la persona.');expect(result[0].uncertainties.some(u=>u.includes('requieren comprobación adicional'))).toBe(true);expect(progress.filter(p=>p.frame).map(p=>p.frame.number)).toEqual([1,2,3]);
});
it('tries individual frames after a repeat-limit error and retries the affected frame',async()=>{
 const input=windows()[0],reads:string[]=[];
 let frameRetry=false;
 const request=vi.fn(async(endpoint,body)=>{
  if(endpoint==='show')return {capabilities:['vision']};
  const single=body.messages[1].content.includes('Describe SOLO');
  if(!single){
   reads.push('strip');
   throw new OllamaHttpError('repeat limit','OLLAMA_TOKEN_REPEAT');
  }
  const image=body.messages[1].images[0];
  reads.push(image);
  if(image===input.images[1]&&!frameRetry){
   frameRetry=true;
   throw new OllamaHttpError('repeat limit','OLLAMA_TOKEN_REPEAT');
  }
  return {done:true,message:{content:JSON.stringify({windows:[{id:input.id,kind:'story',description:'Se ve una puerta.',visibleText:'',uncertainties:[]}]})}};
 });
 const [observation]=await new OllamaSemanticModel(request).describe('local',[input],signal());
 expect(observation.kind).toBe('story');
 expect(reads).toEqual(['strip',input.images[0],input.images[1],input.images[1],input.images[2]]);
});

it('keeps a mixed credits/story fallback unclear and never converts a transport failure into a caption',async()=>{
 const row=windows()[0];let i=0;const req=vi.fn(async(...args:any[])=>{
  if(args[0]==='show')return {capabilities:['vision']};if(!args[1].messages[1].content.includes('Describe SOLO'))return {done:false};
  return {done:true,message:{content:JSON.stringify({windows:[{id:row.id,kind:i++===0?'credits':'story',description:'Se observa el fotograma.',visibleText:'',uncertainties:[]}]})}};
 });expect((await new OllamaSemanticModel(req).describe('local',[row],signal()))[0].kind).toBe('unclear');
 const failed=vi.fn(async(endpoint:string)=>{if(endpoint==='show')return {capabilities:['vision']};throw Error('connection unavailable');});await expect(new OllamaSemanticModel(failed).describe('local',[row],signal())).rejects.toThrow('connection unavailable');expect(failed).toHaveBeenCalledTimes(2);
});
it('honors individual-frame recovery immediately and refuses to publish a partially read window',async()=>{
 const row={...windows()[0],readIndividually:true};const seen:string[]=[];
 const req=vi.fn(async(...args:any[])=>{if(args[0]==='show')return {capabilities:['vision']};const body=args[1];expect(body.messages[1].content).toContain('Describe SOLO');seen.push(body.messages[1].images[0]);if(seen.at(-1)===row.images[1])return {done:true,done_reason:'length',message:{content:'unfinished'}};return {done:true,message:{content:JSON.stringify({windows:[{id:row.id,kind:'story',description:'Una puerta cerrada.',visibleText:'',uncertainties:[]}]})}};});
 await expect(new OllamaSemanticModel(req).describe('local',[row],signal())).rejects.toThrow('fotograma 2 de 3');expect(seen).toEqual(['door-a','door-b','door-b','door-b']);
});
it('bounds text selection retries without expanding memory context and constrains IDs to the supplied group',async()=>{
 const {adapter,request}=fixture({id:'foreign',reason:'Respuesta ajena.'});await expect(adapter.match('local','Una persona abre la puerta.',[{id:'allowed',description:'Una puerta.',dialogue:''}],signal())).rejects.toThrow();
 const calls=request.mock.calls.filter(c=>c[0]==='chat');expect(calls).toHaveLength(3);expect(calls.map(c=>(c[1] as any).options.num_ctx)).toEqual([8192,8192,8192]);expect(calls.map(c=>(c[1] as any).options.num_predict)).toEqual([400,700,1000]);expect(calls.every(c=>c[3]===180000)).toBe(true);expect(JSON.stringify((calls[0][1] as any).format)).toContain('allowed');
});
