import {beforeAll,beforeEach,afterEach,afterAll,it,expect} from 'vitest';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';import request from 'supertest';
import {Engine} from '../server/src/engine';import {createApp} from '../server/src/app';
let dir:string,fixtureDir:string,video:Buffer;
beforeAll(async()=>{fixtureDir=await mkdtemp(path.join(os.tmpdir(),'resumen-video-'));const file=path.join(fixtureDir,'film.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=24:d=2','-f','lavfi','-i','sine=frequency=440:duration=2','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',file]);video=await readFile(file);});
afterAll(async()=>{await rm(fixtureDir,{recursive:true,force:true});});
beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'resumen-projects-'));});afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
function upload(app:ReturnType<typeof createApp>,body=video,name='Película prueba.mp4',size=body.length){return request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name',encodeURIComponent(name)).set('X-File-Size',String(size)).send(body);}
it('importa video real, guarda pistas y reabre después de reiniciar el motor',async()=>{const app=createApp(new Engine(dir));const r=await upload(app);expect(r.status).toBe(201);expect(r.body.resolution).toEqual({width:320,height:180});expect(r.body.duration).toBeCloseTo(2,0);expect(r.body.fps).toBe(24);expect(r.body.audioTracks[0].codec).toBe('aac');expect(r.body.name).toBe('Película prueba');const restarted=createApp(new Engine(dir));const list=await request(restarted).get('/api/projects');expect(list.body.projects).toHaveLength(1);const p=await request(restarted).get('/api/projects/'+r.body.id);expect(p.body).toEqual(r.body);const media=await request(restarted).get(`/api/projects/${r.body.id}/media`).set('Range','bytes=0-99');expect(media.status).toBe(206);expect(media.headers['content-length']).toBe('100');});
it('rechaza archivos corruptos y elimina su copia incompleta',async()=>{const app=createApp(new Engine(dir));const r=await upload(app,Buffer.from('no es un video'));expect(r.status).toBe(400);expect(r.body.error).toContain('No se pudo leer');expect(await readdir(path.join(dir,'projects'))).toEqual([]);});
it('detecta una transferencia incompleta',async()=>{const r=await upload(createApp(new Engine(dir)),video,'a.mp4',video.length+5);expect(r.status).toBe(400);expect(r.body.error).toContain('incompleta');expect(await readdir(path.join(dir,'projects'))).toEqual([]);});
it('rechaza listas de reproducción y tamaños demasiado grandes',async()=>{const app=createApp(new Engine(dir));expect((await upload(app,video,'lista.m3u8')).status).toBe(400);expect((await upload(app,video,'a.mp4',33*1024**3)).status).toBe(413);});
it('no permite rutas de archivos como identificadores',async()=>{const r=await request(createApp(new Engine(dir))).get('/api/projects/no-es-un-id/media');expect(r.status).toBe(404);});
it('no crea un proyecto si FFprobe no está instalado',async()=>{const engine=new Engine(dir);await engine.save({ffmpegPath:'ffmpeg',ffprobePath:path.join(dir,'ausente')});const r=await upload(createApp(engine));expect(r.status).toBe(400);expect(r.body.error).toContain('FFprobe');expect(await readdir(path.join(dir,'projects'))).toEqual([]);});
it('limits new and existing projects to the video track when audio continues after it',async()=>{
 const file=path.join(dir,'tail.mp4');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=160x90:r=24:d=1','-f','lavfi','-i','sine=frequency=440:duration=3','-c:v','libx264','-c:a','aac',file]);
 const result=await upload(createApp(new Engine(dir)),await readFile(file));
 expect(result.status).toBe(201);
 expect(result.body).toMatchObject({duration:1,videoStreamIndex:0});
 const {videoStreamIndex,...previous}=result.body;
 await writeFile(path.join(dir,'projects',previous.id,'project.json'),JSON.stringify({...previous,duration:3}));
 const reopened=await request(createApp(new Engine(dir))).get('/api/projects/'+previous.id);
 expect(reopened.status).toBe(200);
 expect(reopened.body).toMatchObject({duration:1,videoStreamIndex:0});
});
