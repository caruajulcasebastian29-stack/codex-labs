import {it,expect,beforeEach,afterEach,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import request from 'supertest';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import {Processing} from '../server/src/processing';
import {Analysis} from '../server/src/analysis';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'processing-api-'));});
afterEach(async()=>{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
async function fixture(){
 const id=randomUUID(),folder=path.join(directory,'projects',id);await mkdir(folder,{recursive:true});
 await writeFile(path.join(folder,'project.json'),JSON.stringify({id,name:'Prueba API',originalName:'test.mp4',sourceMediaId:'source.mp4',duration:7200,resolution:{width:64,height:64},fps:1,currentStage:2,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),schemaVersion:1,sizeBytes:1,videoCodec:'h264',container:'mp4',audioTracks:[]}));
 return {id,app:createApp(new Engine(directory))};
}
it('permite consultar los doce bloques antes de empezar y rechaza opciones inválidas',async()=>{
 const {id,app}=await fixture();
 const state=await request(app).get(`/api/projects/${id}/processing`);
 expect(state.status).toBe(200);expect(state.body.blocks).toHaveLength(12);expect(state.body.job.status).toBe('idle');
 const invalid=await request(app).post(`/api/projects/${id}/processing`).send({model:'missing'});
 expect(invalid.status).toBe(400);expect((await request(app).get(`/api/projects/${id}/processing`)).body.job.status).toBe('idle');
});
it('protege las correcciones y las otras tareas durante el procesamiento, dejando leer y cancelar',async()=>{
 const {id,app}=await fixture();
 vi.spyOn(Processing.prototype,'isRunning').mockReturnValue(true);
 const edit=await request(app).patch(`/api/projects/${id}/analysis/lines/line-1`).send({text:'Cambio manual'});
 expect(edit.status).toBe(409);expect(edit.body.error).toContain('bloques');
 expect((await request(app).post(`/api/projects/${id}/story`).send({model:'local'})).status).toBe(409);
 expect((await request(app).get(`/api/projects/${id}/processing`)).status).toBe(200);
 const cancel=vi.spyOn(Processing.prototype,'cancel').mockResolvedValue({message:'Cancelación solicitada.'});
 expect((await request(app).post(`/api/projects/${id}/processing/cancel`)).status).toBe(200);expect(cancel).toHaveBeenCalledWith(id);
});
it('rechaza iniciar el orquestador si hay un análisis individual en curso',async()=>{
 const {id,app}=await fixture();
 vi.spyOn(Analysis.prototype,'state').mockResolvedValue({job:{status:'running',phase:'shots',progress:10,message:'Detectando',updatedAt:new Date().toISOString()},result:null});
 const start=vi.spyOn(Processing.prototype,'start');
 const response=await request(app).post(`/api/projects/${id}/processing`).send({analysis:{dialogue:false,audioIndex:null,language:'es',threshold:0.3},model:'local'});
 expect(response.status).toBe(409);expect(response.body.error).toContain('tareas individuales');expect(start).not.toHaveBeenCalled();
 // A rejected start must release the temporary preflight lock.
 expect((await request(app).put('/api/settings').send({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'})).status).toBe(200);
});
it('espera una petición individual que todavía está preparando su trabajo',async()=>{
 const {id,app}=await fixture();
 let entered!:()=>void,release!:()=>void;
 const ready=new Promise<void>(resolve=>{entered=resolve;}),gate=new Promise<void>(resolve=>{release=resolve;});
 vi.spyOn(Analysis.prototype,'start').mockImplementation(async()=>{
  entered();await gate;
  return {job:{status:'running',phase:'preparing',progress:0,message:'Preparando',updatedAt:new Date().toISOString()}};
 });
 const options={dialogue:false,audioIndex:null,language:'es',threshold:0.3};
 const legacy=request(app).post(`/api/projects/${id}/analysis`).send(options).then(response=>response);
 await ready;
 try{
  const response=await request(app).post(`/api/projects/${id}/processing`).send({analysis:options,model:'local'});
  expect(response.status).toBe(409);expect(response.body.error).toContain('operación anterior');
 }finally{release();expect((await legacy).status).toBe(202);}
});
