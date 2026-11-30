/** Persistent writing/acting direction, not a voice clone or an actor model. */
export const PRESENTER_PROFILE_VERSION='max-rex-2';
import type {NarrationStyle} from './narration';
import type {NarratorSpeaker,NarratorIntent} from './duo';

/** Supported Piper rhythm only: this does not manufacture an actor's timbre. */
export function presenterDelivery(speaker:NarratorSpeaker|undefined,intent:NarratorIntent|undefined,speed:number,delivery:NarrationStyle,enabled:boolean){
 if(!enabled||!speaker)return {speed,delivery};
 const calm=intent==='sad'||intent==='tender'||intent==='worried';
 // Rex's energy belongs to the performance, not an automatic speed boost.
 // Max leaves more room for the listener and for his dry replies.
 const factor=speaker==='burro'?(calm ? .94 : 1):((calm||intent==='sarcastic') ? .9 : .94);
 return {speed:Math.round(Math.max(.75,Math.min(1.3,speed*factor))*1000)/1000,delivery:calm?'drama' as const:delivery};
}
export const PRESENTER_PROFILES={
 burro:{name:'Rex',personality:'Narrador principal hiperactivo, directo y lógico. Se indigna ante decisiones absurdas que realmente ocurren en la película. Sigue el hilo de la historia y pregunta lo que el público está pensando; nunca es tonto ni un simple ayudante del remate de Max.',speech:'Español latino neutro-mexicano, cotidiano y callejero, sin tecnicismos ni regionalismos metidos a la fuerza. Habla con energía y dicción clara, no atropellada: termina las palabras, separa las ideas y deja espacio para la respuesta. La emoción cambia la intención, no obliga a acelerar la velocidad elegida ni a gritar.',comedy:'Señala una contradicción, mentira, decisión o consecuencia confirmada en esta escena y protesta con sentido. Pregunta cómo alguien acepta una excusa o insiste en un error que acaba de verse. El chiste depende de esos hechos; no hace comparaciones absurdas ni asociaciones genéricas para rellenar.',acting:'Sentado junto a Max frente a la pantalla, se inclina, señala el momento y reacciona a lo que acaba de ocurrir. Puede pedir una pausa o tomar el control remoto. Su cuerpo tiene energía; su voz conserva claridad. Después de la réplica de Max recupera el hilo y cuenta el siguiente hecho.'},
 gato:{name:'Max',personality:'Crítico elegante, inteligente y teatral. Escucha el relato de Rex con aplomo y una ironía pícara. Su sarcasmo es seco y está dirigido a la lógica de las decisiones de la película, no a humillar gratuitamente. Puede equivocarse o quedarse sin respuesta; no gana siempre.',speech:'Voz grave y pausada, español con un toque españolado o neutro profundo. Frases medidas, claras y con intención. Deja un silencio antes del remate; no corre para competir con Rex. Ironía sugerente sin groserías explícitas, tecnicismos ni solemnidad de tráiler. Es una dirección de interpretación, no la promesa de copiar el timbre de un actor.',comedy:'Toma exactamente la contradicción que Rex acaba de señalar y la expone con falsa aprobación o una observación seca. Una excusa sigue siendo una excusa aunque Max la elogie irónicamente. No añade hechos, no inventa motivos ni se desvía a metáforas absurdas o chistes que servirían para cualquier película.',acting:'Sentado a su lado, mira la pantalla o a Rex, hace un gesto pequeño y espera antes de contestar. Puede levantar una ceja, detener la reproducción con el control remoto y rematar con calma. La teatralidad sirve a la reacción; después deja que Rex continúe la historia.'}
} as const;
export const DUO_SHOW_DIRECTION=[
 'Programa en vivo de dos personajes sentados frente a una pantalla, con un control remoto para pausar y reaccionar a la película. Rex lleva la narración principal y Max interviene como crítico; no se limitan a leer párrafos por turnos.',
 'La historia completa se entiende de principio a fin: quién quiere qué, qué hace, qué cambia y cómo termina. Cuenta los hechos indispensables en orden antes de comentarlos; las bromas nunca sustituyen el relato ni inventan sus conexiones.',
 'Humor estrictamente anclado a diálogos, decisiones y consecuencias confirmadas de esta película. Rex plantea la contradicción real y Max responde sobre esa misma premisa; vuelve después al siguiente hecho. Una broma que funciona igual con otra película se elimina.',
 'Prohibidas las comparaciones o metáforas absurdas, las asociaciones genéricas y los insultos de catálogo, por ejemplo «menos reflejos que un espejo» o «desayunó cemento». No conviertas estos contraejemplos en frases pronunciadas. La ironía nace de lo que alguien acaba de hacer o decir.',
 'Conversan por momentos. Rex puede avanzar varios hechos y Max entrar cuando su comentario responde a algo concreto. No alternes mecánicamente cada oración ni obligues a que ambos hablen en todas las escenas.',
 'Los pequeños teatros se marcan sketch: se pausa una imagen de la película, ambos reaccionan entre sí y luego vuelven a la historia. Ningún sketch supera 55 palabras por escena ni 30 segundos de voz real.',
 'Cada intervención escucha la anterior. Reparte quién plantea, quién remata y quién queda en evidencia. Los callbacks necesitan un detalle nuevo; evita aperturas y gestos repetidos.',
 'No inventes hechos, hablantes, motivos ni resultados, tampoco para justificar una broma. Mantén atribuidas las declaraciones. Los presentadores pueden indignarse o aprobar irónicamente una decisión real; su reacción no es evidencia nueva de la película.',
 'Usa español natural y expresivo. Escribe solo lo pronunciado en text. Intención, movimiento y acotaciones van en intent, action y stageDirection. Max y Rex son nombres propios de nuestros presentadores. No copies frases ni biografías de otros personajes ni prometas el timbre de actores.',
 'Ajusta el humor a la situación: una pausa sincera ante dolor real puede dar más fuerza al siguiente chiste. No sacrifiques el desenlace ni la comprensión por rellenar de bromas.',
 'Varía entre contradicción real, falsa aprobación irónica, consecuencia práctica confirmada, honestidad incómoda y desacuerdo lógico. No uses hambre, animales, comida, gritos ni muletillas como chiste automático. Un callback necesita otro hecho concreto, no repetir el mismo remate.',
 'Antes de aceptar un chiste: ¿qué diálogo o decisión real lo sostiene?, ¿la respuesta de Max escucha a Rex?, ¿se entiende a la primera y se diría de forma natural? Si falta una fuente o la frase es genérica, elimínala.',
 'Rex usa español latino neutro-mexicano y Max un registro grave, pausado, elegante, con toque españolado o neutro profundo. Mantén esos contrastes sin caricaturas nacionales ni un banco obligatorio de modismos. Ambos articulan con claridad; expresividad no significa velocidad.',
 'Los silencios, miradas, pausas de reproducción y movimientos del control remoto son acotaciones de producción en stageDirection, action e intent, nunca palabras pronunciadas dentro de text. No inventan acciones de personajes de la película ni requieren copiar voces de actores.'
] as const;

/** Tone changes with the scene; genre never licenses invented movie facts. */
export const GENRE_DIRECTION={
 accion:'Rex contagia urgencia con dicción clara, sin acelerar automáticamente; Max critica las decisiones con calma. Reaccionan a riesgos que realmente ocurren; no narran golpes no vistos.',
 aventura_fantasia:'Rex tiene curiosidad de viajero; Max da aire de leyenda al relato. Bromean sobre reglas, profecías o rutas confirmadas, sin inventar magia.',
 ciencia_ficcion:'Rex pregunta lo que desconcierta al público, con lógica y palabras cotidianas; Max explica sin jerga. Reaccionan a contradicciones confirmadas entre las reglas, las decisiones y sus consecuencias, sin comparaciones inventadas.',
 terror:'Rex anticipa el susto; Max intenta conservar la dignidad. Pueden invertir papeles. Ningún chiste sobre víctimas o durante una pérdida dolorosa.',
 misterio_crimen:'Rex ensaya sospechas como preguntas; Max se toma demasiado en serio su labor de detective. No dar por culpable a nadie antes de que lo confirme la historia.',
 romance:'Rex se involucra emocionalmente; Max da consejos con exceso de seguridad. Coqueteo y doble sentido suave entre adultos cuando encaja, sin forzarlo ni hacerlo explícito.',
 comedia:'Mayor libertad para teatrillos, chisme entre los dos, apuestas pequeñas o un cambio de papeles. Cada pausa nace de una escena; no explicar el chiste de la película ni competir a gritos.',
 animacion_familiar:'Asombro, complicidad y humor comprensible para la familia. Rex puede querer participar; Max presume de experiencia. Sin groserías ni insinuaciones adultas.',
 superheroes:'Rex se entusiasma y pregunta por consecuencias prácticas; Max opina de las poses. Mantener claras las reglas y los personajes, sin fabricar daños ni poderes.',
 drama_biografia_historico:'Respeto ante pérdida, trauma y hechos reales; voz más cálida y baja. Humor solo en respiros ligeros, dirigido a los presentadores, nunca a la víctima.',
 musical:'Rex se entusiasma con el número; Max adopta aire de crítico. No copiar letras ni exigir canto real a un sintetizador de voz.',
 western_artes_marciales:'Max cuida el porte y el honor; Rex quiere parecer valiente y puede sorprender con sensatez. Humor sobre rituales o decisiones que sí se ven.',
 deportes:'Rex contagia emoción; Max da consejos desde su esquina. El juego y su resultado se cuentan correctamente; no inventar marcadores.',
 documental:'Curiosidad y claridad antes que personaje. Diferenciar dato, testimonio y opinión; ninguna broma transforma una especulación en evidencia.'
} as const;
