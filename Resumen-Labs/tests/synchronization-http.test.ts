import {afterEach,expect,it} from 'vitest';
import request from 'supertest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import {fingerprint} from '../server/src/story';
import {workflowAccess} from '../shared/src/workflow';
import type {SemanticModel} from '../server/src/semantic-model';
import type {VoiceResult} from '../server/src/voices';
import type {AnalysisResult} from '../shared/src/types';
const cleanups:(()=>Promise<void>)[]=[];
afterEach(async()=>{for(const cleanup of cleanups.splice(0))await cleanup();});
async function fixture(overrides:Partial<SemanticModel>={}){
 const dir=await mkdtemp(path.join(os.tmpdir(),'semantic-http-')),source=path.join(dir,'source.mp4');
 execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=160x90:r=30:d=8','-f','lavfi','-i','color=c=red:s=160x90:r=30:d=8','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-c:v','libx264',source]);
 const model:SemanticModel={models:async()=>['test-vision:3b'],describe:async(_m,windows)=>windows.map(w=>({id:w.id,kind:w.start<4?'credits':'story',description:w.start<4?'Presentación de autores.':w.start<8?'Una sala de control.':'Una mujer cruza el jardín.',visibleText:'',uncertainties:[]})),match:async(_m,_t,c)=>({id:c.find(w=>w.description.includes('jardín'))?.id??null,reason:'El jardín aparece en la imagen seleccionada.'}),verify:async(_m,_t,w)=>({matches:w.start>=8,kind:w.start<4?'credits':'story',reason:'La acción aparece en este fragmento.'}),...overrides};
 const engine=new Engine(path.join(dir,'data')),app=createApp(engine,{synchronizationModel:model});cleanups.push(async()=>{app.locals.stopAnalysis();await rm(dir,{recursive:true,force:true});});
 const bytes=await readFile(source),imported=await request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name','movie.mp4').set('X-File-Size',String(bytes.length)).send(bytes);expect(imported.status).toBe(201);
 const id=imported.body.id,base='/api/projects/'+id,folder=path.join(engine.directory,'projects',id),a:AnalysisResult={schemaVersion:1,projectId:id,createdAt:'today',options:{dialogue:true,audioIndex:null,language:'es',threshold:.3},shots:[{id:'intro',start:0,end:4},{id:'room',start:4,end:8},{id:'garden',start:8,end:16}],transcript:[{id:'cue',start:1,end:3,text:'Una mujer cruza el jardín.',words:[],language:'es'}],dialogueStatus:'done'};
 await writeFile(path.join(folder,'analysis.json'),JSON.stringify(a));const draft={version:1,projectId:id,analysisHash:fingerprint(a),baseRevision:null,segments:[{cueIds:['cue'],shotIds:[],turns:[{speaker:'rex',kind:'story',intent:'neutral',action:'talk',text:'Una mujer cruza el jardín.'}]}]};
 const inserted=await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(JSON.stringify(draft));expect(inserted.status,inserted.text).toBe(200);const approved=await request(app).post(base+'/script/review').send({revision:inserted.body.revision});expect(approved.status).toBe(200);const s=approved.body.segments[0],t=s.turns[0],runId=randomUUID();
 const audio=path.join(folder,'voice-'+runId+'.wav');execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=3:sample_rate=48000','-ac','1','-c:a','pcm_s16le',audio]);
 const voice:VoiceResult={version:1,projectId:id,runId,scriptRevision:approved.body.revision,createdAt:'today',duration:3,options:{revision:approved.body.revision,voice:'test~0',speed:1,overrides:[]},reused:0,segments:[{id:s.id+':'+t.id,parentId:s.id,speaker:'burro',kind:'story',text:t.text,voice:'test~0',start:0,end:3,sourceStart:1,sourceEnd:3,cacheKey:'x',samples:144000}]};await writeFile(path.join(folder,'voice.json'),JSON.stringify(voice));
 return {app,base,folder,voice,audio};
}
async function waitFor(app:ReturnType<typeof createApp>,url:string){for(let i=0;i<1000;i++){const response=await request(app).get(url);expect(response.status,response.text).toBe(200);if(response.body.job.status!=='running')return response.body;await new Promise(r=>setTimeout(r,10));}throw Error('timeout');}
it('the app uses a new content study for existing narration and exports the matched image instead of opening titles',async()=>{
 const f=await fixture(),audio=await readFile(f.audio);let p=(await request(f.app).get(f.base+'/workflow')).body;expect(workflowAccess(p).nextStep).toBe(6);
 expect((await request(f.app).post(f.base+'/montage/prepare-semantic').send({format:'youtube',resolution:'720',fit:'contain'})).status).toBe(409);
 expect((await request(f.app).post(f.base+'/synchronization').send({voiceRunId:f.voice.runId})).status).toBe(202);let state=await waitFor(f.app,f.base+'/synchronization');expect(state.job.status,state.job.message).toBe('completed');let result=state.result;expect(result.phrases[0].match).toMatchObject({start:8,end:11});
 expect((await request(f.app).post(f.base+'/synchronization/review').send({revision:result.revision})).status).toBe(409);
 let response=await request(f.app).post(f.base+'/synchronization/phrases/'+encodeURIComponent(result.phrases[0].id)+'/review').send({revision:result.revision});expect(response.status,response.text).toBe(200);result=response.body;
 response=await request(f.app).post(f.base+'/synchronization/review').send({revision:result.revision});expect(response.status,response.text).toBe(200);
 response=await request(f.app).post(f.base+'/montage/prepare-semantic').send({format:'youtube',resolution:'720',fit:'contain'});expect(response.status,response.text).toBe(200);let plan=response.body;expect(plan.synchronization).toBe('semantic');expect(plan.clips.every((c:any)=>c.sourceStart>=8)).toBe(true);
 response=await request(f.app).post(f.base+'/montage/review').send({revision:plan.revision});expect(response.status).toBe(200);plan=response.body;
 response=await request(f.app).post(f.base+'/montage/render').send({revision:plan.revision});expect(response.status,response.text).toBe(202);
 // Do not let a new expensive study invalidate a render already in flight.
 const competing=await request(f.app).post(f.base+'/synchronization').send({voiceRunId:f.voice.runId});expect(competing.status,competing.text).toBe(409);
 state=await waitFor(f.app,f.base+'/montage');expect(state.job.status,state.job.message).toBe('completed');expect(state.contentSynchronized).toBe(true);const output=path.join(f.folder,'montage-'+state.result.runId+'.mp4');const rgb=execFileSync('ffmpeg',['-v','error','-ss','0.5','-i',output,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);expect(rgb[0]).toBeGreaterThan(200);expect(rgb[2]).toBeLessThan(40);expect(await readFile(f.audio)).toEqual(audio);
 p=(await request(f.app).get(f.base+'/workflow')).body;expect(workflowAccess(p).nextStep).toBe(7);expect(p.montage.ready).toBe(true);
},30000);
it('busy study blocks changes, permits cancellation and keeps current voice and source evidence',async()=>{
 let enter!:()=>void;const entered=new Promise<void>(r=>enter=r);const f=await fixture({describe:async(_m,_w,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});})});expect((await request(f.app).post(f.base+'/synchronization').send({voiceRunId:f.voice.runId})).status).toBe(202);await entered;const mutation=await request(f.app).patch(f.base+'/analysis/lines/cue').send({text:'Incorrect replacement'});expect(mutation.status).toBe(409);const progress=(await request(f.app).get(f.base+'/workflow')).body;expect(progress.jobs.some((j:any)=>j.step===6&&j.cancelPath.endsWith('/synchronization/cancel'))).toBe(true);expect((await request(f.app).post(f.base+'/synchronization/cancel').send({})).status).toBe(200);expect((await waitFor(f.app,f.base+'/synchronization')).job.status).toBe('cancelled');expect(JSON.parse(await readFile(path.join(f.folder,'analysis.json'),'utf8')).transcript[0].text).toBe('Una mujer cruza el jardín.');expect((await request(f.app).get(f.base+'/voice')).body.result.runId).toBe(f.voice.runId);
});
it('a previously finished approximate movie is kept but resumes at synchronization instead of presenting it as corrected',async()=>{
 const f=await fixture(),planRevision=randomUUID(),runId=randomUUID();await writeFile(path.join(f.folder,'montage-plan.json'),JSON.stringify({version:1,revision:planRevision,voiceRunId:f.voice.runId,createdAt:'today',reviewedAt:'today',settings:{format:'youtube',resolution:'720',fit:'contain'},clips:[],duration:3,totalFrames:90}));await writeFile(path.join(f.folder,'montage-result.json'),JSON.stringify({runId,planRevision,voiceRunId:f.voice.runId,duration:3,width:1280,height:720,createdAt:'today'}));const progress=(await request(f.app).get(f.base+'/workflow')).body;expect(progress.montage.exists).toBe(true);expect(progress.montage.ready).toBe(false);expect(workflowAccess(progress).nextStep).toBe(6);expect(JSON.parse(await readFile(path.join(f.folder,'montage-result.json'),'utf8')).runId).toBe(runId);
});
