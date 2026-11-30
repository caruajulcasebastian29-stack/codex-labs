import {afterEach,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Engine} from '../server/src/engine';
import {Montage,makePlan,validatePlan,type MontageSettings} from '../server/src/montage';
import type {Projects} from '../server/src/projects';
import type {VoiceResult,VoiceSegment,Voices} from '../server/src/voices';

type Beat={text:string;start:number;end:number;sourceRanges:{start:number;end:number}[];cueIds:string[];shotIds:string[]};
type MappedSegment=VoiceSegment&{visualBeats?:Beat[]};
const settings:MontageSettings={format:'youtube',resolution:'720',fit:'contain',repetition:'reject'};
const folders:string[]=[];
afterEach(async()=>{await Promise.all(folders.splice(0).map(folder=>rm(folder,{recursive:true,force:true})));});
const beat=(text:string,start:number,end:number,from:number,to:number):Beat=>({text,start,end,sourceRanges:[{start:from,end:to}],cueIds:[`cue-${from}`],shotIds:[`shot-${from}`]});
function mapped(id:string,start:number,end:number,beats:Beat[],kind:'story'|'sketch'='story'):MappedSegment{return {
 id,parentId:'same-event',speaker:'burro',kind,text:beats.map(b=>b.text).join(' '),voice:'test~0',start,end,sourceStart:1,sourceEnd:99,sourceRanges:[{start:1,end:99}],samples:Math.round((end-start)*48000),cacheKey:id,visualBeats:beats,
};}
function narration(segments:MappedSegment[]):VoiceResult{return {version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026',duration:segments.at(-1)!.end,options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,segments};}

it('keeps each measured phrase with its own images even when two turns share a parent event',()=>{
 const voice=narration([
  mapped('turn-1',0,1.7,[beat('Mira la ventana azul.',0,.6,40,42),beat('Después abre la puerta roja.',.6,1.7,10,13)]),
  mapped('turn-2',1.7,4.2,[beat('Ahora llega al jardín.',0,2.5,70,74)]),
 ]),saved=structuredClone(voice),plan=makePlan(voice,100,settings);
 expect(plan.synchronization).toBe('phrase');
 expect(plan.clips.map(c=>[c.text,c.paragraphId,c.sourceGroup,c.sourceStart,c.frameStart,c.frames,c.alignment])).toEqual([
  ['Mira la ventana azul.','turn-1','turn-1:beat-1',40,0,18,'phrase'],
  ['Después abre la puerta roja.','turn-1','turn-1:beat-2',10,18,33,'phrase'],
  ['Ahora llega al jardín.','turn-2','turn-2:beat-1',70,51,75,'phrase'],
 ]);
 expect(plan.totalFrames).toBe(126);expect(voice).toEqual(saved);validatePlan(plan,100);
});

it('reversing the spoken actions reverses their pictures without sorting them by original movie time',()=>{
 const first=beat('Abre la puerta.',0,1,10,12),second=beat('Mira por la ventana.',1,2,40,42);
 const forward=makePlan(narration([mapped('turn',0,2,[first,second])]),100,settings);
 const reverse=makePlan(narration([mapped('turn',0,2,[{...second,start:0,end:1},{...first,start:1,end:2}])]),100,settings);
 expect(forward.clips.map(c=>[c.text,c.sourceStart])).toEqual([['Abre la puerta.',10],['Mira por la ventana.',40]]);
 expect(reverse.clips.map(c=>[c.text,c.sourceStart])).toEqual([['Mira por la ventana.',40],['Abre la puerta.',10]]);
 expect(reverse.totalFrames).toBe(forward.totalFrames);
});

it('rounds absolute phrase boundaries once and covers the measured audio without frame drift',()=>{
 const duration=2.000625,voice=narration([mapped('turn',0,duration,[beat('Primera frase.',0,.3456,10,12),beat('Segunda frase.',.3456,1.237,20,22),beat('Tercera frase.',1.237,duration,30,32)])]);
 const plan=makePlan(voice,100,settings);
 expect(plan.clips.map(c=>[c.frameStart,c.frames])).toEqual([[0,10],[10,27],[37,24]]);
 expect(plan.totalFrames).toBe(Math.ceil(duration*30));expect(plan.duration).toBe(duration);validatePlan(plan,100);
});

it('rejects incomplete, overlapping or text-mismatched phrase maps instead of falling back to the broad parent event',()=>{
 const make=()=>narration([mapped('turn',0,2,[beat('Primera frase.',0,1,10,12),beat('Segunda frase.',1,2,40,42)])]);
 for(const change of [
  (s:MappedSegment)=>{s.visualBeats=[];},
  (s:MappedSegment)=>{s.visualBeats![1].start=1.1;},
  (s:MappedSegment)=>{s.visualBeats![1].start=.9;},
  (s:MappedSegment)=>{s.visualBeats![1].end=1.9;},
  (s:MappedSegment)=>{s.visualBeats![0].text='Un texto distinto.';},
  (s:MappedSegment)=>{s.visualBeats![0].sourceRanges=[];},
  (s:MappedSegment)=>{s.visualBeats![0].end=NaN;},
 ]){const voice=make();change(voice.segments[0] as MappedSegment);expect(()=>makePlan(voice,100,settings)).toThrow();}
 const tiny=make();const beats=(tiny.segments[0] as MappedSegment).visualBeats!;beats[0].end=.001;beats[1].start=.001;
 expect(()=>makePlan(tiny,100,settings)).toThrow('fotograma');
 const inconsistent=make();inconsistent.segments[0].start=.1;expect(()=>makePlan(inconsistent,100,settings)).toThrow('continuos');
});

it('checks footage shortage per phrase and repetition remains confined to that phrase evidence',()=>{
 const voice=narration([mapped('turn',0,3,[beat('La acción larga.',0,2,50,51),beat('Después otra acción.',2,3,10,12)])]);
 expect(()=>makePlan(voice,100,settings)).toThrow(/le faltan 1\.00 segundos/);
 const plan=makePlan(voice,100,{...settings,repetition:'allow'});
 const first=plan.clips.filter(c=>c.sourceGroup==='turn:beat-1'),second=plan.clips.filter(c=>c.sourceGroup==='turn:beat-2');
 expect(first.length).toBeGreaterThan(1);expect(first.every(c=>c.sourceStart>=50&&c.sourceStart+c.frames/30<=51+1e-7)).toBe(true);
 expect(second.every(c=>c.sourceStart>=10&&c.sourceStart+c.frames/30<=12+1e-7)).toBe(true);
 expect(plan.clips.reduce((frames,c)=>frames+c.frames,0)).toBe(90);validatePlan(plan,100);
});

it('a mapped sketch freezes only its own assigned picture, never the prior unrelated scene',()=>{
 const voice=narration([mapped('story',0,1,[beat('La puerta se cierra.',0,1,5,7)]),mapped('sketch',1,4,[beat('Pausa para la réplica.',0,3,70,70.1)],'sketch')]);
 const plan=makePlan(voice,100,settings);
 expect(plan.clips[1]).toMatchObject({freeze:true,sourceStart:70,frames:90,paragraphId:'sketch',sourceGroup:'sketch:beat-1',alignment:'phrase',evidenceStart:70,evidenceEnd:70.1});
 validatePlan(plan,100);
});

it('distinguishes legacy approximate plans from mixed and fully phrase-mapped plans',()=>{
 const a=mapped('first',0,1,[beat('Primera frase.',0,1,10,12)]),b=mapped('second',1,2,[beat('Segunda frase.',0,1,40,42)]);delete b.visualBeats;
 const mixed=makePlan(narration([a,b]),100,settings);
 expect(mixed.synchronization).toBe('mixed');expect(mixed.clips[0].alignment).toBe('phrase');expect(mixed.clips[1].alignment).toBeUndefined();
 delete a.visualBeats;const approximate=makePlan(narration([a,b]),100,settings);
 expect(approximate.synchronization).toBe('approximate');expect(approximate.clips.every(c=>c.alignment===undefined)).toBe(true);
});

it('manual phrase edits cannot escape their assigned evidence while legacy edits remain compatible',()=>{
 const voice=narration([mapped('turn',0,1,[beat('La puerta se abre.',0,1,10,12)])]),plan=makePlan(voice,100,settings);
 plan.clips[0].sourceStart=40;expect(()=>validatePlan(plan,100)).toThrow('mapa del guion');
 delete (voice.segments[0] as MappedSegment).visualBeats;const legacy=makePlan(voice,100,settings);legacy.clips[0].sourceStart=40;
 expect(()=>validatePlan(legacy,100)).not.toThrow();
});

it('split and undo preserve phrase bindings and an invalid edit never replaces the saved plan',async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'montage-phrase-sync-'));folders.push(directory);const folder=path.join(directory,'p');await mkdir(folder);
 const voice=narration([mapped('turn',0,2,[beat('Una frase de la puerta.',0,2,10,14)])]);
 const projects={get:async()=>({duration:100}),folder:()=>folder} as unknown as Projects,voices={state:async()=>({result:voice,stale:false,job:{status:'completed'}})} as unknown as Voices;
 const montage=new Montage(new Engine(directory),projects,voices),plan=await montage.prepare('p',settings),split=await montage.split('p',plan.clips[0].id,plan.revision,30);
 expect(split.clips.map(c=>[c.sourceStart,c.frames,c.paragraphId,c.sourceGroup,c.alignment])).toEqual([[10,30,'turn','turn:beat-1','phrase'],[11,30,'turn','turn:beat-1','phrase']]);
 const edited=await montage.edit('p',split.clips[1].id,split.revision,12),saved=await readFile(path.join(folder,'montage-plan.json'),'utf8');
 await expect(montage.edit('p',edited.clips[1].id,edited.revision,40)).rejects.toThrow('mapa del guion');expect(await readFile(path.join(folder,'montage-plan.json'),'utf8')).toBe(saved);
 const restored=await montage.undo('p',edited.revision);expect(restored.clips).toEqual(split.clips);expect(restored.synchronization).toBe('phrase');
 const unsplit=await montage.undo('p',restored.revision);expect(unsplit.clips).toEqual(plan.clips);expect(unsplit.totalFrames).toBe(60);validatePlan(unsplit,100);
});
