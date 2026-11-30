import {expect,it} from 'vitest';
import {generateScriptAnswer,type ScriptModel,type SourceEvent} from '../server/src/script';
import {generateHighlightAnswer,type HighlightModel,type Unit} from '../server/src/highlights';
import {generateVisualAnswer,type VisionModel} from '../server/src/vision';
import {preferredStoryModels} from '../server/src/story';
const signal=()=>new AbortController().signal;
it('reintenta el guion completo sin aceptar IDs antiguos ni cambiar las fuentes o el orden',async()=>{
 const events:SourceEvent[]=[{id:'current-event',description:'Se pide ayuda.',uncertain:false,start:5,end:8,evidence:['current-line'],sourceRanges:[{start:5,end:8}]}];
 let calls=0;let schema:any;
 const model:ScriptModel={models:async()=>['local'],generate:async()=>{throw Error('Use structured');},structured:async(_m,_p,_s,format)=>{schema=format;return {segments:[{eventId:++calls===1?'prior-event':'current-event',text:'Una persona pide ayuda.'}]};}};
 const result=await generateScriptAnswer(model,'local',{events},events,signal());
 expect(calls).toBe(2);expect(schema.properties.segments.items.properties.eventId.enum).toEqual(['current-event']);
 expect(result[0]).toMatchObject({eventId:'current-event',evidence:['current-line'],sourceRanges:[{start:5,end:8}]});
});
it('agota los reintentos del guion sin fabricar párrafos para ocultar una respuesta inválida',async()=>{
 let calls=0;const events:SourceEvent[]=[{id:'event',description:'Una declaración.',uncertain:false,start:0,end:2,evidence:['line']}];
 const model:ScriptModel={models:async()=>['local'],generate:async()=>{calls++;return {segments:[]};}};
 await expect(generateScriptAnswer(model,'local',{events},events,signal())).rejects.toThrow('3 intentos');expect(calls).toBe(3);
});
it('limita todos los extremos del destacado a sus fuentes actuales y corrige una referencia ajena',async()=>{
 const units:Unit[]=[{id:'d:current-a',start:10,end:15,text:'Planteamiento.',kind:'dialogue'},{id:'d:current-b',start:16,end:22,text:'Remate.',kind:'dialogue'}];
 let calls=0;let schema:any;
 const model:HighlightModel={models:async()=>['local'],generate:async()=>{throw Error('Use structured');},structured:async(_m,_p,_s,format)=>{schema=format;return {moments:[{first:++calls===1?'d:prior':units[0].id,last:units[1].id,hook:units[0].id,payoff:units[1].id,title:'Una reacción',category:'humor',reason:'Juicio editorial de prueba, no calidad verificada.',opening:4,clarity:4,ending:4,intensity:4}]};}};
 const result=await generateHighlightAnswer(model,'local',{evidence:units},units,100,{model:'local',count:4,minSeconds:5,maxSeconds:30},signal());
 expect(calls).toBe(2);for(const field of ['first','last','hook','payoff'])expect(schema.properties.moments.items.properties[field].enum).toEqual(units.map(u=>u.id));
 expect(result.moments[0].evidence).toEqual({first:units[0].id,last:units[1].id,hook:units[0].id,payoff:units[1].id});
});
it('no rellena una selección con referencias inválidas al agotarse tres intentos',async()=>{
 let calls=0;const units:Unit[]=[{id:'d:a',start:1,end:12,text:'Una frase.',kind:'dialogue'}];
 const model:HighlightModel={models:async()=>['local'],generate:async()=>{calls++;return {moments:[{first:'invented',last:'invented',hook:'invented',payoff:'invented',title:'Inventado',category:'accion',reason:'No debe aceptarse.',opening:5,clarity:5,ending:5,intensity:5}]};}};
 await expect(generateHighlightAnswer(model,'local',{evidence:units},units,100,{model:'local',count:4,minSeconds:5,maxSeconds:30},signal())).rejects.toThrow('3 intentos');expect(calls).toBe(3);
});
it('repite sólo la inferencia visual inválida y conserva las mismas imágenes originales',async()=>{
 const images=['controlled-image-a','controlled-image-b','controlled-image-c'];let calls=0;
 const model:VisionModel={models:async()=>['local'],describe:async(_m,received)=>{expect(received).toBe(images);return ++calls===1?{description:''}:{description:'Descripción controlada de prueba.',uncertainties:[]};}};
 expect(await generateVisualAnswer(model,'local',images,signal())).toEqual({description:'Descripción controlada de prueba.',uncertainties:[]});expect(calls).toBe(2);
});
it('prefiere el modelo preparado para texto sin eliminar los modelos visuales ni atribuirles calidad',()=>{
 expect(preferredStoryModels(['qwen2.5vl:3b','local-text','qwen2.5:3b'])).toEqual(['qwen2.5:3b','local-text','qwen2.5vl:3b']);
 expect(preferredStoryModels(['qwen2.5vl:3b'])).toEqual(['qwen2.5vl:3b']);
});
