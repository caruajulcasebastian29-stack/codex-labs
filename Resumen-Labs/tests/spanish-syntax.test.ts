import {it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {SpanishSyntax,type SyntaxRunner,SYNTAX_METHOD} from '../server/src/spanish-syntax';
const signal=()=>new AbortController().signal,identity={schemaVersion:1,method:SYNTAX_METHOD,model:'es_core_news_sm',modelVersion:'3.8.0'};
const parsed=(text:string,cuts:number[])=>({...identity,textSha256:createHash('sha256').update(text).digest('hex'),wordCount:text.split(' ').length,cuts});
function fixture(value:unknown){const runner=vi.fn<SyntaxRunner>(async()=>JSON.stringify(value));return {runner,parser:new SpanishSyntax(runner,()=>'/private/syntax/python')};}
it('reconstructs original spoken words and punctuation from boundaries, never parser-generated text',async()=>{
 const text='Quiere ir al espacio, pero ella le muestra el brazo y terminan discutiendo.',{parser,runner}=fixture(parsed(text,[4,10]));
 expect(await parser.segment(text,signal())).toEqual(['Quiere ir al espacio,','pero ella le muestra el brazo','y terminan discutiendo.']);
 expect(JSON.parse(runner.mock.calls[0][1])).toEqual({mode:'segment',text});
});
it('normalizes only whitespace, preserving accents, quotes, numbers and punctuation',async()=>{
 const text='Él abre la puerta, pero ella responde «no»; después sale con 2 llaves.',{parser}=fixture(parsed(text,[4,8]));
 const units=await parser.segment('  Él abre la puerta,\n pero ella responde «no»; después  sale con 2 llaves.  ',signal());expect(units.join(' ')).toBe(text);expect(units).toHaveLength(3);
});
it.each([
 {textSha256:'0'.repeat(64)}, {wordCount:9}, {cuts:[3,2]}, {cuts:[2,2]}, {cuts:[0]}, {cuts:[4]}, {cuts:[1.5]}, {cuts:[1],phrases:['Changed']}, {modelVersion:'old'}, {cuts:Array(40).fill(1)},
])('rejects stale, reordered, repeated, missing, word-internal, foreign or rewritten output %j',async(change)=>{
 const text='La puerta se abre.',{parser}=fixture({...parsed(text,[2]),...change});await expect(parser.segment(text,signal())).rejects.toThrow();
});
it('keeps a complete observation whole when the parser finds no separate predicate',async()=>{
 const text='Un hombre y una mujer miran la puerta.',{parser}=fixture(parsed(text,[]));expect(await parser.segment(text,signal())).toEqual([text]);
});
it('does not split a single original word at punctuation or call a parser unnecessarily',async()=>{
 const {parser,runner}=fixture({});expect(await parser.segment('Corre,salta.',signal())).toEqual(['Corre,salta.']);expect(runner).not.toHaveBeenCalled();
});
it('checks actual parser identity and load readiness, rather than just trusting a Python file',async()=>{
 const good=fixture({...identity,ready:true});await good.parser.assertReady(signal());expect(JSON.parse(good.runner.mock.calls[0][1])).toEqual({mode:'check'});
 const bad=fixture({...identity,ready:false});await expect(bad.parser.assertReady(signal())).rejects.toThrow();
});
it('bounds input and output and honors cancellation without transmitting oversized text',async()=>{
 const {parser,runner}=fixture({});await expect(parser.segment(Array(513).fill('a').join(' '),signal())).rejects.toThrow(/turnos/);
 const controller=new AbortController();controller.abort();await expect(parser.segment('Texto privado.',controller.signal)).rejects.toThrow();expect(runner).not.toHaveBeenCalled();
 const excessive=new SpanishSyntax(async()=> 'a'.repeat(32769),()=>'/private/python');await expect(excessive.segment('Dos palabras.',signal())).rejects.toThrow(/demasiados/);
});
it.each([undefined,'python','/a\0b'])('requires a prepared private absolute Python path: %j',async(python)=>{
 const runner=vi.fn<SyntaxRunner>(),parser=new SpanishSyntax(runner,()=>python);await expect(parser.segment('Texto privado.',signal())).rejects.toThrow(/Prepara/);expect(runner).not.toHaveBeenCalled();
});
it('rejects cancellation received while the parser is returning its response',async()=>{
 const controller=new AbortController(),text='Dos palabras.',parser=new SpanishSyntax(async()=>{controller.abort();return JSON.stringify(parsed(text,[]));},()=>'/private/python');await expect(parser.segment(text,controller.signal)).rejects.toThrow();
});
