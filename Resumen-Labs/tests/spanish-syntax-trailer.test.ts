import {expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {SpanishSyntax,SYNTAX_METHOD,type SyntaxRunner,type TrailerPhrase} from '../server/src/spanish-syntax';
import {literalVisualQuery} from '../server/src/visual-bindings';

const signal=()=>new AbortController().signal;
const identity={schemaVersion:1,method:SYNTAX_METHOD,model:'es_core_news_sm',modelVersion:'3.8.0'};
const speech='Una mujer abre la puerta. Después un viajero cruza el puente.';
function reply(text=speech){return {...identity,textSha256:createHash('sha256').update(text).digest('hex'),wordCount:text.split(' ').length,units:[
 {startWord:0,endWord:5,candidates:[{id:'v1-1',startWord:0,endWord:2},{id:'v1-2',startWord:0,endWord:5}]},
 {startWord:5,endWord:11,candidates:[{id:'v2-1',startWord:6,endWord:8},{id:'v2-2',startWord:5,endWord:11}]},
]};}
function fixture(value:unknown){const runner=vi.fn<SyntaxRunner>(async()=>JSON.stringify(value));return {runner,parser:new SpanishSyntax(runner,()=>'/private/syntax/python')};}

it('reconstructs trailer ideas and opaque candidate IDs from validated original word spans',async()=>{
 const {parser,runner}=fixture(reply());
 expect(await parser.trailer(speech,signal())).toEqual([
  {text:'Una mujer abre la puerta.',candidates:[{id:'v1-1',text:'Una mujer'},{id:'v1-2',text:'Una mujer abre la puerta.'}]},
  {text:'Después un viajero cruza el puente.',candidates:[{id:'v2-1',text:'un viajero'},{id:'v2-2',text:'Después un viajero cruza el puente.'}]},
 ]);
 expect(JSON.parse(runner.mock.calls[0][1])).toEqual({mode:'trailer',text:speech});
});

it.each([
 ['stale text',(r:ReturnType<typeof reply>)=>{r.textSha256='0'.repeat(64);}],
 ['wrong word count',(r:ReturnType<typeof reply>)=>{r.wordCount=10;}],
 ['wrong model',(r:ReturnType<typeof reply>)=>{r.modelVersion='other';}],
 ['missing prefix',(r:ReturnType<typeof reply>)=>{r.units[0].startWord=1;}],
 ['missing suffix',(r:ReturnType<typeof reply>)=>{r.units.pop();}],
 ['gap',(r:ReturnType<typeof reply>)=>{r.units[1].startWord=6;}],
 ['overlap',(r:ReturnType<typeof reply>)=>{r.units[1].startWord=4;}],
 ['out of bounds',(r:ReturnType<typeof reply>)=>{r.units[1].endWord=12;}],
 ['word-internal boundary',(r:ReturnType<typeof reply>)=>{r.units[0].endWord=4.5;}],
 ['empty unit',(r:ReturnType<typeof reply>)=>{r.units[0].endWord=0;}],
 ['foreign candidate',(r:ReturnType<typeof reply>)=>{r.units[1].candidates[0].startWord=0;}],
 ['candidate outside its idea',(r:ReturnType<typeof reply>)=>{r.units[0].candidates[0].endWord=6;}],
 ['empty candidate',(r:ReturnType<typeof reply>)=>{r.units[0].candidates[0].endWord=0;}],
 ['duplicate IDs',(r:ReturnType<typeof reply>)=>{r.units[1].candidates[0].id='v1-1';}],
 ['invented text',(r:ReturnType<typeof reply>)=>{Object.assign(r.units[0].candidates[0],{text:'Different words'});}],
 ['invented phrase',(r:ReturnType<typeof reply>)=>{Object.assign(r.units[0],{text:'Different phrase'});}],
 ['empty choices',(r:ReturnType<typeof reply>)=>{r.units[0].candidates=[];}],
 ['too many choices',(r:ReturnType<typeof reply>)=>{r.units[0].candidates=Array.from({length:33},(_,i)=>({id:'v1-'+i,startWord:0,endWord:2}));}],
])('rejects %s instead of accepting model-authored or partial trailer content',async(_name,change)=>{
 const value=reply();change(value);await expect(fixture(value).parser.trailer(speech,signal())).rejects.toThrow();
});

it('normalizes only whitespace and bounds visual anchors without estimating phrase timing',async()=>{
 const text='Una mujer abre la puerta.\nDespués   un viajero cruza el puente.',{parser}=fixture(reply());
 const parts=await parser.trailer(text,signal());expect(parts.map(p=>p.text).join(' ')).toBe(speech);
 expect(parts.every(p=>p.candidates.every(c=>literalVisualQuery(p.text,c.text)))).toBe(true);
 expect(parts.every(p=>!('start' in p)&&!('end' in p))).toBe(true);
 const long=Array(25).fill('palabra').join(' '),value={...reply(long),units:[{startWord:0,endWord:25,candidates:[{id:'v1-1',startWord:0,endWord:25}]}]};
 await expect(fixture(value).parser.trailer(long,signal())).rejects.toThrow(/literalmente/);
});

it('bounds input, requires the actual configured parser and honors cancellation',async()=>{
 const {parser,runner}=fixture(reply());await expect(parser.trailer(Array(513).fill('a').join(' '),signal())).rejects.toThrow(/turnos/);
 const controller=new AbortController();controller.abort();await expect(parser.trailer(speech,controller.signal)).rejects.toThrow();expect(runner).not.toHaveBeenCalled();
 const absent=new SpanishSyntax(runner,()=>undefined);await expect(absent.trailer(speech,signal())).rejects.toThrow(/Prepara/);expect(runner).not.toHaveBeenCalled();
 const returning=new AbortController(),late=new SpanishSyntax(async()=>{returning.abort();return JSON.stringify(reply());},()=>'/private/python');await expect(late.trailer(speech,returning.signal)).rejects.toThrow();
});

const real=it.skipIf(!process.env.RESUMEN_SYNTAX_PYTHON);
const factual='Se ve un cerebro humano sobre una bandeja y también se ve una máquina robótica de gran tamaño.';
const hook='En un futuro distópico donde la humanidad lucha por sobrevivir en un planeta devastado, un ex-piloto de la NASA recibe una última misión desesperada: cruzar un agujero de gusano en busca de un nuevo hogar para la especie humana, sabiendo que el viaje podría costarle no volver a ver a sus hijos.';
function intact(text:string,parts:TrailerPhrase[]){
 expect(parts.map(p=>p.text).join(' ')).toBe(text);expect(parts.length).toBeLessThanOrEqual(12);
 const ids=parts.flatMap(p=>p.candidates.map(c=>c.id));expect(new Set(ids).size).toBe(ids.length);
 expect(parts.every(p=>p.candidates.length>0&&p.candidates.length<=32&&p.candidates.every(c=>literalVisualQuery(p.text,c.text)&&c.text.split(' ').length<=24))).toBe(true);
}

real('executes pinned CPU spaCy on the actual 18-word regression and retains the brain/tray relationship and robot attributes',async()=>{
 const parser=new SpanishSyntax();await parser.assertReady(signal());const parts=await parser.trailer(factual,signal());intact(factual,parts);
 expect(parts).toHaveLength(2);
 expect(parts[0].candidates.some(c=>c.text==='un cerebro humano sobre una bandeja')).toBe(true);
 expect(parts[1].candidates.some(c=>c.text==='una máquina robótica de gran tamaño.')).toBe(true);
 expect(await parser.segment(factual,signal())).toEqual(parts.map(p=>p.text));
},20000);

real('separates the supplied long hook into grammatical ideas without hard-coded film vocabulary',async()=>{
 const parts=await new SpanishSyntax().trailer(hook,signal());intact(hook,parts);
 expect(parts.length).toBeGreaterThanOrEqual(4);
 const sections=['planeta','ex-piloto','agujero','hijos'].map(word=>parts.findIndex(p=>p.text.includes(word)));
 expect(sections.every((n,i)=>n>=0&&(i===0||n>sections[i-1]))).toBe(true);
 for(const anchor of ['un planeta devastado,','un ex-piloto de la NASA','un agujero de gusano','sus hijos.'])expect(parts.some(p=>p.candidates.some(c=>c.text===anchor))).toBe(true);
},20000);

real('uses nominal coordination and literal prepositional modifiers rather than generic object dictionaries',async()=>{
 const parser=new SpanishSyntax(),text='En una ciudad llena de puentes antiguos, una médica con una mochila azul y un guardián junto a una ventana iluminada.';
 const parts=await parser.trailer(text,signal());intact(text,parts);expect(parts).toHaveLength(3);
 const house='Una casa vieja en la cima de una montaña cubierta de nieve refleja una historia.',related=await parser.trailer(house,signal());intact(house,related);
 expect(related.some(p=>p.candidates.some(c=>c.text==='Una casa vieja en la cima de una montaña cubierta de nieve'))).toBe(true);
 const keyed='Una mujer con una llave plateada abre la puerta.',specific=await parser.trailer(keyed,signal());intact(keyed,specific);
 expect(specific.some(p=>p.candidates.some(c=>c.text==='Una mujer con una llave plateada'))).toBe(true);
},20000);

real('preserves established dialogue parsing and coalesces many trailer clauses without dropping words',async()=>{
 const parser=new SpanishSyntax();
 for(const [text,expected] of [
  ['Una mujer lleva una mochila roja y azul.',['Una mujer lleva una mochila roja y azul.']],
  ['Un hombre y una mujer miran la puerta.',['Un hombre y una mujer miran la puerta.']],
  ['Quiere ir al espacio, pero ella le muestra el brazo y terminan discutiendo.',['Quiere ir al espacio,','pero ella le muestra el brazo','y terminan discutiendo.']],
  ['El hombre que lleva abrigo corre.',['El hombre que lleva abrigo corre.']],
 ] as const)expect(await parser.segment(text,signal())).toEqual(expected);
 const many=Array(45).fill('Una persona observa la puerta.').join(' '),parts=await parser.trailer(many,signal());intact(many,parts);expect(parts).toHaveLength(12);
 await expect(parser.segment(many,signal())).rejects.toThrow(/menos acciones/);
},30000);
