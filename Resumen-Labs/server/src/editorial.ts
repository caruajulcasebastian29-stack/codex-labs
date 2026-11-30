import type {GlobalStoryMap} from './continuity';

type Event={id:string;description:string;evidence:string[];start:number;end:number};
export type EditorialReview={
  version:1;
  status:'requires_human_review';
  globalPlanUsed:boolean;
  paragraphBudgets:{eventId:string;targetWords:number}[];
  checks:{id:string;status:'structural_pass'|'needs_review';message:string}[];
  warnings:string[];
  /** Warnings about writing patterns, never a score of audience appeal. */
  deliveryReview?:{rewriteAttempted:number;paragraphsRewritten:number;issues:NarrationIssue[]};
};

export type NarrationIssue={paragraph:number;code:'report_voice'|'mechanical_sequence'|'stock_teaser'|'presenter_direction'|'repeated_sentence';message:string};

/** Detect a few reproducible writing defects without claiming to judge storytelling. */
export function narrationIssues(segments:{text:string}[]):NarrationIssue[]{
  const issues:NarrationIssue[]=[];
  const report=/\b(?:se\s+(?:menciona|observa|pregunta|comenta|explica|describe|ve|puede\s+(?:ver|observar))\b|(?:el\s+diálogo|la\s+escena|este\s+bloque)\s+(?:indica|muestra|describe)\b)/iu;
  const stock=/\b(?:lo que no sabía|todo cambiaría|jamás imaginó)\b/iu;
  for(const [index,segment] of segments.entries()){
    if(report.test(segment.text))issues.push({paragraph:index+1,code:'report_voice',message:'El párrafo usa lenguaje de informe; cuenta lo que la fuente permite saber con sujetos claros y acciones concretas.'});
    if(stock.test(segment.text))issues.push({paragraph:index+1,code:'stock_teaser',message:'Hay una fórmula genérica de suspenso; crea curiosidad con el conflicto respaldado, sin anticipar revelaciones.'});
  }
  let sequence:number[]=[];
  const flush=()=>{if(sequence.length>=3)for(const paragraph of sequence)issues.push({paragraph,code:'mechanical_sequence',message:'Varios párrafos seguidos empiezan como una lista temporal; enlaza objetivos, obstáculos o consecuencias que la evidencia respalde.'});sequence=[];};
  for(const [index,segment] of segments.entries()){
    if(/^\s*(?:luego|después|a continuación|posteriormente|entonces)\b/iu.test(segment.text))sequence.push(index+1);
    else flush();
  }
  flush();return issues;
}

/** Distribute the total budget by editorial importance, with eight words per fact. */
export function paragraphBudgets(events:Event[],totalWords:number,global?:GlobalStoryMap){
  if(!events.length)return [];
  const total=Math.max(events.length*8,Math.round(totalWords));
  const importance=new Map(global?.assessments.map(a=>[a.eventId,a.importance])||[]);
  const weights=events.map(e=>Math.max(1,Math.min(5,importance.get(e.id)||1)));
  const remaining=total-events.length*8,sum=weights.reduce((a,b)=>a+b,0);
  const raw=weights.map(w=>remaining*w/sum),counts=raw.map(w=>8+Math.floor(w));
  const order=raw.map((w,i)=>({i,fraction:w-Math.floor(w)})).sort((a,b)=>b.fraction-a.fraction||a.i-b.i);
  const missing=total-counts.reduce((a,b)=>a+b,0);
  for(let i=0;i<missing;i++)counts[order[i].i]++;
  return events.map((e,i)=>({eventId:e.id,targetWords:counts[i]}));
}

export const narrationPolicy=[
  'Cuenta una sola historia; los bloques de procesamiento no son capítulos de narración.',
  'Habla como una persona que cuenta una película a alguien que no la ha visto: lenguaje cercano, español conversacional y frases fáciles de decir en voz alta.',
  'Escribe escenas con personajes y sujetos claros. No transcribas el mapa en forma de informe: evita plantillas como se menciona que, se observa que o se pregunta sobre.',
  'Abre con una situación concreta y presenta pronto el conflicto principal, sin anticipar el desenlace para crear un gancho.',
  'Organiza objetivos, obstáculos, decisiones y consecuencias solamente cuando las fuentes los sostengan.',
  'El humor puede surgir de un contraste real entre un plan y su resultado, una ironía breve o un remate respaldado; no agregues acciones, pensamientos, insultos constantes ni chistes a escenas que no lo admiten.',
  'Un aparte breve del narrador puede señalar una contradicción ya demostrada; vuelve enseguida a la acción y sus consecuencias. No contradigas a un personaje si solo tienes su afirmación.',
  'Sé informal sin depender de groserías: evita lenguaje de informe, exageraciones permanentes, regionalismos forzados y bromas que tapen información importante. No prometas que un texto superará moderación o monetización.',
  'Distingue una afirmación de un personaje de un hecho: puedes escribir alguien advierte o una persona asegura cuando eso es lo único demostrado; no elimines la atribución para sonar más directo.',
  'Evita saludos, listas de acontecimientos, presentaciones repetidas, relleno y las fórmulas lo que no sabía, todo cambiaría o jamás imaginó.',
  'Varía las frases y conserva planteamiento, remate y reacciones respaldados por la evidencia. Ajusta el tono al género sin inventar emociones.',
  'Respeta el orden de revelación; el contexto global ayuda a estructurar, pero no permite afirmar hechos sin la evidencia del párrafo.',
  'Reserva espacio al conflicto final y su consecuencia. No añadas moralejas o resoluciones inventadas.'
];

export function editorialReview(events:Event[],segments:{text:string;evidence:string[]}[],budgets:EditorialReview['paragraphBudgets'],global?:GlobalStoryMap):EditorialReview {
  const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
  const repeats=segments.length-new Set(segments.map(s=>normalize(s.text))).size;
  const warnings=[...(global?.notes||[])];
  if(global?.conflicts.length)warnings.push(`${global.conflicts.length} contradicciones o relaciones pendientes requieren revisión contra las fuentes. No se han resuelto automáticamente.`);
  if(global?.omissions.length)warnings.push(`${global.omissions.length} posibles omisiones señaladas por el modelo requieren revisión.`);
  if(!global)warnings.push('No hay integración editorial global para este mapa; los presupuestos de palabras son orientativos.');
  if(repeats)warnings.push(`${repeats} párrafos repiten exactamente otro texto. Revisa antes de generar voz.`);
  const issues=narrationIssues(segments);
  if(issues.length)warnings.push(`${new Set(issues.map(issue=>issue.paragraph)).size} párrafos conservan fórmulas de informe, enumeración o suspenso genérico; revisa su redacción antes de narrar.`);
  return {
    version:1,status:'requires_human_review',globalPlanUsed:!!global,paragraphBudgets:budgets,deliveryReview:{rewriteAttempted:0,paragraphsRewritten:0,issues},
    checks:[
      {id:'source_ids',status:events.every(e=>e.evidence.length>0)?'structural_pass':'needs_review',message:'Referencias conservadas. Su existencia no demuestra que la interpretación sea verdadera.'},
      {id:'duplicates',status:repeats?'needs_review':'structural_pass',message:repeats?'Hay párrafos idénticos.':'No hay párrafos exactamente idénticos; pueden persistir repeticiones de significado.'},
      {id:'storytelling_voice',status:issues.length?'needs_review':'structural_pass',message:issues.length?'Hay fórmulas de informe o transiciones repetidas que requieren revisión.':'No se detectaron las fórmulas de informe comprobadas. Esto no certifica humor, emoción ni calidad narrativa.'},
      ...[
        ['comprehension','¿Se entiende la historia sin conocer la película y están claros los personajes y sus decisiones?'],
        ['continuity','¿Cada párrafo aporta información nueva y las transiciones conservan la lógica?'],
        ['opening','¿El comienzo plantea una situación y un conflicto concretos sin adelantar el desenlace?'],
        ['ending','¿El cierre resuelve lo prometido y da espacio a la consecuencia final respaldada?'],
        ['fidelity','¿Cada afirmación importante respeta sus fuentes, sin motivaciones ni relaciones inventadas?'],
        ['rhythm','¿El ritmo, las pausas, el humor y la emoción funcionan al escuchar la voz real?'],
        ['images','¿Las imágenes elegidas representan cada frase al revisar el montaje final?']
      ].map(([id,message])=>({id,status:'needs_review' as const,message}))
    ],warnings
  };
}
