type Dialogue={id:string;start:number;end:number;text:string;speaker:string|null};

export const timedNarrationExample={
 blocks:[
  {sourceStart:90.25,sourceEnd:97.6,timeBasis:'confirmed',required:{start:93.2,end:94.8},text:'Encuentra la pista que faltaba.',transition:'cut'},
  {sourceStart:97.6,sourceEnd:102.4,timeBasis:'confirmed',audio:'original',transition:'cut'}
 ]
};

export function timestamp(seconds:number){
 const ms=Math.round(seconds*1000);
 return [Math.floor(ms/3600000),Math.floor(ms/60000)%60,Math.floor(ms/1000)%60]
  .map(value=>String(value).padStart(2,'0')).join(':')+'.'+String(ms%1000).padStart(3,'0');
}

export function narrationPrompt(title:string,duration:number,revision:string,dialogues:Dialogue[],movieFingerprint:string){
 const gaps:string[]=[];
 let spokenUntil=0;
 const addGap=(start:number,end:number)=>{
  if(end-start>=5)gaps.push(`${timestamp(start)}–${timestamp(end)}`);
 };
 for(const row of dialogues){
  addGap(spokenUntil,row.start);
  spokenUntil=Math.max(spokenUntil,row.end);
 }
 addGap(spokenUntil,duration);
 return `Ayúdame a preparar el montaje narrado de «${title}». Mi copia dura ${timestamp(duration)}.

PRIMERA RESPUESTA. Si tienes acceso a Internet, consulta fuentes sobre la película e indica cuáles usaste. Enumera solo los momentos importantes para entender el relato. Para cada uno explica qué debe verse y, si hay evidencia en los diálogos, cita su ID y propón un intervalo de mi copia. Los tiempos de otras ediciones son referencias aproximadas. Considera acciones sin diálogo y las escenas antes de la primera frase y después de la última. Pregúntame el inicio y el final exactos de los momentos clave que necesites que ubique viendo el video. Si falta evidencia, dilo. Espera mi respuesta antes de escribir la narración.

DESPUÉS DE QUE CONFIRME LOS TIEMPOS. Devuelve un solo objeto JSON con dialogueRevision igual a revision abajo, movieFingerprint con la huella de esta copia indicada abajo y blocks, en orden de montaje. Cada bloque lleva text con lo que dirá el narrador único, sourceStart y sourceEnd en segundos de la película original, y transition con cut o fade. Usa first y last con IDs originales solo si el tramo entero queda dentro de esas líneas. Para un tramo elegido por tiempo, omite first y last y usa timeBasis con confirmed si confirmé sus tiempos. dialogue-estimate identifica un tramo todavía estimado a partir del diálogo. Nunca inventes una confirmación. Para un momento imprescindible, añade required con start y end numéricos dentro del corte. Esos segundos también pertenecen al reloj de la película completa. Nunca los cuentes desde el inicio del corte ni del montaje. Opcionalmente, required puede llevar anchor con start, middle o end. Pon audio con valor original solo cuando yo pida oír ese fragmento. En ese bloque omite text. Separa acciones distantes si necesitan verse en momentos distintos. Un bloque cubre un tramo continuo de la película.

EJEMPLO DE FORMATO CON TIEMPOS ILUSTRATIVOS
${JSON.stringify({dialogueRevision:revision,movieFingerprint,...timedNarrationExample},null,2)}

TRAMOS SIN DIÁLOGO TRANSCRITO DE AL MENOS 5 S
${gaps.length?gaps.join('\n'):'Sin tramos de esa duración.'}

HUELLA DE ESTA COPIA
${movieFingerprint}

DIÁLOGOS ORIGINALES CON TIEMPOS EN SEGUNDOS
{"revision":"${revision}","dialogues":[\n${dialogues.map(row=>JSON.stringify(row)).join(',\n')}\n]}`;
}
