import {afterEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Synchronization} from '../server/src/synchronization';
import {InvalidModelAnswerError} from '../server/src/story';
import {Engine} from '../server/src/engine';
import {Montage} from '../server/src/montage';
import type {Analysis} from '../server/src/analysis';
import type {Projects} from '../server/src/projects';
import type {VoiceResult,Voices} from '../server/src/voices';
import type {AnalysisResult} from '../shared/src/types';
import type {SemanticModel} from '../server/src/semantic-model';
// Every fixture launches real FFmpeg processes; Windows startup can exceed
// five seconds even when frame extraction and alignment are correct.
vi.setConfig({testTimeout:15000});
const folders:string[]=[];
afterEach(async()=>{await Promise.all(folders.splice(0).map(f=>rm(f,{recursive:true,force:true})));});
async function fixture(extra:Partial<SemanticModel>={},aligner?:typeof import('../server/src/audio-alignment').alignNarration){
 const dir=await mkdtemp(path.join(os.tmpdir(),'semantic-sync-'));folders.push(dir);const folder=path.join(dir,'p');await mkdir(folder);const source=path.join(dir,'movie.mp4'),audio=path.join(dir,'voice.wav');
 execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','testsrc2=size=128x72:rate=30:duration=24','-c:v','libx264','-preset','ultrafast',source]);execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=7:sample_rate=48000','-ac','1','-c:a','pcm_s16le',audio]);
 const a:AnalysisResult={schemaVersion:1,projectId:'p',createdAt:'today',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'titles',start:0,end:8},{id:'control-room',start:8,end:16},{id:'garden',start:16,end:24}],transcript:[{id:'misleading',start:1,end:3,text:'Ella camina por el jardín.',words:[],language:'es'}],dialogueStatus:'done'};
 const voice:VoiceResult={version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'today',options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},duration:7,reused:0,segments:[{id:'one',text:'Ella camina por el jardín.',voice:'test~0',start:0,end:7,sourceStart:1,sourceEnd:3,cacheKey:'x',samples:7*48000}]};
 let descriptions=0,verifications=0;const model:SemanticModel={models:async()=>['test-vision:3b'],describe:async(_model,windows)=>{descriptions+=windows.length;return windows.map(w=>({id:w.id,kind:w.start<8?'credits':'story',description:w.start<8?'Nombres de autores en pantalla.':w.start<16?'Un hombre frente a una consola en un interior.':'Una mujer camina por el jardín.',visibleText:w.start<8?'Autores':'',uncertainties:[]}));},match:async(_model,_text,candidates)=>({id:candidates.find(c=>c.id.startsWith('garden:'))?.id??null,reason:'La acción está en el jardín, no en el instante del diálogo.'}),verify:async(_model,_text,window)=>{verifications++;expect(window.images).toHaveLength(3);return {matches:window.start>=16,kind:window.start>=8?'story':'credits',reason:'Las imágenes muestran la mujer en el jardín.'};},...extra};
 const engine=new Engine(dir),projects={get:async()=>({id:'p',duration:24}),folder:()=>folder,media:async()=>source} as unknown as Projects,analysis={state:async()=>({job:{status:'completed'},result:a})} as unknown as Analysis,voices={state:async()=>({result:voice,stale:false,job:{status:'completed'}}),media:async()=>audio} as unknown as Voices;
 const sync=new Synchronization(engine,projects,analysis,voices,model,aligner);return {sync,model,voice,a,folder,source,audio,engine,projects,voices,descriptions:()=>descriptions,verifications:()=>verifications};
}
async function savedStudyWindows(folder:string){
 const progress=JSON.parse(await readFile(path.join(folder,'semantic-study-progress.json'),'utf8'));
 if(progress.windows)return progress.windows as import('../shared/src/synchronization').StudiedWindow[];
 if(!progress.journalId)return [];
 const directory=path.join(folder,'semantic-study-parts',progress.journalId),rows=[];
 for(const name of await readdir(directory))if(name.endsWith('.json'))rows.push(JSON.parse(await readFile(path.join(directory,name),'utf8')).window);
 return rows.sort((a,b)=>a.start-b.start||a.end-b.end||a.id.localeCompare(b.id)) as import('../shared/src/synchronization').StudiedWindow[];
}
async function finish(sync:Synchronization){for(let i=0;i<1500;i++){const state=await sync.state('p');if(state.job.status!=='running')return state;await new Promise(r=>setTimeout(r,10));}throw Error('timeout');}
async function run(f:Awaited<ReturnType<typeof fixture>>,options={}){await f.sync.start('p',{voiceRunId:f.voice.runId,...options});const state=await finish(f.sync);expect(state.job.status,state.job.message).toBe('completed');return state.result!;}
it('studies every shot, skips author credits and finds the action outside the misleading dialogue time',async()=>{
 const f=await fixture(),before=await readFile(f.audio),r=await run(f);expect(r.coverage).toMatchObject({studied:3,total:3,sampledFrames:9});expect(r.storyStart).toBe(8);expect(r.phrases[0].match).toMatchObject({windowId:'garden:window-1',start:16,end:22});expect(r.phrases[0].reviewed).toBe(false);expect(f.descriptions()).toBe(4);expect(f.verifications()).toBe(1);expect(await readFile(f.audio)).toEqual(before);expect(r.voiceRunId).toBe(f.voice.runId);
 const reopened=new Synchronization(f.engine,f.projects,{state:async()=>({job:{status:'completed'},result:f.a})} as unknown as Analysis,f.voices,f.model);expect((await reopened.state('p')).result).toEqual(r);
});
it('checks the text analyzer before studying frames and leaves the saved narration intact on missing prerequisites',async()=>{
 const f=await fixture({assertReady:async()=>{throw Error('Missing text model');}}),before=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(state.job.message).toContain('analizador de texto locales: Missing text model');expect(f.descriptions()).toBe(0);expect(f.sync.isRunning()).toBe(false);expect(await readFile(f.audio)).toEqual(before);
 expect(JSON.parse(await readFile(path.join(f.folder,'synchronization-job.json'),'utf8')).status).toBe('failed');
});
it('does not fill an unmatched phrase with a nearby or credit image and blocks preparation',async()=>{
 const f=await fixture({match:async()=>({id:null,reason:'Ninguna escena muestra lo que dice esta frase.'}),verify:async()=>({matches:false,kind:'story',reason:'No se observa esa acción.'})}),r=await run(f);expect(r.phrases[0].match).toBeNull();await expect(f.sync.review('p',r.revision)).rejects.toThrow(/Revisa/);await expect(f.sync.approvedVoiceMap('p')).rejects.toThrow(/estudia/);
});
it('rejects a text-only decoy and checks the remaining images independently',async()=>{
 const f=await fixture({match:async(_m,_t,c)=>({id:c.find(w=>w.id.startsWith('control-room:'))?.id??null,reason:'Una hipótesis textual incorrecta.'})}),r=await run(f);expect(r.phrases[0].match).toMatchObject({windowId:'garden:window-1'});expect(f.verifications()).toBeGreaterThan(1);
});
it('retains measured voice timing, plays only relevant images and holds their final frame for surplus audio',async()=>{
 const f=await fixture(),r=await run(f);await expect(f.sync.review('p',r.revision)).rejects.toThrow(/Revisa/);const seen=await f.sync.reviewPhrase('p',r.phrases[0].id,r.revision),approved=await f.sync.review('p',seen.revision);expect(approved.reviewedAt).toBeTruthy();const mapped=await f.sync.approvedVoiceMap('p');expect(mapped.voice.runId).toBe(f.voice.runId);expect(mapped.voice.segments[0].visualBeats?.[0]).toMatchObject({start:0,end:7,holdLastFrame:true,sourceRanges:[{start:16,end:22}]});
 const montage=new Montage(f.engine,f.projects,f.voices,f.sync),plan=await montage.prepareSemantic('p',{format:'youtube',resolution:'720',fit:'contain'});expect(plan.synchronization).toBe('semantic');expect(plan.totalFrames).toBe(210);expect(plan.clips.map(c=>[c.sourceStart,c.frames,!!c.freeze])).toEqual([[16,120,false],[20,60,false],[16+179/30,30,true]]);expect((await montage.state('p')).contentSynchronized).toBe(true);
 f.voice.runId=randomUUID();expect((await f.sync.state('p')).stale).toBe(true);expect((await montage.state('p')).stale).toBe(true);await expect(f.sync.approvedVoiceMap('p')).rejects.toThrow();
});
it('uses cached visual study on a new attempt but invalidates it when source media changes',async()=>{
 const f=await fixture();await run(f);await run(f);expect(f.descriptions()).toBe(4);await writeFile(f.source,Buffer.concat([await readFile(f.source),Buffer.from('changed')]));expect((await f.sync.state('p')).stale).toBe(true);
});
it('recomputes old generated-text timing caches without regenerating the saved WAV',async()=>{
 let calls=0;const f=await fixture({segment:async(_model,text)=>{calls++;return [text];}}),before=await readFile(f.audio);
 await run(f);await run(f);expect(calls).toBe(1);
 const file=path.join(f.folder,'semantic-timing.json'),cache=JSON.parse(await readFile(file,'utf8'));cache.recipe=7;await writeFile(file,JSON.stringify(cache));
 await run(f);expect(calls).toBe(2);expect(await readFile(f.audio)).toEqual(before);expect(JSON.parse(await readFile(file,'utf8')).recipe).toBe(10);
});
it('rebuilds cached descriptions from the old mixed-window recipe, including its partial study',async()=>{
 const f=await fixture();await run(f);
 for(const name of ['semantic-study.json','semantic-study-progress.json']){
  const file=path.join(f.folder,name),index=JSON.parse(await readFile(file,'utf8'));index.recipe=1;
  for(const window of index.windows??await savedStudyWindows(f.folder)){window.kind='credits';window.description='Descripción contaminada por otra escena.';}
  await writeFile(file,JSON.stringify(index));
 }
 const result=await run(f);expect(f.descriptions()).toBe(8);expect(result.phrases[0].match!.start).toBe(16);
 expect(JSON.parse(await readFile(path.join(f.folder,'semantic-study.json'),'utf8')).recipe).toBe(2);
});
it('respects an explicit story boundary when verifying and presenting a crossing window',async()=>{
 const f=await fixture(),r=await run(f,{storyStart:19,storyEnd:23});expect(r.phrases[0].match).toMatchObject({start:19,end:23});const windows=(await f.sync.state('p')).windows;expect(windows.every(w=>w.start>=19&&w.end<=23)).toBe(true);expect(r.phrases[0].match!.start).toBeGreaterThanOrEqual(19);
});
it('cancels the model job without replacing narration or fabricating a completed result',async()=>{
 let enter!:()=>void;const entered=new Promise<void>(r=>enter=r);const f=await fixture({describe:async(_m,_w,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});})});const before=await readFile(f.audio);await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;await expect(f.sync.start('p',{voiceRunId:f.voice.runId})).rejects.toThrow(/estudiando/);await f.sync.cancel('p');const state=await finish(f.sync);expect(state.job.status).toBe('cancelled');expect(state.result).toBeNull();expect(await readFile(f.audio)).toEqual(before);
});
it('releases the selected model after cancellation with a fresh signal and keeps the study lock until cleanup finishes',async()=>{
 let enter!:()=>void,releaseEntered!:()=>void,finishRelease!:()=>void;
 const entered=new Promise<void>(r=>enter=r),releasing=new Promise<void>(r=>releaseEntered=r),gate=new Promise<void>(r=>finishRelease=r);
 const f=await fixture({describe:async(_m,_w,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});}),releaseBatch:async(model,signal)=>{
  expect(model).toBe('test-vision:3b');expect(signal.aborted).toBe(false);releaseEntered();await gate;throw Error('cleanup unavailable');
 }});
 const before=await readFile(f.audio);await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;await f.sync.cancel('p');await releasing;
 expect(f.sync.isRunning()).toBe(true);expect(JSON.parse(await readFile(path.join(f.folder,'synchronization-job.json'),'utf8')).status).toBe('cancelled');
 await expect(f.sync.start('p',{voiceRunId:f.voice.runId})).rejects.toThrow(/estudiando/);
 finishRelease();expect((await finish(f.sync)).job.status).toBe('cancelled');expect(await readFile(f.audio)).toEqual(before);
});
it('divides actions without rewriting speech and uses measured alignment rather than text length',async()=>{
 let alignments=0;const f=await fixture({segment:async(_m,text)=>{expect(text).toBe('Ella camina. Luego mira el jardín.');return ['Ella camina.','Luego mira el jardín.'];}},async input=>{
  alignments++;expect(input.chunks.map(c=>c.text)).toEqual(['Ella camina.','Luego mira el jardín.']);expect((await readFile(input.audioPath)).subarray(0,4).toString()).toBe('RIFF');return {schemaVersion:1,method:'whisper-cross-attention-dtw',duration:7,sampleRate:16000,language:'es',tokenCount:10,meanProbability:.9,chunks:input.chunks.map((c,i)=>({...c,start:i?5:.1,end:i?6.9:4.8,tokenStart:i*5,tokenEnd:(i+1)*5,meanProbability:.9}))};
 });f.voice.segments[0].text='Ella camina. Luego mira el jardín.';const before=await readFile(f.audio),r=await run(f);expect(r.phrases.map(p=>[p.text,p.start,p.end])).toEqual([['Ella camina.',0,5],['Luego mira el jardín.',5,7]]);expect(alignments).toBe(1);expect(await readFile(f.audio)).toEqual(before);
},15000);
it('verifies only the image interval that will actually play for a short phrase',async()=>{
 const seen:{start:number;end:number;times:number[]}[]=[];const f=await fixture({verify:async(_m,_t,w)=>{seen.push({start:w.start,end:w.end,times:w.sampleTimes});return {matches:true,kind:'story',reason:'Acción dentro del intervalo reproducido.'};}});f.voice.duration=1;f.voice.segments[0].end=1;f.voice.segments[0].samples=48000;const r=await run(f);expect(r.phrases[0].match!.end-r.phrases[0].match!.start).toBe(1);expect(seen[0]).toMatchObject({start:16,end:17});expect(seen[0].times.every(t=>t>=16&&t<17)).toBe(true);
});
it('refines a mixed opening instead of treating an entire eight-second window as story',async()=>{
 const f=await fixture({describe:async(_m,windows)=>windows.map(w=>({id:w.id,kind:w.id.includes(':opening-')&&w.start<1?'credits':'story',description:'Ventana con cambio de presentación a historia.',visibleText:'',uncertainties:[]}))});const r=await run(f);expect(r.storyStart).toBe(1);expect(r.phrases[0].match!.start).toBeGreaterThanOrEqual(1);
});
it('preserves the approved map if a new attempt fails after matching one phrase',async()=>{
 let fail=false,calls=0;const f=await fixture({verify:async(_m,_t,w)=>{if(fail&&++calls>1)throw Error('interrupted after first phrase');return {matches:w.start>=16,kind:'story',reason:'En el jardín.'};}});const r=await run(f),one=await f.sync.reviewPhrase('p',r.phrases[0].id,r.revision),approved=await f.sync.review('p',one.revision),saved=await readFile(path.join(f.folder,'synchronization.json'));
 fail=true;f.model.segment=async()=>['Ella camina','por el jardín.'];
 // Two identical measured subphrases bypass no audio. Their map must stay in
 // progress storage; throwing at the second verification cannot publish it.
 f.voice.segments[0].text='Ella camina por el jardín.';
 const previousTiming=JSON.parse(await readFile(path.join(f.folder,'semantic-timing.json'),'utf8'));previousTiming.phrases=[{...approved.phrases[0],id:'one:action-1',text:'Ella camina',start:0,end:3},{...approved.phrases[0],id:'one:action-2',text:'por el jardín.',start:3,end:7}];await writeFile(path.join(f.folder,'semantic-timing.json'),JSON.stringify(previousTiming));
 await f.sync.start('p',{voiceRunId:f.voice.runId,storyStart:9});const state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(await readFile(path.join(f.folder,'synchronization.json'))).toEqual(saved);expect(state.result!.revision).toBe(approved.revision);
});
it('forcing a fresh study discards old matches and returns uncertainty rather than reusing stale approval',async()=>{
 const f=await fixture(),r=await run(f);expect(r.phrases[0].match).toBeTruthy();f.model.match=async()=>({id:null,reason:'El reestudio no confirma la imagen.'});f.model.verify=async()=>({matches:false,kind:'story',reason:'El reestudio visual no confirma la imagen.'});const refreshed=await run(f,{forceStudy:true});expect(f.descriptions()).toBeGreaterThan(4);expect(refreshed.phrases[0].match).toBeNull();expect(refreshed.reviewedAt).toBeNull();
});
it('manual fallback records an explicit human choice at an exact point and rejects out-of-range starts',async()=>{
 const f=await fixture({verify:async()=>({matches:false,kind:'story',reason:'El modelo no puede confirmar la escena.'})}),r=await run(f);expect(r.phrases[0].match).toBeNull();await expect(f.sync.choose('p',r.phrases[0].id,r.revision,'garden:window-1',true,15)).rejects.toThrow(/inicio/);const chosen=await f.sync.choose('p',r.phrases[0].id,r.revision,'garden:window-1',true,18.5);expect(chosen.phrases[0].match).toMatchObject({verification:'manual',start:18.5,end:24});expect(chosen.phrases[0].reviewed).toBe(false);await expect(f.sync.review('p',chosen.revision)).rejects.toThrow(/Revisa/);
});

const recoveredDescription=(w:import('../server/src/semantic-model').SceneSampleInput)=>({id:w.id,kind:w.start<8?'credits' as const:'story' as const,description:w.start<8?'Nombres de autores.':w.start<16?'Un hombre frente a una consola.':'Una mujer camina por el jardín.',visibleText:'',uncertainties:[]});
it('saves a valid scene before the next one fails, advances other scenes and revisits only the pending one',async()=>{
 let f:Awaited<ReturnType<typeof fixture>>,failed=false;const calls:string[]=[];
 f=await fixture({describe:async(_m,rows)=>{
  expect(rows).toHaveLength(1);const w=rows[0];calls.push(w.id);
  if(w.id==='control-room:window-1'&&!failed){failed=true;const saved=JSON.parse(await readFile(path.join(f.folder,'semantic-study-progress.json'),'utf8'));expect((await savedStudyWindows(f.folder)).some((row:any)=>row.id==='titles:window-1')).toBe(true);await expect(readFile(path.join(f.folder,'semantic-study.json'))).rejects.toMatchObject({code:'ENOENT'});throw new InvalidModelAnswerError('Truncated scene.');}
  return [recoveredDescription(w)];
 }});const before=await readFile(f.audio),result=await run(f);
 expect(calls.slice(0,4)).toEqual(['titles:window-1','control-room:window-1','garden:window-1','control-room:window-1']);
 expect(result.phrases[0].match!.start).toBe(16);expect((await f.sync.state('p')).studyProgress).toMatchObject({total:3,completed:3,pending:0,pass:2});expect(await readFile(f.audio)).toEqual(before);
},30000);
it('keeps an incomplete study unpublished and resumes its detailed pending fragments without rereading completed scenes',async()=>{
 let fail=true;const calls:string[]=[];const f=await fixture({describe:async(_m,rows)=>{const w=rows[0];calls.push(w.id);if(fail&&w.start>=8&&w.start<16)throw new InvalidModelAnswerError('Incomplete observation.');return [recoveredDescription(w)];}}),before=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const incomplete=await finish(f.sync);
 expect(incomplete.job.status).toBe('failed');expect(incomplete.job.message).toContain('2 de 3');expect(incomplete.studyProgress).toMatchObject({completed:2,total:3,pending:1});expect(incomplete.result).toBeNull();await expect(readFile(path.join(f.folder,'semantic-study.json'))).rejects.toMatchObject({code:'ENOENT'});
 const partial=JSON.parse(await readFile(path.join(f.folder,'semantic-study-progress.json'),'utf8'));expect(partial.refinements).toContain('control-room:window-1');expect(partial.pending).toHaveLength(1);
 fail=false;calls.length=0;const result=await run(f);expect(calls.some(id=>id==='titles:window-1'||id==='garden:window-1')).toBe(false);expect(calls.filter(id=>/:detail-\d+$/.test(id))).toHaveLength(4);expect(result.coverage.studied).toBe(6);expect((await f.sync.state('p')).studyProgress!.pending).toBe(0);expect(await readFile(f.audio)).toEqual(before);
},30000);
it('recovers a persistently invalid long window by studying all its smaller windows instead of inventing a parent description',async()=>{
 const calls:string[]=[];const f=await fixture({describe:async(_m,rows)=>{const w=rows[0];calls.push(w.id);if(w.id==='control-room:window-1')throw new InvalidModelAnswerError('Long observation does not close.');return [recoveredDescription(w)];}});
 const result=await run(f),index=JSON.parse(await readFile(path.join(f.folder,'semantic-study.json'),'utf8'));
 expect(calls.filter(id=>id==='control-room:window-1')).toHaveLength(2);expect(index.complete).toBe(true);expect(index.windows.some((w:any)=>w.id==='control-room:window-1')).toBe(false);expect(index.windows.filter((w:any)=>w.shotId==='control-room').map((w:any)=>[w.start,w.end])).toEqual([[8,10],[10,12],[12,14],[14,16]]);expect(result.phrases[0].match!.start).toBe(16);
},30000);
it('cancels a deferred scene retry while preserving the other completed windows',async()=>{
 let enter!:()=>void;const entered=new Promise<void>(resolve=>enter=resolve);let failures=0;
 const f=await fixture({describe:async(_m,rows,signal)=>{const w=rows[0];if(w.id==='control-room:window-1'){if(++failures===1)throw new InvalidModelAnswerError('First attempt incomplete.');enter();return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}));}return [recoveredDescription(w)];}});
 const before=await readFile(f.audio);await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;expect((await f.sync.state('p')).studyProgress!.completed).toBe(2);await f.sync.cancel('p');expect((await finish(f.sync)).job.status).toBe('cancelled');const partial=JSON.parse(await readFile(path.join(f.folder,'semantic-study-progress.json'),'utf8'));expect((await savedStudyWindows(f.folder)).map((w:any)=>w.id)).toContain('garden:window-1');expect(await readFile(f.audio)).toEqual(before);
},30000);
it('finishes the other detailed observations when one subfragment fails and resumes only the missing one',async()=>{
 let fail=true;const calls:string[]=[];const f=await fixture({describe:async(_m,rows)=>{const w=rows[0];calls.push(w.id);if(w.id==='control-room:window-1'||fail&&w.id==='control-room:window-1:detail-0')throw new InvalidModelAnswerError('Incomplete answer.');return [recoveredDescription(w)];}});
 await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).job.status).toBe('failed');
 const partial=JSON.parse(await readFile(path.join(f.folder,'semantic-study-progress.json'),'utf8'));expect((await savedStudyWindows(f.folder)).filter((w:any)=>/:detail-\d+$/.test(w.id)).map((w:any)=>w.id)).toEqual(['control-room:window-1:detail-1','control-room:window-1:detail-2','control-room:window-1:detail-3']);
 calls.length=0;fail=false;await run(f);expect(calls.filter(id=>/:detail-\d+$/.test(id))).toEqual(['control-room:window-1:detail-0']);
},30000);
it('retains detailed observations from a 0.9.3 partial index that has no refinement markers',async()=>{
 const f=await fixture({describe:async(_m,rows)=>rows.map(w=>({...recoveredDescription(w),...(w.id==='control-room:window-1'?{kind:'unclear' as const}:{})}))});await run(f);
 const file=path.join(f.folder,'semantic-study-progress.json'),partial=JSON.parse(await readFile(file,'utf8'));delete partial.refinements;delete partial.progress;partial.windows=(await savedStudyWindows(f.folder)).filter((w:any)=>w.id!=='garden:window-1');partial.recipe=2;delete partial.journalId;await writeFile(file,JSON.stringify(partial));await rm(path.join(f.folder,'semantic-study.json'));
 const calls:string[]=[];f.model.describe=async(_m,rows)=>{const w=rows[0];calls.push(w.id);return [recoveredDescription(w)];};
 const result=await run(f),index=JSON.parse(await readFile(path.join(f.folder,'semantic-study.json'),'utf8'));
 expect(calls.filter(id=>!id.includes(':opening-'))).toEqual(['garden:window-1']);expect(index.windows.filter((w:any)=>w.shotId==='control-room')).toHaveLength(4);expect(result.coverage.studied).toBe(6);expect((await f.sync.state('p')).studyProgress).toMatchObject({completed:3,pending:0});
},30000);


it('assembles trailer ideas before dialogue using measured speech, global scene search and unchanged WAV',async()=>{
 const trailerText='En esta historia conocemos a un hombre frente a una consola y a una mujer que camina por el jardín.';
 const parts=[{text:'En esta historia conocemos a un hombre frente a una consola',visualQuery:'un hombre frente a una consola'},{text:'y a una mujer que camina por el jardín.',visualQuery:'una mujer que camina por el jardín.'}];
 const checked:string[]=[];let measured=0;
 const f=await fixture({planTrailer:async(_m,text)=>{expect(text).toBe(trailerText);return parts;},segment:async(_m,text)=>{expect(text).toBe('Ella camina por el jardín.');return [text];},match:async(_m,text,candidates)=>({id:candidates.find(c=>c.id.startsWith(text.includes('consola')?'control-room:':'garden:'))?.id??null,reason:'El contenido corresponde a la idea narrada.'}),verify:async(_m,text,w)=>{checked.push(text);return {matches:text.includes('consola')?w.start>=8&&w.end<=16:w.start>=16,kind:'story',reason:'Imagen comprobada.'};}},async input=>{
  measured++;expect(input.chunks.map(c=>c.text)).toEqual(parts.map(p=>p.text));expect(input.durationSeconds).toBe(4);
  return {schemaVersion:1,method:'whisper-cross-attention-dtw',duration:4,sampleRate:16000,language:'es',tokenCount:20,meanProbability:.9,chunks:input.chunks.map((c,i)=>({...c,start:i?1.3:.05,end:i?3.9:1.2,tokenStart:i*10,tokenEnd:(i+1)*10,meanProbability:.9}))};
 });
 const body={...f.voice.segments[0],id:'dialogue',start:4,samples:3*48000,section:'dialogue' as const};
 f.voice.segments=[{...f.voice.segments[0],id:'intro',text:trailerText,end:4,samples:4*48000,sourceStart:16,sourceEnd:24,section:'trailer'},body];
 const before=await readFile(f.audio),r=await run(f);
 expect(r.phrases.map(p=>[p.section,p.start,p.end,p.match?.start])).toEqual([['trailer',0,1.3,8],['trailer',1.3,4,16],['dialogue',4,7,16]]);
 expect(checked).toEqual([parts[0].visualQuery,parts[1].visualQuery,body.text]);expect(r.phrases[2].visualQuery).toBeUndefined();expect(measured).toBe(1);
 let reviewed=r;for(const p of r.phrases)reviewed=await f.sync.reviewPhrase('p',p.id,reviewed.revision);await f.sync.review('p',reviewed.revision);
 const overlay=await f.sync.approvedVoiceMap('p');expect(overlay.voice.segments[0].section).toBe('trailer');expect(overlay.voice.segments[0].visualBeats?.map(b=>b.visualQuery)).toEqual(parts.map(p=>p.visualQuery));
 const montage=new Montage(f.engine,f.projects,f.voices,f.sync),plan=await montage.prepareSemantic('p',{format:'youtube',resolution:'720',fit:'contain'});
 expect(plan.totalFrames).toBe(210);expect(plan.clips[0]).toMatchObject({sourceStart:8,frameStart:0,frames:39});expect(plan.clips[1]).toMatchObject({sourceStart:16,frameStart:39,frames:81});expect(plan.clips[2]).toMatchObject({sourceStart:16,frameStart:120,frames:90});
 expect(await readFile(f.audio)).toEqual(before);await run(f);expect(measured).toBe(1);
},30000);

it('uses already measured trailer beats and refuses unmeasured or foreign visual instructions',async()=>{
 const f=await fixture({planTrailer:async()=>{throw Error('Already measured beats must not be replanned.');}});
 const segment=f.voice.segments[0];segment.section='trailer';segment.visualTiming='whisper-cross-attention-dtw';segment.visualBeats=[{text:'Ella camina',visualQuery:'Ella camina',start:0,end:4,cueIds:[],shotIds:[],sourceRanges:[{start:16,end:24}]},{text:'por el jardín.',visualQuery:'el jardín.',start:4,end:7,cueIds:[],shotIds:[],sourceRanges:[{start:16,end:24}]}];
 const result=await run(f);expect(result.phrases.map(p=>[p.text,p.start,p.end])).toEqual([['Ella camina',0,4],['por el jardín.',4,7]]);
 segment.visualBeats[1].visualQuery='una nave';await f.sync.start('p',{voiceRunId:f.voice.runId});const state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(state.job.message).toContain('palabras consecutivas');expect(state.result?.revision).toBe(result.revision);
},30000);

it('does not substitute a synopsis image or drop words when automatic trailer planning fails',async()=>{
 const f=await fixture({planTrailer:async()=>[{text:'Ella camina',visualQuery:'Ella camina'}]});f.voice.segments[0].section='trailer';const before=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(state.job.message).toContain('cambió palabras');expect(state.result).toBeNull();expect(await readFile(f.audio)).toEqual(before);
});


it('checks the remaining candidates when the first three selections fail visual verification',async()=>{
 const attempted:string[]=[];
 const f=await fixture({describe:async(_m,windows)=>windows.map(w=>({id:w.id,kind:w.start<8?'credits':'story',description:w.id.startsWith('garden:')?'Una mujer camina por el jardín.':'Un hombre en una habitación.',visibleText:'',uncertainties:[]})),match:async(_m,_text,candidates)=>({id:candidates.find(c=>c.id.startsWith('wrong-'))?.id??candidates.find(c=>c.id.startsWith('garden:'))?.id??null,reason:'Candidato que todavía debe comprobarse.'}),verify:async(_m,_text,w)=>{attempted.push(w.id);return {matches:w.id.startsWith('garden:'),kind:'story',reason:'Sólo el jardín respalda la narración.'};}});
 f.a.shots=[{id:'titles',start:0,end:8},{id:'wrong-1',start:8,end:12},{id:'wrong-2',start:12,end:16},{id:'wrong-3',start:16,end:20},{id:'garden',start:20,end:24}];
 const r=await run(f);expect([...new Set(attempted.map(id=>id.replace(/:verify-\d+$/u,'')))]).toEqual(['wrong-1:window-1','wrong-2:window-1','wrong-3:window-1','garden:window-1']);expect(attempted.slice(0,-1).every(id=>id.startsWith('wrong-'))).toBe(true);expect(r.phrases[0].match).toMatchObject({windowId:'garden:window-1',start:20,end:24});
},30000);


it('keeps one coherent trailer idea instead of forcing another image from the word count',async()=>{
 const text='Una mujer camina lentamente por el jardín de la casa junto a una cerca blanca durante una tarde tranquila.';
 const f=await fixture({planTrailer:async()=>[{text,visualQuery:'Una mujer'}]});f.voice.segments[0].section='trailer';f.voice.segments[0].text=text;
 const result=await run(f);expect(result.phrases).toHaveLength(1);expect(result.phrases[0]).toMatchObject({text,visualQuery:'Una mujer',start:0,end:7,section:'trailer',match:{windowId:'garden:window-1'}});
});


it('saves every reading and releases the model after groups of ten before studying the next group',async()=>{
 let f:Awaited<ReturnType<typeof fixture>>;const checkpoints:number[]=[];
 f=await fixture({releaseBatch:async(_model,signal)=>{
  signal.throwIfAborted();const progress=JSON.parse(await readFile(path.join(f.folder,'semantic-study-progress.json'),'utf8'));
  expect(progress.recipe).toBe(3);expect(progress.windows).toBeUndefined();expect(progress.progress.batch.phase).toBe('releasing');
  const rows=await savedStudyWindows(f.folder);checkpoints.push(rows.length);expect(progress.progress.batch.saved).toBe(rows.length);
  expect((await readFile(path.join(f.folder,'semantic-study-progress.json'))).length).toBeLessThan(4096);
 }});
 f.a.shots=Array.from({length:21},(_,i)=>({id:i===20?'garden':'shot-'+i,start:i*24/21,end:(i+1)*24/21}));
 const before=await readFile(f.audio),result=await run(f);expect(checkpoints).toEqual([10,20,21]);expect(result.coverage.studied).toBe(21);expect(await readFile(f.audio)).toEqual(before);
},60000);

it('keeps a saved batch when releasing the model fails and resumes without rereading it',async()=>{
 let fail=true;const f=await fixture({releaseBatch:async()=>{if(fail)throw Error('Model release connection interrupted');}}),before=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});let state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(await savedStudyWindows(f.folder)).toHaveLength(3);expect(state.studyProgress?.completed).toBe(3);
 const calls=f.descriptions();fail=false;const result=await run(f);expect(f.descriptions()-calls).toBe(1);expect(result.phrases[0].match).toBeTruthy();expect(await readFile(f.audio)).toEqual(before);
},30000);

it('reports job progress without probing models or loading the movie analysis',async()=>{
 let enter!:()=>void;const entered=new Promise<void>(resolve=>enter=resolve);let calls=0;
 const f=await fixture({models:async()=>{calls++;return ['test-vision:3b'];},describe:async(_m,_w,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});})});
 await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;const before=calls;
 expect((await f.sync.jobState('p')).status).toBe('running');expect(calls).toBe(before);
 const old=Date.now();const clock=vi.spyOn(Date,'now').mockReturnValue(old+60000);try{expect((await f.sync.state('p')).models).toEqual(['test-vision:3b']);expect(calls).toBe(before);}finally{clock.mockRestore();}
 await f.sync.cancel('p');expect((await finish(f.sync)).job.status).toBe('cancelled');
},30000);


it('contains a non-Error provider failure in the job instead of dropping the application connection',async()=>{
 const f=await fixture({describe:async()=>{throw null;}}),before=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const state=await finish(f.sync);expect(state.job.status).toBe('failed');expect(state.job.message).toContain('avance guardado');expect(f.sync.isRunning()).toBe(false);expect(await readFile(f.audio)).toEqual(before);
 expect((await f.sync.jobState('p')).status).toBe('failed');
});


it('reopens after a process interruption and studies only the readings missing after the saved group',async()=>{
 let stop=true;const observed:string[]=[];
 const f=await fixture({releaseBatch:async()=>{if(stop)throw Error('Simulated process interruption after durable group.');}});
 const original=f.model.describe;f.model.describe=async(...args)=>{observed.push(...args[1].map(w=>w.id));return original(...args);};
 f.a.shots=Array.from({length:12},(_,i)=>({id:i===11?'garden':'part-'+i,start:i*2,end:(i+1)*2}));
 const before=await readFile(f.audio);await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).job.status).toBe('failed');expect(await savedStudyWindows(f.folder)).toHaveLength(10);
 await writeFile(path.join(f.folder,'synchronization-job.json'),JSON.stringify({status:'running',progress:30,message:'Previous process stopped.'}));
 const restarted=new Synchronization(f.engine,f.projects,{state:async()=>({job:{status:'completed'},result:f.a})} as unknown as Analysis,f.voices,f.model);
 expect((await restarted.state('p')).job.status).toBe('interrupted');observed.length=0;stop=false;f.sync=restarted;
 const result=await run(f);expect(observed.filter(id=>!id.includes(':opening-'))).toEqual(['part-10:window-1','garden:window-1']);expect(result.coverage.studied).toBe(12);expect(await readFile(f.audio)).toEqual(before);
},60000);

it('keeps active progress responsive when project and voice reads become unavailable during inference',async()=>{
 let enter!:()=>void;const entered=new Promise<void>(resolve=>enter=resolve);
 const f=await fixture({describe:async(_m,_w,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});})});
 await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;
 const disk=vi.spyOn(f.projects,'get').mockImplementation(async()=>{throw Error('Project storage busy');});
 const voices=vi.spyOn(f.voices,'state').mockImplementation(async()=>{throw Error('Voice storage busy');});
 try{
  const state=await f.sync.state('p');expect(state.job.status).toBe('running');expect(state.voiceRunId).toBe(f.voice.runId);expect(state.studyProgress?.batch).toMatchObject({size:10,phase:'reading'});
  expect((await f.sync.jobState('p')).status).toBe('running');expect(disk).not.toHaveBeenCalled();expect(voices).not.toHaveBeenCalled();
 }finally{disk.mockRestore();voices.mockRestore();await f.sync.cancel('p');expect((await finish(f.sync)).job.status).toBe('cancelled');}
});

it('retains the visual rejection reason without accepting an unrelated image',async()=>{
 const f=await fixture({verify:async()=>({matches:false,kind:'story',reason:'La imagen no muestra la acción narrada.'})});const r=await run(f);expect(r.phrases[0].match).toBeNull();expect(r.phrases[0].reason).toContain('La imagen no muestra la acción narrada.');
});

it('checks remaining images when text retrieval abstains and accepts only independently verified content',async()=>{
 const seen:number[]=[];const f=await fixture({match:async()=>({id:null,reason:'La descripción textual no basta.'}),verify:async(_m,_t,w)=>{seen.push(w.start);return {matches:w.start>=16,kind:'story',reason:w.start>=16?'Se observa la acción en el jardín.':'La imagen no muestra esa acción.'};}});const r=await run(f);expect(seen.length).toBeGreaterThan(0);expect(r.phrases[0].match).toMatchObject({windowId:'garden:window-1',verification:'model'});
});

it('reverifies matches made under an older evidence policy while preserving the WAV',async()=>{
 const f=await fixture();const initial=await run(f),seen=await f.sync.reviewPhrase('p',initial.phrases[0].id,initial.revision);await f.sync.review('p',seen.revision);const count=f.verifications(),before=await readFile(f.audio),file=path.join(f.folder,'synchronization.json');const result=JSON.parse(await readFile(file,'utf8'));result.evidencePolicy='legacy';await writeFile(file,JSON.stringify(result));expect((await f.sync.state('p')).stale).toBe(true);await expect(f.sync.approvedVoiceMap('p')).rejects.toThrow();await run(f);expect(f.verifications()).toBeGreaterThan(count);expect(await readFile(f.audio)).toEqual(before);
});

it('uses only an independently verified shorter crop when broader images are inconclusive, preserving speech and review',async()=>{
 const seen:{start:number;end:number;text:string}[]=[];
 const f=await fixture({verify:async(_m,text,w)=>{seen.push({start:w.start,end:w.end,text});return {matches:w.start>=16&&w.end-w.start<=2.01,kind:'story',reason:w.end-w.start<=2.01?'La acción se confirma en este intervalo.':'Las muestras amplias no permiten confirmarla.'};}});
 const wav=await readFile(f.audio),r=await run(f),p=r.phrases[0];
 expect(seen.some(w=>w.end-w.start>2.1)).toBe(true);expect(seen.every(w=>w.text===p.text)).toBe(true);
 expect(p.match).toMatchObject({start:18,end:20,verification:'model'});expect(p.reviewed).toBe(false);expect(p.checks?.at(-1)).toMatchObject({start:18,end:20,accepted:true});
 await expect(f.sync.approvedVoiceMap('p')).rejects.toThrow();const reviewed=await f.sync.reviewPhrase('p',p.id,r.revision);await f.sync.review('p',reviewed.revision);
 const map=await f.sync.approvedVoiceMap('p');expect(map.voice.segments[0].visualBeats?.[0]).toMatchObject({start:0,end:7,sourceRanges:[{start:18,end:20}],holdLastFrame:true});expect(await readFile(f.audio)).toEqual(wav);
});
it('keeps a phrase unmatched when neither the full crop nor its bounded shorter retry verifies',async()=>{
 const seen:number[]=[];const f=await fixture({verify:async(_m,_t,w)=>{seen.push(w.end-w.start);return {matches:false,kind:'story',reason:'No muestra la acción.'};}});
 const r=await run(f),p=r.phrases[0];expect(p.match).toBeNull();expect(seen).toContain(2);expect(seen.length).toBeLessThanOrEqual(6);expect(p.checks?.every(c=>!c.accepted)).toBe(true);expect(new Set(p.checks?.map(c=>c.windowId)).size).toBe(2);
});
it.each([true,false])('rechecks a pending trailer claim on a later dialogue crop without copying its approval (%s)',async(permitTrailer)=>{
 const intro='Aquí aparece una mujer en el jardín.',query='una mujer en el jardín.',seen:{text:string;length:number}[]=[];
 const f=await fixture({planTrailer:async()=>[{text:intro,visualQuery:query}],verify:async(_m,text,w)=>{const length=w.end-w.start;seen.push({text,length});return {matches:w.start>=16&&Math.abs(length-3)<.001&&(text!==query||permitTrailer),kind:'story',reason:'Evaluación independiente de esta frase y este recorte.'};}});
 const body={...f.voice.segments[0],id:'body',start:4,end:7,samples:3*48000,section:'dialogue' as const};
 f.voice.segments=[{...f.voice.segments[0],id:'intro',text:intro,start:0,end:4,samples:4*48000,section:'trailer'},body];
 const wav=await readFile(f.audio),r=await run(f);expect(r.phrases[1].match).toMatchObject({start:16,end:19,verification:'model'});
 expect(seen.some(c=>c.text===query&&Math.abs(c.length-3)<.001)).toBe(true);
 if(permitTrailer)expect(r.phrases[0].match).toMatchObject({start:16,end:19,verification:'model'});else expect(r.phrases[0].match).toBeNull();
 expect(r.phrases.every(p=>!p.reviewed)).toBe(true);expect(await readFile(f.audio)).toEqual(wav);
});
it('reports frame preparation failures with a saved count and resumes only missing observations',async()=>{
 const f=await fixture(),before=await readFile(f.audio),samples=(f.sync as any).samples.bind(f.sync);
 let fail=true;const sampleSpy=vi.spyOn(f.sync as any,'samples').mockImplementation(async(...args:any[])=>{if(fail&&args[1].id==='control-room:window-1')throw Error('[mjpeg] ff_frame_thread_encoder_init failed');return samples(...args);});
 await f.sync.start('p',{voiceRunId:f.voice.runId});const failed=await finish(f.sync);expect(failed.job.status).toBe('failed');expect(failed.studyProgress).toMatchObject({completed:1,pending:2,current:{start:8,end:16,stage:'images'}});expect(failed.studyProgress?.current?.startedAt).toBeTruthy();expect(failed.studyProgress?.lastSavedAt).toBeTruthy();
 const oldDescribe=f.model.describe,seen:string[]=[];f.model.describe=async(...args)=>{seen.push(...args[1].map(w=>w.id));return oldDescribe(...args);};fail=false;
 const r=await run(f);expect(seen).not.toContain('titles:window-1');expect(r.coverage.studied).toBe(3);expect(await readFile(f.audio)).toEqual(before);sampleSpy.mockRestore();
});
it('changes resumed missing readings to individual frames and saves them without rereading the existing study or WAV',async()=>{
 const f=await fixture(),wav=await readFile(f.audio),normal=f.model.describe;let stop=true;
 f.model.describe=async(...args)=>{if(stop&&args[1][0].start>=8)throw Error('Interrupted before another valid observation.');return normal(...args);};
 await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).studyProgress?.completed).toBe(1);stop=false;
 const {OllamaSemanticModel}=await import('../server/src/semantic-model');const seen:number[]=[];
 const adapter=new OllamaSemanticModel(async(endpoint,body:any)=>{if(endpoint==='show')return {capabilities:['vision']};const user=body.messages[1];expect(user.content).toContain('Describe SOLO');expect(user.images).toHaveLength(1);const data=JSON.parse(user.content.split('\n').at(-1));seen.push(data.time);return {done:true,done_reason:'stop',message:{content:JSON.stringify({windows:[{id:data.id,kind:'story',description:data.time>=16?'Una mujer en el jardín.':'Un hombre frente a una consola.',visibleText:'',uncertainties:[]}]})}};});
 f.model.describe=async(...args)=>args[1][0].readIndividually?adapter.describe(...args):normal(...args);
 const r=await run(f);expect(r.coverage.studied).toBe(3);expect(seen).toHaveLength(6);expect(seen.every(t=>t>=8)).toBe(true);expect(await readFile(f.audio)).toEqual(wav);expect((await f.sync.state('p')).studyProgress?.activity).toMatchObject({saved:2,rejected:0});
});
it('bounds consecutive no-save failures and preserves every prior observation for recovery',async()=>{
 let broken=true;const f=await fixture({describe:async(_m,rows)=>{if(broken&&rows[0].start>=14)throw new InvalidModelAnswerError('Controlled invalid visual JSON.');return rows.map(w=>({id:w.id,kind:w.start<8?'credits':'story',description:'Una escena de la película.',visibleText:'',uncertainties:[]}));}});
 f.a.shots=Array.from({length:12},(_,i)=>({id:'part-'+i,start:i*2,end:(i+1)*2}));vi.spyOn(f.sync as any,'samples').mockImplementation(async(_id:any,w:any)=>({...w,images:['a','b','c']}));const wav=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const failed=await finish(f.sync);expect(failed.job.status).toBe('failed');expect(failed.job.message).toContain('cinco lecturas seguidas');expect(failed.studyProgress).toMatchObject({completed:7,pending:5,activity:{attempted:12,saved:7,rejected:5,lastIssue:{reason:'Controlled invalid visual JSON.'}}});expect(await savedStudyWindows(f.folder)).toHaveLength(7);
 broken=false;const r=await run(f);expect(r.coverage.studied).toBe(12);expect(await readFile(f.audio)).toEqual(wav);expect((await f.sync.state('p')).studyProgress?.activity).toMatchObject({attempted:5,saved:5,rejected:0});
});

it.each([false,true])('acknowledges slow prerequisite checks as a visible cancellable job before any frame is studied (cancel=%s)',async(cancel)=>{
 let enter!:()=>void,release!:()=>void;const entered=new Promise<void>(r=>{enter=r;}),gate=new Promise<void>(r=>{release=r;});
 const f=await fixture({assertReady:async(_m,signal)=>{enter();await gate;signal.throwIfAborted();}}),wav=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});await entered;const pending=await f.sync.state('p');expect(pending.job.status).toBe('running');expect(pending.job.message).toContain('Comprobando el observador');expect(f.descriptions()).toBe(0);
 if(cancel)await f.sync.cancel('p');release();const ended=await finish(f.sync);expect(ended.job.status).toBe(cancel?'cancelled':'completed');expect(await readFile(f.audio)).toEqual(wav);if(cancel)expect(f.descriptions()).toBe(0);else expect(f.descriptions()).toBeGreaterThan(0);
});
it('resumes an interrupted phrase after fully checked negatives rather than repeating its first candidates',async()=>{
 let fail=true;const seen:string[]=[];const f=await fixture({match:async(_m,_t,rows)=>({id:rows.find(w=>w.id.startsWith('wrong-1'))?.id??rows.find(w=>w.id.startsWith('wrong-2'))?.id??rows[0].id,reason:'Debe comprobarse.'}),verify:async(_m,_t,w)=>{seen.push(w.id);if(fail&&w.id.startsWith('wrong-2'))throw Error('Interrupted during candidate verification');return {matches:w.id.startsWith('garden:'),kind:'story',reason:'Comprobación de imagen.'};}});
 f.a.shots=[{id:'titles',start:0,end:8},{id:'wrong-1',start:8,end:12},{id:'wrong-2',start:12,end:16},{id:'wrong-3',start:16,end:20},{id:'garden',start:20,end:24}];const wav=await readFile(f.audio);
 await f.sync.start('p',{voiceRunId:f.voice.runId});const stopped=await finish(f.sync);expect(stopped.job.status).toBe('failed');expect(stopped.searchProgress).toMatchObject({phrase:1,checked:1,total:4});const first=seen.length;fail=false;f.sync=new Synchronization(f.engine,f.projects,{state:async()=>({job:{status:'completed'},result:f.a})} as unknown as Analysis,f.voices,f.model);
 const r=await run(f);expect(seen.slice(first).some(id=>id.startsWith('wrong-1'))).toBe(false);expect(seen.slice(first).some(id=>id.startsWith('wrong-2'))).toBe(true);expect(r.phrases[0].match?.windowId).toBe('garden:window-1');expect(await readFile(f.audio)).toEqual(wav);
});
it('reuses a verified phrase from interrupted progress without rechecking it or regenerating its voice',async()=>{
 let fail=true;const seen:string[]=[];const f=await fixture({match:async(_m,text,rows)=>({id:rows.find(w=>w.id.startsWith(text.includes('consola')?'control-room:':'garden:'))?.id??null,reason:'Por verificar.'}),verify:async(_m,text,w)=>{seen.push(text);if(fail&&text.includes('consola'))throw Error('Stopped on second phrase');return {matches:text.includes('consola')?w.start>=8&&w.end<=16:w.start>=16,kind:'story',reason:'Imagen verificada.'};}});
 const first={...f.voice.segments[0],end:3,samples:3*48000},second={...f.voice.segments[0],id:'two',text:'Él mira una consola.',start:3,samples:4*48000};f.voice.segments=[first,second];const wav=await readFile(f.audio);await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).job.status).toBe('failed');const partial=JSON.parse(await readFile(path.join(f.folder,'synchronization-progress.json'),'utf8'));expect(partial.phrases[0].match).not.toBeNull();seen.length=0;fail=false;const result=await run(f);expect(seen.every(text=>text.includes('consola'))).toBe(true);expect(result.phrases[0].match).toEqual(partial.phrases[0].match);expect(result.phrases.every(p=>p.match&&!p.reviewed)).toBe(true);expect(await readFile(f.audio)).toEqual(wav);
});
it('falls back to independent images when the text selector returns an invalid answer',async()=>{
 const f=await fixture({match:async()=>{throw new InvalidModelAnswerError('Truncated selection JSON');}});const result=await run(f);expect(result.phrases[0].match).toMatchObject({windowId:'garden:window-1',verification:'model'});expect(f.verifications()).toBeGreaterThan(0);
});
it('does not cache malformed visual replies as negative evidence',async()=>{
 let fail=true,calls=0;const f=await fixture({verify:async(_m,_t,w)=>{calls++;if(fail)throw new InvalidModelAnswerError('Unreadable image reply');return {matches:w.start>=16,kind:'story',reason:'Verificado con imágenes.'};}});const initial=await run(f);expect(initial.phrases[0].match).toBeNull();const before=calls;fail=false;const recovered=await run(f);expect(calls).toBeGreaterThan(before);expect(recovered.phrases[0].match?.verification).toBe('model');
});
it.each(['OLLAMA_TIMEOUT','OLLAMA_HTTP_500'])('can use independently verified images when only text selection fails (%s)',async code=>{
 const {OllamaHttpError}=await import('../server/src/ollama-http');const f=await fixture({match:async()=>{throw new OllamaHttpError('Text selection unavailable',code);}});expect((await run(f)).phrases[0].match).toMatchObject({windowId:'garden:window-1',verification:'model'});
});
