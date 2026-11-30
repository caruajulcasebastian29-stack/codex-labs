import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import {fingerprint} from '../server/src/story';
import {workflowAccess,type WorkflowProgress} from '../shared/src/workflow';
import {recommendedVoiceCast} from '../shared/src/voice-catalog';
import type {AnalysisResult} from '../shared/src/types';

function progress():WorkflowProgress{return {projectId:'p',analysis:{count:0,revision:null,ready:false},script:{exists:false,reviewed:false,stale:false,revision:null},audio:{exists:false,ready:false,stale:false},montage:{exists:false,ready:false,stale:false,download:null},avatars:{exists:false,ready:false,stale:false,download:null},jobs:[]};}
it('unlocks only the stages whose current prerequisites are actually complete',()=>{
 const p=progress();expect(workflowAccess(p).available).toEqual([true,true,false,false,false,false,false]);expect(workflowAccess(p).nextStep).toBe(2);
 p.analysis={count:1350,revision:'a',ready:true};expect(workflowAccess(p).nextStep).toBe(3);
 p.script={exists:true,reviewed:false,stale:false,revision:'s'};expect(workflowAccess(p).nextStep).toBe(4);expect(workflowAccess(p).available[4]).toBe(false);
 p.script.reviewed=true;expect(workflowAccess(p).nextStep).toBe(5);
 p.audio.ready=true;p.audio.exists=true;expect(workflowAccess(p).nextStep).toBe(6);
 p.montage.ready=true;p.montage.exists=true;expect(workflowAccess(p).nextStep).toBe(7);
 p.avatars.ready=true;expect(workflowAccess(p).complete).toEqual([true,true,true,true,true,true,true]);
 p.script.stale=true;expect(workflowAccess(p).available.slice(4)).toEqual([false,false,false]);
 p.script.stale=false;p.analysis.ready=false;expect(workflowAccess(p).nextStep).toBe(2);expect(workflowAccess(p).complete.slice(1)).toEqual([false,false,false,false,false,false]);
});
it('recommends the curated distinct voices instead of whichever model appears first',()=>{
 expect(recommendedVoiceCast([{id:'unknown~0'},{id:'es_ES-sharvard-medium~0'},{id:'es_MX-claude-high~0'},{id:'es_ES-davefx-medium~0'}])).toEqual({gato:'es_ES-davefx-medium~0',burro:'es_MX-claude-high~0'});
 expect(recommendedVoiceCast([{id:'es_MX-claude-high~0'},{id:'es_ES-sharvard-medium~0'}])).toEqual({gato:'es_ES-sharvard-medium~0',burro:'es_MX-claude-high~0'});
 expect(recommendedVoiceCast([{id:'unknown~0'},{id:'es_ES-sharvard-medium~0'},{id:'es_ES-davefx-medium~0'}])).toEqual({gato:'es_ES-davefx-medium~0',burro:'es_ES-sharvard-medium~0'});
 expect(recommendedVoiceCast([{id:'one'}])).toEqual({gato:'one',burro:''});
 expect(recommendedVoiceCast([])).toEqual({gato:'',burro:''});
});
let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'resumen-guided-workflow-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
it('resumes existing evidence, hides finished legacy messages and invalidates downstream steps after a source edit',async()=>{
 const file=path.join(directory,'source.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=32x32:d=2:r=1','-c:v','libx264',file]);
 const bytes=await readFile(file),engine=new Engine(path.join(directory,'data')),app=createApp(engine);
 const imported=await request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name','prueba.mp4').set('X-File-Size',String(bytes.length)).send(bytes);expect(imported.status).toBe(201);
 const id=imported.body.id,base='/api/projects/'+id,folder=path.join(engine.directory,'projects',id);
 let p=(await request(app).get(base+'/workflow')).body;expect(workflowAccess(p).nextStep).toBe(2);expect(p.jobs).toEqual([]);
 const a:AnalysisResult={schemaVersion:1,projectId:id,createdAt:'today',options:{dialogue:true,audioIndex:null,language:'es',threshold:.3},shots:[{id:'shot',start:0,end:2}],transcript:[{id:'cue',start:0,end:1,text:'La llave está aquí.',words:[],language:'es'}],dialogueStatus:'done'};
 await writeFile(path.join(folder,'analysis.json'),JSON.stringify(a));
 await writeFile(path.join(folder,'analysis-job.json'),JSON.stringify({status:'completed',phase:'done',progress:100,message:'LEGACY 0.8.1 OLD COMPLETION',updatedAt:new Date().toISOString()}));
 p=(await request(app).get(base+'/workflow')).body;expect(p.analysis.count).toBe(1);expect(workflowAccess(p).nextStep).toBe(3);expect(JSON.stringify(p)).not.toContain('LEGACY');expect(JSON.stringify(p)).not.toContain(a.transcript[0].text);
 const draft={version:1,projectId:id,analysisHash:fingerprint(a),baseRevision:null,segments:[{cueIds:['cue'],shotIds:['shot'],turns:[{speaker:'max',kind:'story',intent:'confident',action:'talk',text:'Encuentran la llave.'},{speaker:'rex',kind:'comment',intent:'curious',action:'gesture',text:'Ahora falta encontrar la puerta.'}]}]};
 const script=await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(JSON.stringify(draft));expect(script.status,script.text).toBe(200);
 p=(await request(app).get(base+'/workflow')).body;expect(workflowAccess(p).nextStep).toBe(4);
 expect((await request(app).post(base+'/script/review').send({revision:script.body.revision})).status).toBe(200);
 p=(await request(app).get(base+'/workflow')).body;expect(workflowAccess(p).nextStep).toBe(5);expect(p.audio.ready).toBe(false);expect(p.montage.download).toBeNull();
 const saved=await readFile(path.join(folder,'script.json'),'utf8');
 const patch=await request(app).patch(base+'/analysis/lines/cue').send({text:'La llave no está aquí.'});expect(patch.status).toBe(200);
 p=(await request(app).get(base+'/workflow')).body;expect(p.script.stale).toBe(true);expect(workflowAccess(p).nextStep).toBe(3);expect(workflowAccess(p).available.slice(4)).toEqual([false,false,false]);expect(await readFile(path.join(folder,'script.json'),'utf8')).toBe(saved);
 expect((await request(app).get('/api/projects/unknown/workflow')).status).toBe(404);
});
