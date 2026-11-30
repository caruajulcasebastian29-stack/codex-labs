import {afterEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,readdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {Synchronization,SEARCH_LIMITS} from '../server/src/synchronization';
import {OllamaHttpError,engineDiagnostic} from '../server/src/ollama-http';
import {Engine} from '../server/src/engine';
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
async function finish(sync:Synchronization){for(let i=0;i<1500;i++){const state=await sync.state('p');if(state.job.status!=='running')return state;await new Promise(r=>setTimeout(r,10));}throw Error('timeout');}
async function run(f:Awaited<ReturnType<typeof fixture>>,options={}){await f.sync.start('p',{voiceRunId:f.voice.runId,...options});const state=await finish(f.sync);expect(state.job.status,state.job.message).toBe('completed');return state.result!;}

const defaults={...SEARCH_LIMITS};
afterEach(()=>{Object.assign(SEARCH_LIMITS,defaults);});
const engineCrash=()=>new OllamaHttpError('El motor local no pudo responder (HTTP 500: el proceso del modelo visual se cerró).','OLLAMA_HTTP_500');

it('checks only the best-ranked scenes for a phrase and leaves it pending instead of scanning the whole movie',async()=>{
 SEARCH_LIMITS.candidates=5;const verified=new Set<string>();
 const f=await fixture({match:async()=>({id:null,reason:'Ningún candidato muestra la acción.'}),verify:async(_m,_t,w)=>{verified.add(w.id.replace(/:verify-\d+$/u,''));return {matches:false,kind:'story',reason:'No muestra a la mujer en el jardín.'};}});
 f.a.shots=[{id:'titles',start:0,end:8},...Array.from({length:16},(_,n)=>({id:`room-${n+1}`,start:8+n,end:9+n}))];
 const r=await run(f);
 expect(verified.size).toBe(5);expect(r.phrases[0].match).toBeNull();expect(r.phrases[0].reason).toContain('5 escenas más probables');
 expect(r.phrases[0].reason).toContain('de 16');
},30000);

it('keeps negatives saved by an older unlimited search valid and does not recheck them',async()=>{
 SEARCH_LIMITS.candidates=3;let calls=0,crash=true;
 const f=await fixture({match:async()=>({id:null,reason:'Sin selección.'}),verify:async(_m,_t,w)=>{calls++;if(crash&&calls>4)throw Error('Simulated stop');return {matches:false,kind:'story',reason:'No coincide.'};}});
 f.a.shots=[{id:'titles',start:0,end:8},...Array.from({length:16},(_,n)=>({id:`room-${n+1}`,start:8+n,end:9+n}))];
 SEARCH_LIMITS.candidates=50;await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).job.status).toBe('failed');
 // The old run checked more than the new shortlist before stopping.
 SEARCH_LIMITS.candidates=3;crash=false;const before=calls;const r=await run(f);
 expect(calls).toBe(before);expect(r.phrases[0].match).toBeNull();
},30000);

it('releases the model and retries a check once after an engine crash (HTTP 500), then finds the image',async()=>{
 SEARCH_LIMITS.retryDelayMs=1;let crashes=0,releases=0;
 const f=await fixture({releaseBatch:async()=>{releases++;},verify:async(_m,_t,w)=>{if(w.start>=16&&crashes<1){crashes++;throw engineCrash();}return {matches:w.start>=16,kind:'story',reason:'La mujer camina por el jardín.'};}});
 const r=await run(f);expect(crashes).toBe(1);expect(releases).toBeGreaterThan(0);expect(r.phrases[0].match).toMatchObject({windowId:'garden:window-1',verification:'model'});
},30000);

it('skips a candidate lost to engine crashes without caching it as a negative and continues with the next one',async()=>{
 SEARCH_LIMITS.retryDelayMs=1;const seen:string[]=[];
 const f=await fixture({match:async(_m,_t,rows)=>({id:rows.find(w=>w.id.startsWith('broken'))?.id??rows.find(w=>w.id.startsWith('garden'))?.id??null,reason:'Por comprobar.'}),describe:async(_m,windows)=>windows.map(w=>({id:w.id,kind:w.start<8?'credits':'story',description:'Una mujer camina por el jardín.',visibleText:'',uncertainties:[]})),verify:async(_m,_t,w)=>{seen.push(w.id);if(w.id.startsWith('broken'))throw engineCrash();return {matches:w.id.startsWith('garden'),kind:'story',reason:'Verificado.'};}});
 f.a.shots=[{id:'titles',start:0,end:8},{id:'broken',start:8,end:16},{id:'garden',start:16,end:24}];
 const r=await run(f);expect(r.phrases[0].match?.windowId).toBe('garden:window-1');expect(seen.filter(id=>id.startsWith('broken')).length).toBe(2);
 const memo=await readdir(path.join(f.folder,'synchronization-search')).catch(()=>[] as string[]);const negatives=await Promise.all(memo.map(name=>readFile(path.join(f.folder,'synchronization-search',name),'utf8')));
 expect(negatives.join('')).not.toContain('broken');
},30000);

it('stops safely with a clear message when the engine keeps failing, and keeps every saved result',async()=>{
 SEARCH_LIMITS.retryDelayMs=1;SEARCH_LIMITS.maxEngineFailures=2;
 const f=await fixture({match:async()=>({id:null,reason:'Sin selección.'}),verify:async()=>{throw engineCrash();}});
 f.a.shots=[{id:'titles',start:0,end:8},...Array.from({length:8},(_,n)=>({id:`room-${n+1}`,start:8+2*n,end:10+2*n}))];
 await f.sync.start('p',{voiceRunId:f.voice.runId});const s=await finish(f.sync);
 expect(s.job.status).toBe('failed');expect(s.job.message).toContain('falló 2 veces seguidas');expect(s.job.message).toContain('se cerró');expect(s.job.message).toContain('Retomar');
 expect(s.studyProgress?.pending).toBe(0);
},30000);

it('splits a long script into two saved parts, pausing after the first half and reusing it in the second',async()=>{
 SEARCH_LIMITS.splitMinPhrases=2;const seen:string[]=[];
 const f=await fixture({match:async(_m,text,rows)=>({id:rows.find(w=>w.id.startsWith(text.includes('consola')?'control-room:':'garden:'))?.id??null,reason:'Por verificar.'}),verify:async(_m,text,w)=>{seen.push(text);return {matches:text.includes('consola')?w.start>=8&&w.end<=16:w.start>=16,kind:'story',reason:'Imagen verificada.'};}});
 const first={...f.voice.segments[0],end:3,samples:3*48000},second={...f.voice.segments[0],id:'two',text:'Él mira una consola.',start:3,samples:4*48000};f.voice.segments=[first,second];
 await f.sync.start('p',{voiceRunId:f.voice.runId});const paused=await finish(f.sync);
 expect(paused.job.status).toBe('paused');expect(paused.job.message).toContain('Parte 1 de 2');expect(paused.result).toBeNull();
 expect(seen.every(text=>!text.includes('consola'))).toBe(true);expect(paused.searchProgress?.part).toMatchObject({number:1,total:2,from:1,to:1});
 seen.length=0;const r=await run(f);
 expect(seen.every(text=>text.includes('consola'))).toBe(true);expect(r.phrases.every(p=>p.match)).toBe(true);
 // After both parts a new run starts again from part one.
 await f.sync.start('p',{voiceRunId:f.voice.runId});expect((await finish(f.sync)).job.status).toBe('paused');
},40000);

it('unloads the vision model periodically while searching, not only during the study',async()=>{
 SEARCH_LIMITS.releaseEvery=1;let releases=0;
 const f=await fixture({releaseBatch:async()=>{releases++;},match:async()=>({id:null,reason:'Sin selección.'}),verify:async()=>({matches:false,kind:'story',reason:'No coincide.'})});
 f.a.shots=[{id:'titles',start:0,end:8},{id:'room-1',start:8,end:12},{id:'room-2',start:12,end:16},{id:'room-3',start:16,end:20},{id:'room-4',start:20,end:24}];
 const r=await run(f);expect(r.phrases[0].match).toBeNull();
 // One release after the study batch, then one before each further image check.
 expect(releases).toBeGreaterThanOrEqual(4);
},30000);

it('explains Ollama engine errors from its JSON error field only, in plain language',()=>{
 expect(engineDiagnostic(Buffer.from(JSON.stringify({error:'llama runner process has terminated: exit status 0xc0000409'})))).toContain('se cerró');
 expect(engineDiagnostic(Buffer.from('{"error":"model requires more system memory (9.1 GiB) than is available (6.0 GiB)"}'))).toContain('faltó memoria');
 expect(engineDiagnostic(Buffer.from('secret prompt and model response'))).toBe('');
 expect(engineDiagnostic(Buffer.from('{"message":"secret"}'))).toBe('');
});
