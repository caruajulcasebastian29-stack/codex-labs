import {GENRE_DIRECTION,PRESENTER_PROFILES,DUO_SHOW_DIRECTION,PRESENTER_PROFILE_VERSION} from '../../shared/src/presenter-profiles';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import {NarratorTurnSchema,spokenTurnText,type HumorLevel,type NarratorMode,type NarratorTurn} from '../../shared/src/duo';
import {replaceFile} from './atomic-files';

export const HUMOR_MECHANISMS=['literal_turn','status_reversal','practical_cost','false_grandeur','self_own','friendly_disagreement','unexpected_comparison','understatement','earned_callback','confident_misreading'] as const;
// Keep historical mechanism names readable in saved scripts. New writing uses
// only devices that can stay on the confirmed decision or dialogue itself.
const SCENE_HUMOR_MECHANISMS=HUMOR_MECHANISMS.filter(mechanism=>mechanism!=='unexpected_comparison'&&mechanism!=='confident_misreading');
export const HumorBeatSchema=z.object({mechanism:z.enum(HUMOR_MECHANISMS),premise:z.string().trim().min(1).max(400),punchline:z.string().trim().min(1).max(700)}).strict();
export type HumorBeat=z.infer<typeof HumorBeatSchema>;
const GeneratedTurn=NarratorTurnSchema.omit({id:true,visualBeats:true});
// The model writes each line once. Requiring a second verbatim copy in metadata
// made valid real-model drafts fail when that copy was merely paraphrased.
const GeneratedHumor=HumorBeatSchema.omit({punchline:true});
export const DuoAnswerSchema=z.object({segments:z.array(z.object({eventId:z.string().min(1).max(100),turns:z.array(GeneratedTurn).min(1).max(6),humor:GeneratedHumor.nullable()}).strict()).min(1).max(8)}).strict();
export type DuoSource={id:string;description:string;dialogues?:{id:string;text:string}[]};
export type HumorMemoryEntry={projectId:string;revision:string;createdAt:string;mechanism:HumorBeat['mechanism'];premise:string;punchline:string};
const MemorySchema=z.object({version:z.literal(1),entries:z.array(z.object({projectId:z.string().max(100),revision:z.string().uuid(),createdAt:z.string().max(100),...HumorBeatSchema.shape}).strict()).max(160)}).strict();
const MEMORY_LIMIT=120;
const normalize=(s:string)=>s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/gu,' ').trim();

/** Conservative lexical check, not a claim to recognize every repeated idea. */
export function repeatedHumor(text:string,previous:Pick<HumorMemoryEntry,'punchline'>[]):boolean {
 const current=normalize(text),words=current.split(' ').filter(Boolean);
 if(!current)return false;
 return previous.some(entry=>{
  const old=normalize(entry.punchline);if(current===old)return true;
  const oldWords=old.split(' ').filter(Boolean);if(Math.min(words.length,oldWords.length)<6)return false;
  const a=new Set(words),b=new Set(oldWords),intersection=[...a].filter(w=>b.has(w)).length;
  const overlap=intersection/Math.max(a.size,b.size);
  const grams=(w:string[])=>new Set(w.slice(0,-2).map((_,i)=>w.slice(i,i+3).join(' ')));
  const ag=grams(words),bg=grams(oldWords),shared=[...ag].filter(g=>bg.has(g)).length;
  return overlap>=.82&&shared/Math.max(1,Math.min(ag.size,bg.size))>=.5;
 });
}

export async function readHumorMemory(filename:string):Promise<HumorMemoryEntry[]> {
 try{return MemorySchema.parse(JSON.parse(await readFile(filename,'utf8'))).entries.slice(-MEMORY_LIMIT);}
 catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'||error instanceof SyntaxError||error instanceof z.ZodError)return [];throw error;}
}
let memoryWrites=Promise.resolve();
/** Invoked only after a complete script has been published. Bounded across projects. */
export function rememberPublishedHumor(filename:string,entries:HumorMemoryEntry[]):Promise<void> {
 const write=memoryWrites.catch(()=>{}).then(async()=>{
  if(!entries.length)return;
  const previous=await readHumorMemory(filename),unique=[...previous];
  for(const entry of entries)if(!repeatedHumor(entry.punchline,unique))unique.push(entry);
  await mkdir(path.dirname(filename),{recursive:true});
  const temporary=filename+'.'+randomUUID()+'.tmp';
  try{await writeFile(temporary,JSON.stringify({version:1,entries:unique.slice(-MEMORY_LIMIT)},null,2));await replaceFile(temporary,filename);}
  finally{await rm(temporary,{force:true});}
 });
 memoryWrites=write;return write;
}

const vulnerable=/\b(?:muere|mueren|murio|muerte|fallec\w*|asesin\w*|suicid\w*|violacion|abus[oa]\w*|trauma\w*|duelo|funeral|panico|desesper\w*|perdio a|perdida de|pierde a|sin hogar|refugio|maltrat\w*|llor\w*)\b/u;
export const allowsSceneHumor=(event:DuoSource)=>!vulnerable.test(normalize(event.description+' '+(event.dialogues||[]).map(l=>l.text).join(' ')));

/** Mechanisms combine with fresh scene details; there is no stock joke library. */
export function sceneHumorPlan(event:DuoSource,level:HumorLevel,memory:HumorMemoryEntry[],seed:string){
 const allowed=allowsSceneHumor(event),recent=new Set(memory.slice(-5).map(entry=>entry.mechanism));
 const offset=createHash('sha256').update(seed+event.id+event.description).digest().readUInt32BE(0)%SCENE_HUMOR_MECHANISMS.length;
 const rotated=[...SCENE_HUMOR_MECHANISMS.slice(offset),...SCENE_HUMOR_MECHANISMS.slice(0,offset)];
 const choices=rotated.filter(mechanism=>!recent.has(mechanism)).slice(0,3);
 return {allowHumor:allowed,sceneAnchor:event.description,mechanismChoices:allowed?choices:[],level,
  structure:allowed?['diálogo o decisión concreta ya demostrada','Rex narra el hecho y señala su contradicción real','Max escucha y replica sobre esa misma decisión','remate breve, silencio y vuelta al siguiente hecho']:['relato claro','acompañamiento sencillo, sin remate'],
  guidance:allowed?'La premisa y el remate nacen exclusivamente del diálogo, decisión o consecuencia confirmada de esta escena. Rex protesta con lógica; Max responde con ironía seca sin cambiar de tema. Descarta comparaciones absurdas, asociaciones genéricas y frases de catálogo. La broma debe perder sentido si cambias la escena. No inventes motivos ni reveles posibilidades futuras.':'Dolor, pérdida o miedo serio: todos los turnos serán story, sin sarcasmo, sketches ni risas.'};
}

export const CHARACTER_WRITING_GUIDANCE={
 gato:{name:'Max',engine:'Es el crítico elegante y teatral. Escucha a Rex y detecta la contradicción en la decisión real; puede admitir que Rex tiene razón o quedarse sin respuesta.',cadence:'Voz grave y pausada, con toque españolado o neutro profundo. Frases medidas y una pausa antes del remate; dicción clara, sin solemnidad de tráiler.',comedy:'Sarcasmo seco, ironía pícara y falsa aprobación sobre el mismo hecho que acaba de narrarse. No añade motivos ni busca comparaciones absurdas. No necesita groserías explícitas ni explica su chiste.'},
 burro:{name:'Rex',engine:'Es el narrador principal: hiperactivo, lógico y directo. Cuenta la historia completa y se indigna con razón ante mentiras, excusas y decisiones absurdas que la película sí confirma.',cadence:'Español latino neutro-mexicano, callejero y sencillo, sin tecnicismos. Energía con palabras completas y pausas claras; no atropella, no acelera automáticamente ni grita cada línea.',comedy:'Pregunta lo que el público piensa sobre la escena y protesta por una contradicción concreta. Escucha la respuesta de Max, replica si aporta algo y recupera el hilo. No es tonto ni rellena con asociaciones genéricas.'}
};

const SPOKEN_EXAMPLES=[
 {inventedFacts:['Raúl afirma que siempre es puntual.','Raúl admite que su reloj se quedó sin pila.','Raúl le pide la hora a su acompañante.'],
  story:'Raúl presume que siempre llega a tiempo, pero admite que su reloj se quedó sin pila. Acaba pidiéndole la hora a quien lo acompaña.',
  comments:{burro:'¡Pues que pregunte la hora antes de presumir!',gato:'Muy puntual, desde luego. Primero veremos si se entera de qué hora es.'},
  duoReplies:[{speaker:'gato',kind:'comment',text:'Muy puntual, desde luego. Primero veremos si se entera de qué hora es.'},{speaker:'burro',kind:'comment',text:'¡Pues que pregunte la hora antes de presumir!'}]},
 {inventedFacts:['El novio de Nora le mintió.','El novio olvidó el cumpleaños de Nora.','Él le da tres excusas para justificarse.','Nora dice que lo perdona.'],
  story:'El novio le mintió a Nora, olvidó su cumpleaños y ahora se justifica con tres excusas. Ella dice que lo perdona.',
  comments:{burro:'¿Cómo lo perdona después de todo eso?',gato:'Ella claramente vio la pureza de su alma... justo debajo de las tres excusas que le acaba de inventar.'},
  duoReplies:[{speaker:'burro',kind:'comment',text:'¿Cómo lo perdona después de todo eso?'},{speaker:'gato',kind:'comment',text:'Ella claramente vio la pureza de su alma... justo debajo de las tres excusas que le acaba de inventar.'},{speaker:'burro',kind:'comment',text:'Qué bonito es cuando te ven la cara y todavía das las gracias.'},{speaker:'gato',kind:'comment',text:'Perder la dignidad con estilo. Dale play, a ver qué decide ahora.'}]}
];

// Contrast stated motives with absent ones. Fictional teaching scenes never
// license new facts or a generic metaphor in the actual movie being narrated.
const PREMISE_EXAMPLES=[
 {inventedFacts:['Lina dice: «El ascensor está averiado».'],
  supportedPremise:'Lina informa de una avería en el ascensor.',
  unsupportedPremise:'Lina quiere subir deprisa.',
  reactionQuestion:'Lina dice que está averiado. ¿Hay alguna otra salida que sí hayan mostrado?',
  lesson:'Solo está confirmada la avería. No demuestra prisa ni un deseo de Lina; tampoco justifica una metáfora genérica sobre el ascensor. Si otra salida no está confirmada, no la inventes.'},
 {inventedFacts:['Lina dice: «Quiero llegar arriba antes de las cinco».','Lina dice: «El ascensor está averiado».'],
  supportedPremise:'Lina dice que quiere llegar arriba antes de las cinco e informa de una avería.',
  unsupportedPremise:'Lina teme perder su empleo.',
  lesson:'Aquí el deseo sí está declarado: conserva su atribución. El motivo laboral y el miedo siguen sin evidencia.'}
];

/** Original teaching scenes, kept separate from the evidence being narrated. */
function spokenExamples(mode:Exclude<NarratorMode,'single'>){
 return SPOKEN_EXAMPLES.map(example=>({inventedFacts:example.inventedFacts,
  spokenTurns:mode==='duo'?[
   {speaker:'burro',kind:'story',intent:'neutral',action:'talk',stageDirection:'Mira la pantalla y cuenta el hecho con energía y dicción clara, sin correr.',text:example.story},
   ...example.duoReplies.map(turn=>({...turn,intent:turn.speaker==='gato'?'sarcastic':'excited',action:turn.speaker==='gato'?'talk':'gesture',stageDirection:turn.speaker==='gato'?'Deja un silencio, mira a Rex y responde con calma antes de volver a la pantalla.':'Escucha la réplica y responde sobre ese mismo hecho, articulando cada palabra.'}))
  ]:[{speaker:mode,kind:'story',text:example.story},{speaker:mode,kind:'comment',text:example.comments[mode]}],
  lesson:'Son palabras que se dicen en voz alta. Rex lleva la historia con energía clara y Max escucha, deja un silencio y responde sobre esa misma decisión. Los nombres, hechos y bromas de este ejemplo son inventados: no pertenecen a la película actual y no deben copiarse. La escena de pareja solo ilustra el estilo; nunca la añadas si no existe en las fuentes.'}));
}

export function duoWritingContext(mode:Exclude<NarratorMode,'single'>,level:HumorLevel,memory:HumorMemoryEntry[],compact=false){
 return {mode,humorLevel:level,profileVersion:PRESENTER_PROFILE_VERSION,actingProfiles:PRESENTER_PROFILES,showDirection:DUO_SHOW_DIRECTION,genreDirection:GENRE_DIRECTION,characters:mode==='duo'?CHARACTER_WRITING_GUIDANCE:{[mode]:CHARACTER_WRITING_GUIDANCE[mode]},
  relationship:'Son Max y Rex, presentadores originales sentados ante una pantalla, con confianza para pausar la película con su control remoto y reaccionar juntos. Rex es el narrador principal, burro hiperactivo y lógico; Max es el gato crítico, grave, pausado y elegante. Las reacciones siempre parten de lo que la película confirmó. No les atribuyas nombres, biografías ni frases de otra franquicia. Pueden discrepar con razón y cuidarse cuando la situación lo exige.',
  language:level==='bold'?'Español sencillo y vivo: Rex latino neutro-mexicano, directo y callejero; Max grave y medido, con toque españolado o neutro profundo. Ironía pícara y sarcasmo seco ligados a la decisión real, sin groserías explícitas ni tecnicismos. La energía no atropella las palabras. No sustituyas el remate por un insulto, una comparación absurda o una muletilla.':'Español cercano y claro: Rex latino neutro-mexicano con energía sin atropellar; Max grave y pausado con toque españolado o neutro profundo. Pullas suaves sobre decisiones reales, sin groserías ni asociaciones genéricas.',
  rules:[
   'Empieza por un detalle propio de esta película. No existe saludo, sketch de entrada, muletilla ni presentación obligatorios. No repitas plantillas entre películas.',
   'Cada turno debe contar un hecho o cambiar cómo se entiende el anterior. Los dos escuchan: una réplica retoma un detalle real de su compañero. No basta alternar nombres.',
   'Rex lleva la narración principal y conserva los hechos de principio a fin. Max entra como crítico cuando la escena da pie a una respuesta. No repartas líneas ni victorias mecánicamente: Rex no es tonto y Max no es invencible; ambos pueden ser sensatos, equivocarse y apoyar.',
   'Los modos individuales conservan el personaje sin fingir respuestas de un compañero ausente.',
   'Los sketches son opcionales y muy breves: como máximo 55 palabras de sketch por acontecimiento. La aplicación rechazará intervenciones que superen 30 segundos de audio real. Después retoma la historia, sin una despedida fija.',
   'Primero se entiende la película. Humor adaptado a la escena, no al reloj; duelo, trauma y miedo serio reciben atención sin chiste.',
   'Un amago de spoiler se corta ANTES de nombrar, insinuar o confirmar el hecho futuro. Nunca escribas el dato y luego digas que no lo revele.',
   'Los presentadores están fuera de la película. text es exactamente lo que cada uno pronuncia: cuenta la película o habla con su compañero. No escribas «Max mira sorprendido», «Rex asiente» ni descripciones de cómo actúan los presentadores. Esas reacciones se indican solo en stageDirection, action e intent.',
   'story narra solo evidencia del acontecimiento. comment y sketch son palabras de los presentadores dirigidas al público o al compañero; nunca narran acciones nuevas de los presentadores dentro de la película ni acciones inventadas de sus personajes.',
   'Un comentario tampoco puede inventar un olvido, una intención, un error, un gesto o un sentimiento de los personajes de la película. Decir parece, seguro o quizá no convierte esa suposición en evidencia. Reacciona al diálogo, decisión o contraste confirmado: Rex se indigna con lógica y Max ironiza sobre ese mismo dato, sin cambiar a una comparación absurda ni afirmar un hecho nuevo.',
   'humor.premise también debe estar respaldada: resume el dato confirmado que sostiene la broma, conservando quién lo afirma. No atribuyas deseos, prisa, motivos ni sentimientos ausentes para justificar el remate. La reacción del presentador nunca se convierte en un hecho de la película. Revisa premisa y palabras pronunciadas con las mismas fuentes.',
   'Prohibidos los chistes genéricos, las metáforas absurdas y las comparaciones de catálogo como «menos reflejos que un espejo» o «desayunó cemento». Son contraejemplos que no se pronuncian. Si el comentario sirve sin cambiarlo para otra película, elimínalo. Critica la decisión o excusa concreta que acaba de demostrarse.',
   'No repitas una oración completa entre turnos. Una réplica aporta una reacción verbal concreta, una lectura distinta o el siguiente hecho respaldado; no vuelve a describir la misma escena.',
   'stageDirection, action e intent son instrucciones de producción, nunca palabras pronunciadas; text contiene exclusivamente voz. Anota por separado un silencio antes del remate de Max, una mirada a Rex o una pausa con el control remoto cuando ayude. No pongas acotaciones, risas escritas, etiquetas ni nombres de hablante dentro de text.',
   'Devuelve de 1 a 6 turnos breves por acontecimiento y al menos uno story que conserve toda su información indispensable. Un solo turno puede bastar; no fuerces chistes. En modo dúo deja espacio a ambos personajes a lo largo del relato, sin exigir una réplica de los dos en cada escena. humor es null si no hay remate; si lo hay registra solo mechanism y premise. Escribe el remate únicamente dentro de su turno, nunca lo copies ni lo resumas en otra propiedad.',
   'Todos los turnos heredan las fuentes y límites del acontecimiento: no inventes IDs, hechos, citas, motivaciones o conocimiento futuro. Usa solo los valores de emoción y acción que admite el esquema.'
  ],
  examplesNotEvidence:compact?[]:spokenExamples(mode),
  premiseExamplesNotEvidence:compact?[]:PREMISE_EXAMPLES,
  previousHumorNotEvidence:memory.slice(-12).map(({mechanism,premise,punchline})=>({mechanism,premise,punchline})),
  avoidRecent:'No repitas estos remates, premisas, aperturas ni su mecanismo reciente. Un callback solo vale si un detalle nuevo cambia su sentido.'};
}

export type DuoNarrationIssue={paragraph:number;code:'presenter_direction'|'repeated_sentence';message:string};

const sentenceParts=(text:string)=>{
 // A period in a title or decimal is not a safe deletion boundary. For such
 // turns compare the whole utterance, avoiding orphaned titles or amounts.
 const ambiguous=/\b(?:sr|sra|srta|dr|dra|ud|uds|etc)\.|\d\.\d/iu.test(text);
 return (ambiguous?[text]:text.match(/[^.!?…]*(?:[.!?…]+["'»”’)]*|$)/gu)||[]).filter(Boolean).map(raw=>{
 // Accents and question marks can change a claim. Only whitespace and Unicode
 // composition are canonicalized for automatic deletion, never the wording.
 const key=raw.normalize('NFC').trim().replace(/\s+/gu,' ');
 return {raw,key:normalize(raw).split(' ').filter(Boolean).length>=6?key:null};
 });
};

/** Exact repetition only, within this event; no new wording or source changes. */
export function compactDuoRepetitions<T extends {text:string;turns?:NarratorTurn[];humor?:HumorBeat}>(segment:T):{segment:T;removed:number}{
 if(!segment.turns?.length)return {segment,removed:0};
 const parts=segment.turns.map(turn=>sentenceParts(turn.text));
 const keepers=new Map<string,{turn:number;part:number;story:boolean}>();
 for(const [turnIndex,turn] of segment.turns.entries())for(const [partIndex,part] of parts[turnIndex].entries()){
  if(!part.key)continue;const previous=keepers.get(part.key);
  if(!previous||!previous.story&&turn.kind==='story')keepers.set(part.key,{turn:turnIndex,part:partIndex,story:turn.kind==='story'});
 }
 let removed=0;
 const turns=segment.turns.flatMap((turn,turnIndex)=>{
  let changed=false;
  const text=parts[turnIndex].filter((part,partIndex)=>{
   if(!part.key)return true;const keeper=keepers.get(part.key)!;
   if(keeper.turn===turnIndex&&keeper.part===partIndex)return true;
   removed++;changed=true;return false;
  }).map(part=>part.raw).join('');
  if(!changed)return [turn];
  return text.trim()?[{...turn,text:text.trim()}]:[];
 });
 if(!removed)return {segment,removed:0};
 const cleaned={...segment,turns,text:spokenTurnText(turns)};
 if(cleaned.humor&&!turns.some(turn=>turn.kind!=='story'&&turn.text===cleaned.humor!.punchline))delete cleaned.humor;
 return {segment:cleaned,removed};
}

/** Reproducible delivery defects only; this does not certify humor or grounding. */
export function duoNarrationIssues(segments:{text:string;eventId?:string;turns?:Pick<NarratorTurn,'text'>[]}[],events:DuoSource[]=[]):DuoNarrationIssue[]{
 const issues:DuoNarrationIssue[]=[];
 const actors=[{name:/\b(?:max|gato(?:\s+con\s+botas)?)\b/u,direction:/\b(?:max|gato(?:\s+con\s+botas)?)\s+(?:asiente|mira|observa|frunce|sonrie|rie|suspira|gesticula|senala|entra|sale|se\s+(?:queda|rie|acerca|aparta|sienta|levanta|rasca|encoge|tapa|gira|pone))\b/u},
  {name:/\b(?:rex|burro)\b/u,direction:/\b(?:rex|burro)\s+(?:asiente|mira|observa|frunce|sonrie|rie|suspira|gesticula|senala|entra|sale|se\s+(?:queda|rie|acerca|aparta|sienta|levanta|rasca|encoge|tapa|gira|pone))\b/u}];
 for(const [index,segment] of segments.entries()){
  const event=(segment.eventId?events.find(source=>source.id===segment.eventId):undefined)||events[index];
  const evidence=normalize((event?.description||'')+' '+(event?.dialogues||[]).map(line=>line.text).join(' '));
  const texts=segment.turns?.length?segment.turns.map(turn=>turn.text):[segment.text];
  const folded=texts.map(text=>text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/\s+/gu,' '));
  if(actors.some(actor=>!actor.name.test(evidence)&&folded.some(text=>actor.direction.test(text))))issues.push({paragraph:index+1,code:'presenter_direction',message:'El texto describe gestos o acciones de un presentador ajeno a la evidencia. Escribe sus palabras pronunciadas; las reacciones van solo en stageDirection, action e intent.'});
  const seen=new Set<string>();let repeated=false;
  for(const text of texts)for(const sentence of sentenceParts(text)){
   if(!sentence.key)continue;
   if(seen.has(sentence.key))repeated=true;seen.add(sentence.key);
  }
  if(repeated)issues.push({paragraph:index+1,code:'repeated_sentence',message:'Una oración de al menos seis palabras se repite en este párrafo. Reescribe las réplicas para aportar información o una reacción verbal nueva, conservando todas las fuentes.'});
 }
 return issues;
}

export function validateDuoAnswer(value:unknown,eventIds:string[],mode:Exclude<NarratorMode,'single'>){
 const result=DuoAnswerSchema.parse(value);
 if(result.segments.length!==eventIds.length||result.segments.some((s,i)=>s.eventId!==eventIds[i]))throw Error('El modelo omitió, repitió o cambió el orden de los acontecimientos.');
 return result.segments.map(segment=>{
  if(!segment.turns.some(turn=>turn.kind==='story'))throw Error('Cada acontecimiento necesita al menos un turno de relato.');
  if(mode!=='duo'&&segment.turns.some(turn=>turn.speaker!==mode))throw Error('El modelo cambió el personaje seleccionado.');
  if(spokenTurnText(segment.turns).length>4000)throw Error('Los turnos exceden el límite del párrafo.');
  const comic=[...segment.turns].reverse().find(turn=>turn.kind!=='story'),punchline=comic?HumorBeatSchema.shape.punchline.safeParse(comic.text):null;
  const humor=segment.humor&&punchline?.success?{...segment.humor,punchline:punchline.data}:undefined;
  return {eventId:segment.eventId,text:spokenTurnText(segment.turns),turns:segment.turns.map((turn,i):NarratorTurn=>({...turn,id:`${segment.eventId}:turn-${i+1}`})),...(humor?{humor}:{})};
 });
}

export function protectSceneHumor<T extends {text:string;turns?:NarratorTurn[];humor?:HumorBeat}>(segment:T,event:DuoSource,memory:HumorMemoryEntry[]):{segment:T;warning?:string}{
 if(!segment.turns)return {segment};
 const sensitive=!allowsSceneHumor(event),duplicate=segment.turns.some(turn=>turn.kind!=='story'&&repeatedHumor(turn.text,memory))||!!segment.humor&&repeatedHumor(segment.humor.punchline,memory);
 if(!sensitive&&!duplicate)return {segment};
 const turns=segment.turns.filter(turn=>turn.kind==='story').map(turn=>sensitive?{...turn,intent:'tender' as const,action:'talk' as const}:turn);
 const {humor:_,...withoutHumor}=segment;
 return {segment:{...withoutHumor,turns,text:spokenTurnText(turns)} as T,warning:sensitive?'Se conservaron solo los turnos de relato para dar espacio a una escena sensible.':'Se retiró un remate repetido; se conservó el relato completo para revisión.'};
}
