import {expect,it} from 'vitest';
import {NarratorTurnSchema,type NarratorTurn} from '../shared/src/duo';
import type {AnalysisResult} from '../shared/src/types';
import {literalVisualQuery,resolveVisualBeats} from '../server/src/visual-bindings';

const analysis:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'2026',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot-a',start:0,end:4},{id:'shot-b',start:6,end:10}],transcript:[{id:'cue-a',start:1,end:3,text:'La puerta se abre.',words:[],language:'es'},{id:'cue-b',start:7,end:9,text:'Hay un camino.',words:[],language:'es'}],dialogueStatus:'done'};
const scene={cueIds:['cue-a'],shotIds:['shot-a'],start:1,end:3};
function turn(query?:string):NarratorTurn{return NarratorTurnSchema.parse({id:'t',speaker:'burro',kind:'story',intent:'neutral',action:'talk',text:'Una persona cruza la puerta con cuidado.',visualBeats:[{text:'Una persona cruza la puerta con cuidado.',cueIds:['cue-a'],shotIds:['shot-a'],...(query!==undefined?{visualQuery:query}:{})}]});}

it('keeps a literal trailer query alongside its original words and real shot bounds',()=>{
 const original=turn('cruza la puerta'),copy=structuredClone(original),resolved=resolveVisualBeats(original,analysis,{...scene,section:'trailer'})!;
 expect(resolved).toEqual([{text:original.text,visualQuery:'cruza la puerta',cueIds:['cue-a'],shotIds:['shot-a'],sourceRanges:[{start:0,end:4}]}]);expect(original).toEqual(copy);
});

it('rejects queries in explicit and implicit dialogue sections while preserving old bindings without a query',()=>{
 for(const section of [undefined,'dialogue'] as const)expect(()=>resolveVisualBeats(turn('cruza la puerta'),analysis,{...scene,section})).toThrow(/TRAILER/);
 const resolved=resolveVisualBeats(turn(),analysis,scene)!;
 expect(resolved[0]).toEqual({text:turn().text,cueIds:['cue-a'],shotIds:['shot-a'],sourceRanges:[{start:0,end:4}]});expect(resolved[0]).not.toHaveProperty('visualQuery');
});

it.each(['otra acción','puerta la','rson','cruza la Puerta','cuidado'])('rejects nonliteral or incomplete-word trailer query %s',query=>{
 expect(()=>resolveVisualBeats(turn(query),analysis,{...scene,section:'trailer'})).toThrow(/literal/);
});

it('normalizes whitespace without changing query words, case or punctuation',()=>{
 expect(literalVisualQuery('Una persona\ncruza  la puerta.', 'persona cruza')).toBe(true);
 expect(literalVisualQuery('Una persona cruza la puerta.', 'puerta.')).toBe(true);
 expect(literalVisualQuery('Una persona cruza la puerta.', 'puerta')).toBe(false);
 expect(literalVisualQuery('Una persona cruza la puerta.', '   ')).toBe(false);
 expect(literalVisualQuery('Una persona cruza la puerta.', 'la Puerta.')).toBe(false);
});

it('a trailer query cannot authorize cues or shots from another scene or an invented identifier',()=>{
 for(const change of [
  (t:NarratorTurn)=>{t.visualBeats![0].cueIds=['cue-b'];},
  (t:NarratorTurn)=>{t.visualBeats![0].cueIds=['invented'];},
  (t:NarratorTurn)=>{t.visualBeats![0].shotIds=['shot-b'];},
  (t:NarratorTurn)=>{t.visualBeats![0].shotIds=['invented'];},
 ]){const t=turn('cruza la puerta');change(t);expect(()=>resolveVisualBeats(t,analysis,{...scene,section:'trailer'})).toThrow(/no pertenece|no acompaña/);}
 const wrongShot=turn('cruza la puerta');wrongShot.visualBeats![0].shotIds=['shot-b'];
 expect(()=>resolveVisualBeats(wrongShot,analysis,{...scene,shotIds:['shot-a','shot-b'],section:'trailer'})).toThrow(/no acompaña/);
});

it('does not let a visual query replace exact spoken-text coverage or admit arbitrary timing fields',()=>{
 const t=turn('cruza la puerta');t.visualBeats![0].text='Una persona cruza la puerta.';
 expect(()=>resolveVisualBeats(t,analysis,{...scene,section:'trailer'})).toThrow(/todo el texto/);
 const raw=turn('cruza la puerta');Object.assign(raw.visualBeats![0],{start:2});expect(NarratorTurnSchema.safeParse(raw).success).toBe(false);
 for(const visualQuery of ['',null,123]){const bad=turn();Object.assign(bad.visualBeats![0],{visualQuery});expect(NarratorTurnSchema.safeParse(bad).success).toBe(false);}
});
