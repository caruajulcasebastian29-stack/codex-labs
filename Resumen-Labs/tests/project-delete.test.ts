import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import request from 'supertest';
import {Analysis} from '../server/src/analysis';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';

const directories:string[]=[];
afterEach(async()=>{
 vi.restoreAllMocks();
 await Promise.all(directories.splice(0).map(dir=>rm(dir,{recursive:true,force:true})));
});
async function setup(){
 const directory=await mkdtemp(path.join(tmpdir(),'resumen-delete-'));
 directories.push(directory);
 const app=createApp(new Engine(directory));
 const client=request(app);
 const original=await readFile(fileURLToPath(new URL('../examples/subtitulos/Subtitulos-prueba.mp4',import.meta.url)));
 const originalPath=path.join(directory,'pelicula-original.mp4');
 await writeFile(originalPath,original);
 async function upload(name:string){
  const result=await client.post('/api/projects/import').set('Content-Type','application/octet-stream')
   .set('X-File-Name',name).set('X-File-Size',String(original.length)).send(original);
  expect(result.status).toBe(201);
  return result.body.id as string;
 }
 return {client,directory,original,originalPath,upload};
}

it('deletes only the selected project and its copied media, leaving files outside the project intact',async()=>{
 const {client,directory,original,originalPath,upload}=await setup();
 const deleted=await upload('primera.mp4'),kept=await upload('segunda.mp4');
 const target=path.join(directory,'projects',deleted);
 await writeFile(path.join(target,'montaje.mp4'),'avance guardado');
 const download=path.join(directory,'montaje-descargado.mp4');
 await writeFile(download,'archivo descargado');
 const denied=await client.delete('/api/projects/'+deleted).set('Origin','https://external.example');
 expect(denied.status).toBe(403);
 expect((await client.get('/api/projects/'+deleted)).status).toBe(200);
 const result=await client.delete('/api/projects/'+deleted);
 expect(result.status,result.body.error).toBe(200);
 expect(result.body).toEqual({deleted:true});
 await expect(stat(target)).rejects.toMatchObject({code:'ENOENT'});
 expect((await client.get('/api/projects')).body.projects.map((project:{id:string})=>project.id)).toEqual([kept]);
 expect((await client.get('/api/projects/'+deleted+'/media')).status).toBe(404);
 expect((await client.delete('/api/projects/'+deleted)).status).toBe(404);
 expect(await readFile(originalPath)).toEqual(original);
 expect(await readFile(download,'utf8')).toBe('archivo descargado');
},15000);

it('keeps an in-use project intact while its analysis is running',async()=>{
 const {client,directory,upload}=await setup();
 const id=await upload('activo.mp4');
 const realState=Analysis.prototype.state;
 vi.spyOn(Analysis.prototype,'state').mockImplementation(async function(this:Analysis,projectId){
  const state=await realState.call(this,projectId);
  return projectId===id?{...state,job:{...state.job,status:'running'}}:state;
 });
 const result=await client.delete('/api/projects/'+id);
 expect(result.status).toBe(409);
 expect(await stat(path.join(directory,'projects',id,'source.mp4'))).not.toBeNull();
},15000);
