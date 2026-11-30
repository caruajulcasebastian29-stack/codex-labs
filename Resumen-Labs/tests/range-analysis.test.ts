import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import express from 'express';
import {Engine} from '../server/src/engine';
import {Projects} from '../server/src/projects';
import {Analysis} from '../server/src/analysis';
import type {AnalysisOptions} from '../shared/src/types';

let fixtures:string,dir:string,video:Buffer;
const options:AnalysisOptions={dialogue:false,audioIndex:null,language:'auto',threshold:0.3};
beforeAll(async()=>{
 fixtures=await mkdtemp(path.join(os.tmpdir(),'range-fixture-'));
 const file=path.join(fixtures,'colors.mp4');
 execFileSync('ffmpeg',['-v','error',...['red','blue','green','yellow'].flatMap(c=>['-f','lavfi','-i',`color=c=${c}:s=320x180:r=24:d=1`]),'-f','lavfi','-i','sine=frequency=440:duration=4','-filter_complex','[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v]','-map','[v]','-map','4:a','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',file]);
 video=await readFile(file);
});
beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'range-analysis-'));});
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await rm(dir,{recursive:true,force:true});});
afterAll(async()=>{await rm(fixtures,{recursive:true,force:true});});
async function imported(){
 const engine=new Engine(dir),projects=new Projects(engine),app=express();
 app.post('/import',async(req,res)=>{res.status(201).json(await projects.import(req));});
 const r=await request(app).post('/import').set('Content-Type','application/octet-stream').set('X-File-Name','colors.mp4').set('X-File-Size',String(video.length)).send(video);
 expect(r.status).toBe(201);
 return {engine,projects,id:r.body.id as string,analysis:new Analysis(engine,projects)};
}
it('lee solo el intervalo original, conserva tiempos absolutos y no publica ni deja temporales',async()=>{
 const {analysis,id,projects}=await imported();
 const first=await analysis.analyzeRange(id,options,1.25,2.75,new AbortController().signal);
 expect(first.shots).toHaveLength(2);
 expect(first.shots[0]).toMatchObject({start:1.25,end:2});
 expect(first.shots[1]).toMatchObject({start:2,end:2.75});
 expect((await analysis.state(id)).result).toBeNull();
 const names=await readdir(projects.folder(id));
 expect(names.some(n=>n.startsWith('.analysis-range-'))).toBe(false);
 const repeated=await analysis.analyzeRange(id,options,1.25,2.75,new AbortController().signal);
 expect(repeated.shots).toEqual(first.shots);
 const other=await analysis.analyzeRange(id,options,2.75,4,new AbortController().signal);
 expect(other.shots.every(s=>!first.shots.some(f=>f.id===s.id))).toBe(true);
 await analysis.publish(id,first);
 expect((await analysis.state(id)).result).toEqual(first);
});
it('rechaza intervalos inválidos y libera el bloqueo al fallar',async()=>{
 const {analysis,id}=await imported();
 for(const [start,end] of [[-1,1],[1,1],[0,5],[NaN,2],[0,Infinity]]){
  await expect(analysis.analyzeRange(id,options,start,end,new AbortController().signal)).rejects.toThrow('intervalo');
 }
 expect((await analysis.analyzeRange(id,options,0,1,new AbortController().signal)).shots).toHaveLength(1);
});
it('cancela y elimina el audio temporal sin publicar resultados',async()=>{
 const {analysis,id,projects}=await imported(),controller=new AbortController();
 let reports=0;
 const running=analysis.analyzeRange(id,options,0,4,controller.signal,phase=>{if(phase==='shots'&&++reports>1)controller.abort();});
 await expect(running).rejects.toThrow();
 expect(reports).toBeGreaterThan(1);
 expect((await analysis.state(id)).result).toBeNull();
 expect((await readdir(projects.folder(id))).some(n=>n.startsWith('.analysis-range-'))).toBe(false);
 expect((await analysis.analyzeRange(id,options,0,1,new AbortController().signal)).shots).toHaveLength(1);
});
it('bloquea análisis legacy y otro rango mientras hay un rango reservado',async()=>{
 const {analysis,id}=await imported();
 const controller=new AbortController();
 const running=analysis.analyzeRange(id,options,0,4,controller.signal);
 await expect(analysis.analyzeRange(id,options,0,1,new AbortController().signal)).rejects.toThrow('en curso');
 await expect(analysis.start(id,options)).rejects.toThrow('en curso');
 await running;
});
it('desplaza segmentos y palabras del ASR controlado y extrae WAV real solo del rango',async()=>{
 const {analysis,id,projects}=await imported();
 vi.stubEnv('PYTHON_PATH','controlled-asr-for-test');
 // Only the ASR response is controlled here. Both video analysis and WAV extraction execute FFmpeg.
 const internals=analysis as unknown as {process:(command:string,args:string[],onLine:(line:string)=>void,...rest:unknown[])=>Promise<void>};
 const original=internals.process.bind(analysis);
 const spy=vi.spyOn(internals,'process').mockImplementation(async(command,args,onLine,...rest)=>{
  if(command!=='controlled-asr-for-test')return original(command,args,onLine,...rest);
  if(args.includes('--check')){onLine(JSON.stringify({ready:true}));return;}
  const audio=args[args.indexOf('--audio')+1];
  const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-of','json',audio],{encoding:'utf8'}));
  expect(Number(info.format.duration)).toBeCloseTo(1.5,2);
  expect((await readdir(path.dirname(audio))).filter(n=>n.endsWith('.wav'))).toEqual(['audio.wav']);
  onLine(JSON.stringify({segment:{start:0.1,end:0.8,text:'Una frase',language:'es',words:[{start:0.1,end:0.3,text:'Una'},{start:0.3,end:0.8,text:' frase'}]}}));
  onLine(JSON.stringify({segment:{start:1.4,end:2,text:'Final',language:'es',words:[{start:1.4,end:2,text:'Final'}]}}));
  onLine(JSON.stringify({done:true}));
 });
 const r=await analysis.analyzeRange(id,{...options,dialogue:true,audioIndex:1},1.25,2.75,new AbortController().signal);
 expect(r.transcript[0]).toMatchObject({start:1.35,end:2.05,text:'Una frase'});
 expect(r.transcript[0].words).toEqual([{start:1.35,end:1.55,text:'Una'},{start:1.55,end:2.05,text:' frase'}]);
 expect(r.transcript[1]).toMatchObject({start:2.65,end:2.75});
 expect(r.transcript[1].words[0].end).toBe(2.75);
 expect(new Set(r.transcript.map(l=>l.id)).size).toBe(2);
 expect(spy).toHaveBeenCalled();
 expect((await readdir(projects.folder(id))).some(n=>n.startsWith('.analysis-range-'))).toBe(false);
});

it('invalida identidad al cambiar archivos del modelo Whisper sin leer el modelo completo',async()=>{
 const {analysis}=await imported();
 const model=await mkdtemp(path.join(dir,'local-model-'));
 vi.stubEnv('WHISPER_MODEL_DIR',model);
 vi.stubEnv('PYTHON_PATH','python3');
 await writeFile(path.join(model,'model.bin'),'test fixture, not a model');
 await writeFile(path.join(model,'config.json'),'{}');
 const enabled={...options,dialogue:true,audioIndex:1};
 const first=await analysis.cacheIdentity(enabled);
 expect(await analysis.cacheIdentity(enabled)).toBe(first);
 await writeFile(path.join(model,'config.json'),'{"changed":true}');
 expect(await analysis.cacheIdentity(enabled)).not.toBe(first);
 const withoutDialogue=await analysis.cacheIdentity(options);
 await writeFile(path.join(model,'model.bin'),'a different fixture, never loaded');
 expect(await analysis.cacheIdentity(options)).toBe(withoutDialogue);
});
