import {afterAll,afterEach,beforeAll,beforeEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import express from 'express';
import request from 'supertest';
import {Engine} from '../server/src/engine';
import {Projects} from '../server/src/projects';
import {Analysis} from '../server/src/analysis';

type Process=(command:string,args:string[],onLine:(line:string)=>void,...rest:any[])=>Promise<void>;
let fixtures:string,directory:string,video:Buffer;
const python='controlled-transcription-runtime';
beforeAll(async()=>{
 fixtures=await mkdtemp(path.join(os.tmpdir(),'transcription-ready-video-'));
 const file=path.join(fixtures,'technical.mp4');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=12:d=2','-f','lavfi','-i','sine=frequency=440:duration=2','-map','0:v','-map','1:a','-c:v','libx264','-threads','1','-pix_fmt','yuv420p','-c:a','aac',file]);
 video=await readFile(file);
});
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'transcription-readiness-'));vi.stubEnv('PYTHON_PATH',python);vi.stubEnv('WHISPER_MODEL_DIR',path.join(directory,'models','small'));});
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await rm(directory,{recursive:true,force:true});});
afterAll(async()=>{await rm(fixtures,{recursive:true,force:true});});
function instance(){const engine=new Engine(directory),projects=new Projects(engine),analysis=new Analysis(engine,projects);return {engine,projects,analysis,internals:analysis as unknown as {process:Process}};}
const obsolete=(message:string)=>{expect(message).not.toMatch(/preparación guiada.*pendiente|npm\s+run|setup:ai/i);};

it('reports actual readiness from the worker check JSON',async()=>{
 const {analysis,internals}=instance();
 const process=vi.spyOn(internals,'process').mockImplementation(async(_command,args,onLine)=>{expect(args).toContain('--check');onLine(JSON.stringify({ready:true,message:'Modelo local disponible.'}));});
 await expect(analysis.capabilities()).resolves.toMatchObject({ready:true,message:'Modelo local disponible.'});expect(process).toHaveBeenCalledTimes(1);
});
it.each([1455,169])('preserves the worker stdout diagnostic WinError %s even when Python exits with an error',async code=>{
 const {analysis,internals}=instance();
 vi.spyOn(internals,'process').mockImplementation(async(_command,_args,onLine)=>{onLine(JSON.stringify({error:`[WinError ${code}] No se pudo inicializar una biblioteca nativa de transcripción.`}));throw Error('No se pudo ejecutar el procesamiento local.');});
 const result=await analysis.capabilities();expect(result.ready).toBe(false);expect(result.message).toContain(String(code));obsolete(result.message);
});
it('distinguishes a missing Python executable from a slow check instead of declaring every failure a missing component',async()=>{
 const {analysis,internals}=instance();
 const process=vi.spyOn(internals,'process').mockRejectedValueOnce(Object.assign(Error('spawn missing-python ENOENT'),{code:'ENOENT'})).mockRejectedValueOnce(Error('Se agotó el tiempo de procesamiento.'));
 const missing=await analysis.capabilities(),slow=await analysis.capabilities();expect(process).toHaveBeenCalledTimes(2);
 expect(missing.ready).toBe(false);expect(missing.message).toMatch(/python/i);obsolete(missing.message);
 expect(slow.ready).toBe(false);expect(slow.message).toMatch(/tiempo|tard[oó]|demor/i);expect(slow.message).not.toMatch(/falta python/i);obsolete(slow.message);
 expect(missing.message).not.toBe(slow.message);
});
it('replaces legacy worker terminal instructions with the preparation available in the application',async()=>{
 const {analysis,internals}=instance();
 vi.spyOn(internals,'process').mockImplementation(async(_command,_args,onLine)=>{onLine(JSON.stringify({ready:false,message:'Falta el modelo local. Ejecuta npm run setup:ai.'}));});
 const result=await analysis.capabilities();expect(result.ready).toBe(false);obsolete(result.message);expect(result.message).toMatch(/prepar|componente|equipo/i);
});
it('propagates cancellation instead of reporting that components have disappeared',async()=>{
 const {analysis,internals}=instance(),controller=new AbortController();
 vi.spyOn(internals,'process').mockImplementation(async()=>{controller.abort();throw Error('Cancelado');});
 await expect(analysis.capabilities(controller.signal)).rejects.toThrow(/cancel|abort/i);
});
it('keeps the final JSON diagnostic from an actual failed child process without a trailing newline',async()=>{
 const {analysis,internals}=instance(),original=internals.process.bind(analysis);
 vi.spyOn(internals,'process').mockImplementation(async(_command,_args,onLine,...rest)=>original(process.execPath,['-e','process.stdout.write(JSON.stringify({error:"WinError 1455: child diagnostic without newline"}));process.exitCode=1'],onLine,...rest));
 const result=await analysis.capabilities();expect(result.ready).toBe(false);expect(result.message).toContain('1455');expect(result.message).toContain('without newline');obsolete(result.message);
});

async function imported(media=video){
 const value=instance(),app=express();
 app.post('/import',async(req,res)=>{res.status(201).json(await value.projects.import(req));});
 const response=await request(app).post('/import').set('Content-Type','application/octet-stream').set('X-File-Name','technical.mp4').set('X-File-Size',String(media.length)).send(media);
 expect(response.status).toBe(201);
 const model=path.join(directory,'models','small');await mkdir(model,{recursive:true});
 for(const name of ['model.bin','config.json','tokenizer.json'])await writeFile(path.join(model,name),name==='model.bin'?'Technical file fixture; no model is loaded.':'{}');
 return {...value,id:response.body.id as string};
}
it('transcribes an interval through its actual worker path without launching another heavy readiness check',async()=>{
 const {analysis,internals,id,projects}=await imported(),original=internals.process.bind(analysis);
 const capability=vi.spyOn(analysis,'capabilities').mockRejectedValue(Error('A duplicate heavy readiness probe must not run for a new block.'));
 let workerCalls=0;
 vi.spyOn(internals,'process').mockImplementation(async(command,args,onLine,...rest)=>{
  if(command!==python)return original(command,args,onLine,...rest);
  workerCalls++;expect(args).not.toContain('--check');expect(args).toContain('--audio');
  const audio=args[args.indexOf('--audio')+1];const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_format','-of','json',audio],{encoding:'utf8'}));expect(Number(info.format.duration)).toBeCloseTo(1,2);
  onLine(JSON.stringify({segment:{start:0.1,end:0.7,text:'Respuesta ASR controlada.',language:'es',words:[]}}));onLine(JSON.stringify({done:true}));
 });
 const result=await analysis.analyzeRange(id,{dialogue:true,audioIndex:1,language:'es',threshold:.3},.2,1.2,new AbortController().signal);
 expect(capability).not.toHaveBeenCalled();expect(workerCalls).toBe(1);expect(result.transcript[0].text).toBe('Respuesta ASR controlada.');expect(result.transcript[0].start).toBeCloseTo(.3,6);expect(result.transcript[0].end).toBeCloseTo(.9,6);
 expect((await readdir(projects.folder(id))).some(name=>name.startsWith('.analysis-range-'))).toBe(false);
});
it('still rejects a real transcription-stage worker error and removes interval temporaries',async()=>{
 const {analysis,internals,id,projects}=await imported(),original=internals.process.bind(analysis);
 vi.spyOn(internals,'process').mockImplementation(async(command,args,onLine,...rest)=>{
  if(command!==python)return original(command,args,onLine,...rest);
  expect(args).not.toContain('--check');onLine(JSON.stringify({error:'[WinError 1455] No se pudo cargar la biblioteca de transcripción.'}));throw Error('Child exited with a nonzero code.');
 });
 await expect(analysis.analyzeRange(id,{dialogue:true,audioIndex:1,language:'es',threshold:.3},.2,1.2,new AbortController().signal)).rejects.toThrow('1455');
 expect((await analysis.state(id)).result).toBeNull();expect((await readdir(projects.folder(id))).some(name=>name.startsWith('.analysis-range-'))).toBe(false);
});

it('preserves the movie audio clock and reuses completed analysis on a second attempt',async()=>{
 const file=path.join(directory,'delayed-track.mp4');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=160x90:r=15:d=2',
  '-itsoffset','0.7','-f','lavfi','-i','sine=frequency=880:duration=4',
  '-map','0:v','-map','1:a','-c:v','libx264','-threads','1','-c:a','aac',file]);
 const {analysis,internals,id}=await imported(await readFile(file)),original=internals.process.bind(analysis);
 const checkpoints:string[]=[];
 let shotScans=0;
 vi.spyOn(internals,'process').mockImplementation(async(command,args,onLine,...rest)=>{
  if(command!==python){
   if(args.includes('-vf'))shotScans++;
   return original(command,args,onLine,...rest);
  }
  if(args.includes('-c')){onLine('{}');return;}
  expect(args).toContain('--checkpoint-dir');
  checkpoints.push(args[args.indexOf('--checkpoint-dir')+1]);
  const audio=args[args.indexOf('--audio')+1];
  const duration=Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',audio],{encoding:'utf8'}));
  expect(duration).toBeCloseTo(2,2);
  const pcm=(time:string)=>execFileSync('ffmpeg',['-v','error','-ss',time,'-i',audio,'-t','0.08','-f','s16le','pipe:1']);
  expect(pcm('0.3').every(value=>value===0)).toBe(true);
  expect(pcm('0.9').some(value=>value!==0)).toBe(true);
  onLine(JSON.stringify({segment:{start:.7,end:1.2,text:'Diálogo de prueba.',language:'es',words:[]}}));
  onLine(JSON.stringify({done:true}));
 });
 const options={dialogue:true,audioIndex:1,language:'es',threshold:.3} as const;
 for(const language of ['es','es','en'] as const){
  await analysis.start(id,{...options,language});
  await vi.waitFor(async()=>{
   const state=await analysis.state(id);
   expect(state.job.status,state.job.message).toBe('completed');
  },{timeout:10000});
 }
 expect(shotScans).toBe(1);
 expect(checkpoints).toHaveLength(3);
 expect(checkpoints[0]).toBe(checkpoints[1]);
 expect(checkpoints[2]).not.toBe(checkpoints[1]);
},30000);
