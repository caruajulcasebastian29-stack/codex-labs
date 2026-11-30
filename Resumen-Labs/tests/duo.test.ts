import {afterEach,beforeEach,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {NarratorTurnSchema,spokenTurnText,type NarratorTurn} from '../shared/src/duo';
import {allowsSceneHumor,compactDuoRepetitions,duoNarrationIssues,duoWritingContext,protectSceneHumor,readHumorMemory,rememberPublishedHumor,repeatedHumor,sceneHumorPlan,validateDuoAnswer,type HumorMemoryEntry} from '../server/src/duo';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'duo-unit-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
const story={speaker:'gato' as const,kind:'story' as const,intent:'neutral' as const,action:'talk' as const,text:'Una voz advierte que el puente está cerrado.'};
const joke={speaker:'burro' as const,kind:'comment' as const,intent:'sarcastic' as const,action:'shrug' as const,text:'El puente cobra peaje incluso cuando está cerrado.'};
const entry=(punchline:string,revision=randomUUID()):HumorMemoryEntry=>({projectId:'p',revision,createdAt:'2026-01-01',mechanism:'practical_cost',premise:'El puente está cerrado.',punchline});
const answer=()=>({segments:[{eventId:'e1',turns:[{...story},{...joke}],humor:{mechanism:'practical_cost',premise:'El puente está cerrado.'}}]});

it('asigna IDs estables y agrega solo el texto pronunciado, conservando las indicaciones aparte',()=>{
 const segments=validateDuoAnswer(answer(),['e1'],'duo');
 expect(segments[0]).toMatchObject({eventId:'e1',text:story.text+' '+joke.text,turns:[{id:'e1:turn-1',action:'talk'},{id:'e1:turn-2',action:'shrug'}]});
 expect(spokenTurnText(segments[0].turns)).not.toContain('sarcastic');
 expect(NarratorTurnSchema.safeParse({...segments[0].turns[0],action:'mover_labios'}).success).toBe(false);
});

it('rechaza IDs ajenos, orden cambiado, omisiones y turnos sin relato',()=>{
 const value=answer();
 expect(()=>validateDuoAnswer(value,['e2'],'duo')).toThrow();
 expect(()=>validateDuoAnswer(value,['e1','e2'],'duo')).toThrow();
 expect(()=>validateDuoAnswer({segments:[value.segments[0],{...value.segments[0],eventId:'e2'}]},['e2','e1'],'duo')).toThrow();
 expect(()=>validateDuoAnswer({segments:[{...value.segments[0],turns:[joke]}]},['e1'],'duo')).toThrow('relato');
});

it('rechaza un compañero ausente y párrafos demasiado largos',()=>{
 expect(()=>validateDuoAnswer(answer(),['e1'],'gato')).toThrow('personaje');
 expect(()=>validateDuoAnswer({segments:[{eventId:'e1',turns:[{...story,text:'x'.repeat(3000)},{...joke,text:'y'.repeat(1001)}],humor:null}]},['e1'],'duo')).toThrow('límite');
});

it('deriva el remate guardado de la última intervención cómica sin cambiar las palabras pronunciadas',()=>{
 const final='¡Y mi presupuesto tampoco cruza ese puente!';
 const turns=[story,joke,{...joke,kind:'sketch',text:final},{...story,text:'La otra voz propone buscar un camino diferente.'}];
 const result=validateDuoAnswer({segments:[{...answer().segments[0],turns}]},['e1'],'duo')[0];
 expect(result.humor).toEqual({mechanism:'practical_cost',premise:'El puente está cerrado.',punchline:final});
 expect(result.turns.map(turn=>turn.text)).toEqual(turns.map(turn=>turn.text));expect(result.text).toBe(spokenTurnText(turns));
});

it.each([false,true])('omite metadatos de humor sin un remate guardable y conserva todos los turnos: comentario largo=%s',long=>{
 const turns=long?[story,joke,{...joke,text:'x'.repeat(701)}]:[story];
 const result=validateDuoAnswer({segments:[{...answer().segments[0],turns}]},['e1'],'duo')[0];
 expect(result.humor).toBeUndefined();expect(result.turns.map(turn=>turn.text)).toEqual(turns.map(turn=>turn.text));expect(result.text).toBe(spokenTurnText(turns));
});

it('detecta repeticiones exactas y léxicas sin confundir cualquier chiste con otro',()=>{
 const previous=[entry('El puente cobra peaje incluso cuando está cerrado.')];
 expect(repeatedHumor('¡EL PUENTE cobra peaje incluso cuando esta cerrado!',previous)).toBe(true);
 expect(repeatedHumor('El puente cobra peaje incluso cuando está clausurado.',previous)).toBe(true);
 expect(repeatedHumor('El puente necesitará un desvío y un poco de paciencia.',previous)).toBe(false);
 expect(repeatedHumor('   ',previous)).toBe(false);
});

it('detecta las acotaciones y la oración repetida del piloto sin eliminar ni reemplazar el borrador',()=>{
 const repeated='El portero sonríe, contento por la aceptación de Nora.';
 const turns=[{text:'Nora entra en la oficina. Gato con Botas se queda mirando, sorprendido.'},...Array.from({length:4},()=>({text:repeated})),{text:'Burro asiente, satisfecho.'}];
 const segment={eventId:'e1',text:spokenTurnText(turns),turns},before=structuredClone(segment);
 expect(duoNarrationIssues([segment],[{id:'e1',description:'Nora acepta la propuesta del portero.'}])).toEqual([
  expect.objectContaining({paragraph:1,code:'presenter_direction'}),expect.objectContaining({paragraph:1,code:'repeated_sentence'})
 ]);
 expect(segment).toEqual(before);
});

it('permite vocativos y referencias a Gato o Burro respaldadas por la escena, sin ocultar al otro presentador',()=>{
 const source={id:'e1',description:'Gato con Botas mira el mapa.',dialogues:[{id:'l1',text:'Gato con Botas observa el camino.'}]};
 const segment={eventId:'e1',text:'Gato con Botas mira el mapa. ¿Qué opinas, Burro? Gato, mira ese camino.',turns:undefined};
 expect(duoNarrationIssues([segment],[source])).toEqual([]);
 expect(duoNarrationIssues([{...segment,text:'Burro asiente. Gato con Botas mira el mapa.'}],[source])).toEqual([expect.objectContaining({code:'presenter_direction'})]);
 expect(duoNarrationIssues([{text:'¿Qué opinas, Burro? Burro, mira ese puente.'}])).toEqual([]);
});

it('compara oraciones completas de seis palabras sin confundir fragmentos breves ni párrafos distintos',()=>{
 expect(duoNarrationIssues([{text:'Sí, de acuerdo. Sí, de acuerdo.'}])).toEqual([]);
 expect(duoNarrationIssues([{text:'La puerta sigue cerrada hasta mañana por la tarde.'},{text:'La puerta sigue cerrada hasta mañana por la tarde.'}])).toEqual([]);
 expect(duoNarrationIssues([{text:'La puerta sigue cerrada hasta mañana. La puerta sigue cerrada hasta mañana.'}])).toEqual([expect.objectContaining({code:'repeated_sentence'})]);
});

it('compacta las cuatro copias de la oración del portero conservando comentarios únicos, fuentes e IDs',()=>{
 const repeated='El portero sonríe, contento por la aceptación de Nora.';
 const unique='Pues que guarde esa sonrisa, que falta trabajo.';
 const other='La cortesía por lo menos no necesita pilas.';
 const turns:NarratorTurn[]=[{...story,id:'t1',text:repeated},{...joke,id:'t2',text:repeated+' '+unique},{...story,id:'t3',text:repeated},{...joke,id:'t4',text:repeated+' '+other},{...joke,id:'t5'}];
 const segment={id:'e1',eventId:'e1',start:2,end:25,evidence:['l1','l2'],sourceRanges:[{start:2,end:5},{start:22,end:25}],text:spokenTurnText(turns),turns,humor:{mechanism:'practical_cost' as const,premise:'La propuesta.',punchline:turns[3].text}};
 const before=structuredClone(segment),result=compactDuoRepetitions(segment);
 expect(result.removed).toBe(3);expect(segment).toEqual(before);
 expect(result.segment.turns).toEqual([turns[0],{...turns[1],text:unique},{...turns[3],text:other},turns[4]]);
 expect(result.segment).toMatchObject({id:'e1',eventId:'e1',start:2,end:25,evidence:['l1','l2'],sourceRanges:segment.sourceRanges,text:[repeated,unique,other,joke.text].join(' ')});
 expect(result.segment.humor).toBeUndefined();expect(duoNarrationIssues([result.segment])).toEqual([]);
});

it('prefiere la copia de relato aunque el comentario aparezca primero y conserva la escritura exacta elegida',()=>{
 const text='El portero sonríe, contento por la aceptación de Nora.';
 const turns:NarratorTurn[]=[{...joke,id:'comment',text},{...story,id:'story',text:'El portero sonríe,  contento por la aceptación de Nora.'}];
 const result=compactDuoRepetitions({text:spokenTurnText(turns),turns,humor:{mechanism:'understatement' as const,premise:'La propuesta.',punchline:text}});
 expect(result.removed).toBe(1);expect(result.segment.turns).toEqual([turns[1]]);expect(result.segment.text).toBe(turns[1].text);expect(result.segment.humor).toBeUndefined();
});

it('quita repeticiones dentro de un turno y conserva un remate ajeno a la limpieza',()=>{
 const sentence='La puerta sigue cerrada hasta mañana por la tarde.',unique='La otra voz propone buscar un camino diferente.';
 const turns:NarratorTurn[]=[{...story,id:'story',text:sentence+' '+unique+' '+sentence},{...joke,id:'comment'}],humor={mechanism:'practical_cost' as const,premise:'El puente está cerrado.',punchline:joke.text};
 const result=compactDuoRepetitions({text:spokenTurnText(turns),turns,humor});
 expect(result.removed).toBe(1);expect(result.segment.turns).toEqual([{...turns[0],text:sentence+' '+unique},turns[1]]);expect(result.segment.humor).toEqual(humor);
});

it('conserva las repeticiones breves y nunca deduplica entre acontecimientos',()=>{
 const text='Sí, de acuerdo. Sí, de acuerdo.',short={text,turns:[{...story,id:'short',text}]};
 expect(compactDuoRepetitions(short)).toEqual({segment:short,removed:0});
 const sentence='La puerta sigue cerrada hasta mañana por la tarde.';
 const separate=[{text:sentence,turns:[{...story,id:'first',text:sentence}]},{text:sentence,turns:[{...story,id:'second',text:sentence}]}];
 expect(separate.map(segment=>compactDuoRepetitions(segment).removed)).toEqual([0,0]);
});

it.each([
 ['La oficina permanece cerrada hoy.',0],
 ['La oficina permanece cerrada hasta mañana.',1]
] as const)('solo compacta a partir de seis palabras: %s', (sentence,removed)=>{
 const turns:NarratorTurn[]=[{...story,id:'story',text:sentence+' '+sentence}],segment={text:spokenTurnText(turns),turns};
 const result=compactDuoRepetitions(segment);
 expect(result.removed).toBe(removed);expect(result.segment.text).toBe(removed?sentence:segment.text);
 expect(result.segment.turns![0].id).toBe('story');
});

it.each([
 ['La puerta sigue cerrada hasta mañana.','La puerta sigue abierta hasta mañana.'],
 ['La puerta sigue cerrada hasta mañana por seguridad.','La puerta sigue cerrada hasta mañana por las obras.'],
 ['¿La oficina seguirá cerrada hasta mañana por la tarde?','La oficina seguirá cerrada hasta mañana por la tarde.'],
 ['Llegó tarde para entregar el paquete de Nora.','Llego tarde para entregar el paquete de Nora.'],
 ['La puerta sigue cerrada hasta mañana.','LA PUERTA sigue cerrada hasta mañana.']
])('conserva íntegra una oración diferente aunque comparta palabras: %s / %s',(first,second)=>{
 const turns:NarratorTurn[]=[{...story,id:'first',text:first},{...story,id:'second',text:second}],segment={text:spokenTurnText(turns),turns};
 expect(compactDuoRepetitions(segment)).toEqual({segment,removed:0});expect(duoNarrationIssues([segment])).toEqual([]);
});

it.each([
 ['El Dr. Pérez trae un paquete a la oficina.','La Dra. Pérez trae un paquete a la oficina.'],
 ['El Sr. Pérez trae un paquete a la oficina.','La Sra. Pérez trae un paquete a la oficina.'],
 ['La Srta. Pérez trae un paquete a la oficina.','La Dra. Pérez trae un paquete a la oficina.'],
 ['El envío cuesta 3.50 euros y llegará mañana por la tarde.','El envío cuesta 5.50 euros y llegará mañana por la tarde.']
])('conserva títulos e importes distintos sin eliminar su sufijo compartido: %s / %s',(first,second)=>{
 const turns:NarratorTurn[]=[{...story,id:'first',text:first},{...story,id:'second',text:second}],segment={text:spokenTurnText(turns),turns},before=structuredClone(segment);
 expect(compactDuoRepetitions(segment)).toEqual({segment,removed:0});expect(segment).toEqual(before);expect(duoNarrationIssues([segment])).toEqual([]);
});

it.each([
 'El Dr. Pérez trae un paquete a la oficina.',
 'El envío cuesta 3.50 euros y llegará mañana por la tarde.',
 'Ud. debe guardar el paquete hasta mañana por seguridad.',
 'Uds. deben guardar el paquete hasta mañana por seguridad.',
 'Hay sobres, cajas, etc. para guardar todos los documentos de Nora.'
])('retira un turno idéntico completo sin dejar abreviaturas ni importes huérfanos: %s',text=>{
 const turns:NarratorTurn[]=[{...joke,id:'comment',text},{...story,id:'story',text}],segment={text:spokenTurnText(turns),turns};
 const result=compactDuoRepetitions(segment);
 expect(result.removed).toBe(1);expect(result.segment.turns).toEqual([turns[1]]);expect(result.segment.text).toBe(text);
 expect(duoNarrationIssues([result.segment])).toEqual([]);
});

it.each(['duo','gato','burro'] as const)('incluye ejemplos originales de palabras pronunciadas separados de la evidencia: %s',mode=>{
 const context=duoWritingContext(mode,'bold',[]);expect(context.examplesNotEvidence).toHaveLength(2);
 for(const example of context.examplesNotEvidence){
  expect(example.inventedFacts.length).toBeGreaterThan(0);expect(example.lesson).toContain('no pertenecen a la película actual');
  expect(duoNarrationIssues([{text:spokenTurnText(example.spokenTurns),turns:example.spokenTurns}])).toEqual([]);
  if(mode!=='duo')expect(example.spokenTurns.every(turn=>turn.speaker===mode)).toBe(true);
 }
 expect(context.examplesNotEvidence[0].spokenTurns.map(turn=>turn.text).join(' ')).toContain('hora');
});

it.each([joke.text,'El puente cobra peaje incluso cuando está clausurado.'])('retira el comentario repetido y conserva íntegro el relato: %s',text=>{
 const segment=validateDuoAnswer({...answer(),segments:[{...answer().segments[0],turns:[story,{...joke,text}],humor:null}]},['e1'],'duo')[0];
 const protectedResult=protectSceneHumor(segment,{id:'e1',description:'El puente está cerrado.'},[entry(joke.text)]);
 expect(protectedResult.segment.turns).toEqual([segment.turns[0]]);
 expect(protectedResult.segment.text).toBe(story.text);expect(protectedResult.segment.humor).toBeUndefined();
 expect(protectedResult.warning).toContain('repetido');
});

it.each(['Su padre murió y la familia llora.','Todos guardan silencio.'])('da espacio al duelo sin comentarios, sketches ni sarcasmo: %s',description=>{
 const event={id:'e1',description,dialogues:[{id:'l1',text:'Hoy es el funeral de mi padre.'}]};
 expect(allowsSceneHumor(event)).toBe(false);
 const plan=sceneHumorPlan(event,'bold',[],'seed');expect(plan.allowHumor).toBe(false);expect(plan.mechanismChoices).toEqual([]);
 const segment=validateDuoAnswer(answer(),['e1'],'duo')[0];
 segment.turns[0]={...segment.turns[0],intent:'sarcastic',action:'laugh'};
 const result=protectSceneHumor(segment,event,[]);
 expect(result.segment.turns).toEqual([{...segment.turns[0],intent:'tender',action:'talk'}]);
 expect(result.segment.text).toBe(story.text);expect(result.segment.humor).toBeUndefined();
});

it('limita contexto y memoria compartida, y serializa escrituras entre proyectos',async()=>{
 const filename=path.join(directory,'.duo-humor-memory.json');
 const entries=Array.from({length:125},(_,i)=>entry('remate-'+i));
 await Promise.all([rememberPublishedHumor(filename,entries.slice(0,65)),rememberPublishedHumor(filename,entries.slice(65).map(item=>({...item,projectId:'another-project'})))]);
 const memory=await readHumorMemory(filename);
 expect(memory).toHaveLength(120);expect(memory[0].punchline).toBe('remate-5');expect(memory.at(-1)?.punchline).toBe('remate-124');expect(memory.at(-1)?.projectId).toBe('another-project');
 await rememberPublishedHumor(filename,[entry('¡Remate 124!')]);expect(await readHumorMemory(filename)).toEqual(memory);
 expect(duoWritingContext('burro','playful',memory).previousHumorNotEvidence).toHaveLength(12);
 expect(Object.keys(duoWritingContext('burro','playful',[]).characters)).toEqual(['burro']);
 expect(JSON.parse(await readFile(filename,'utf8')).version).toBe(1);
});

it('tolera memoria inexistente o corrupta sin convertir contenido inválido en historial',async()=>{
 const filename=path.join(directory,'memory.json');expect(await readHumorMemory(filename)).toEqual([]);
 await writeFile(filename,'{incompleto');expect(await readHumorMemory(filename)).toEqual([]);
 await writeFile(filename,JSON.stringify({version:1,entries:[{...entry('x'),revision:'no-uuid'}]}));expect(await readHumorMemory(filename)).toEqual([]);
});
