import {z} from 'zod';

export const NarrationStyleSchema=z.enum(['storyteller','comedy','romance','suspense','drama','action']);
export type NarrationStyle=z.infer<typeof NarrationStyleSchema>;

export const NARRATION_STYLES:{id:NarrationStyle;label:string;description:string;writingGuidance:string[]}[]=[
 {id:'storyteller',label:'Historia cercana',description:'Cuenta la película con claridad, curiosidad y comentarios naturales.',writingGuidance:[
  'Habla como alguien que cuenta una película a un amigo: español cercano y coloquial, sin tono de informe.',
  'Nombra quién quiere qué, qué se lo impide y qué cambia después. Cuenta las acciones que la evidencia confirma.',
  'Alterna frases breves con explicaciones concretas. Un comentario del narrador puede conectar con el público sin añadir hechos.'
 ]},
 {id:'comedy',label:'Comedia con comentarios',description:'Contrastes, pequeños comentarios y espacio para el remate de la escena.',writingGuidance:[
  'Cuenta el objetivo y deja ver cómo el resultado contradice el plan: de ahí sale el humor, sin inventar desastres.',
  'Añade comentarios cortos y coloquiales sobre lo que sí ocurre. No encadenes muletillas, insultos ni chistes en todas las frases.',
  'Conserva planteamiento, sorpresa, remate y reacción cuando estén respaldados. No expliques el chiste después de contarlo.'
 ]},
 {id:'romance',label:'Romance y cercanía',description:'Encuentros, distancia y decisiones; emoción apoyada en lo que muestra la historia.',writingGuidance:[
  'Da espacio a los acercamientos, los desencuentros y las decisiones que cambian la relación, con un lenguaje cálido y cotidiano.',
  'No inventes sentimientos, atracción ni reciprocidad. Distingue lo que alguien dice sentir de lo que está confirmado.',
  'Evita el melodrama automático y deja respirar una revelación o un gesto descrito por una fuente revisada.'
 ]},
 {id:'suspense',label:'Suspenso y misterio',description:'Pistas y preguntas abiertas respetando el momento de cada revelación.',writingGuidance:[
  'Construye curiosidad con una pregunta concreta que la historia todavía no ha resuelto. No inventes amenazas ni secretos.',
  'Revela las pistas cuando las conoce la historia y conserva la diferencia entre sospecha, acusación y hecho.',
  'Usa pausas naturales y frases breves en los giros. Evita anunciar que todo cambiará o adelantar al culpable.'
 ]},
 {id:'drama',label:'Drama y emoción',description:'Decisiones, pérdidas y consecuencias con una voz escrita humana y contenida.',writingGuidance:[
  'Explica qué está en juego y cómo las decisiones tienen consecuencias, usando únicamente relaciones causales respaldadas.',
  'Usa palabras sencillas y detalles concretos. Evita moralejas, discursos solemnes y atribuir pensamientos no confirmados.',
  'Reserva espacio para la consecuencia final y para que el público entienda por qué importa.'
 ]},
 {id:'action',label:'Acción y energía',description:'Objetivo claro, obstáculos y cambios de rumbo con frases ágiles.',writingGuidance:[
  'Mantén claro quién persigue a quién, cuál es el objetivo y qué obstáculo lo cambia, sin rellenar acciones que no se han visto.',
  'Alterna frases ágiles en las decisiones con contexto suficiente para entender los riesgos y sus consecuencias.',
  'No exageres cada momento ni conviertas una amenaza verbal en una acción confirmada.'
 ]}
];

export const narrationStyle=(id:NarrationStyle='storyteller')=>NARRATION_STYLES.find(style=>style.id===id)!;

export const NARRATION_PREVIEW_TEXT:Record<NarrationStyle,string>={
 storyteller:'Solo tenía que entregar una carta. Pero al llegar, descubrió que la puerta estaba abierta. ¿Entrar o pedir ayuda? La decisión ya no era tan sencilla.',
 comedy:'Solo tenía que llevar el pastel. Fácil, ¿no? Pues eligió el autobús más lleno de la ciudad. Al llegar, todavía tenía la caja. El pastel… había cambiado de forma.',
 romance:'Después de tantos años, volvieron a encontrarse. Ella reconoció su voz antes de verlo. Esta vez, ninguno tenía prisa por marcharse.',
 suspense:'La llave seguía sobre la mesa. La ventana estaba cerrada. Entonces, ¿quién había abierto la puerta? Desde el pasillo llegó otro golpe.',
 drama:'Había llegado a tiempo, pero la casa ya estaba vacía. Sobre la mesa quedaba una nota. La leyó despacio y decidió volver a buscar a su hermano.',
 action:'El puente empezó a ceder. Al otro lado esperaba el último vehículo. Corrió, soltó la mochila y saltó. Todavía quedaban unos metros para ponerse a salvo.'
};
