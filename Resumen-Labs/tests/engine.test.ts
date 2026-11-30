import { beforeEach,afterEach,describe,it,expect } from 'vitest';
import { mkdtemp,rm,writeFile } from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import request from 'supertest';
import {Engine} from '../server/src/engine';import {createApp} from '../server/src/app';
let dir:string;beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'resumen-test-'));});afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
describe('Motor local',()=>{
 it('persiste configuración entre instancias',async()=>{const e=new Engine(dir);const s={ffmpegPath:'ffmpeg-test',ffprobePath:'ffprobe-test'};await e.save(s);expect(await new Engine(dir).settings()).toEqual(s);});
 it('explica ejecutables inexistentes',async()=>{const e=new Engine(dir);await e.save({ffmpegPath:path.join(dir,'ausente'),ffprobePath:path.join(dir,'ausente2')});const h=await e.health();expect(h.ready).toBe(false);expect(h.checks.ffmpeg.ok).toBe(false);expect(h.checks.ffmpeg.message).toContain('No encontrado');expect(h.checks.storage.ok).toBe(true);});
 it('detecta carpeta no escribible porque es un archivo',async()=>{const file=path.join(dir,'file');await writeFile(file,'x');const e=new Engine(file);e.settings=async()=>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'});const h=await e.health();expect(h.checks.storage.ok).toBe(false);expect(h.ready).toBe(false);});
 it('rechaza configuración dañada sin sobrescribirla',async()=>{await writeFile(path.join(dir,'settings.json'),'{incorrecto');const r=await request(createApp(new Engine(dir))).get('/api/health');expect(r.status).toBe(500);expect(r.body.error).toContain('configuración');});
 it('rechaza órdenes de otros orígenes',async()=>{const r=await request(createApp(new Engine(dir))).put('/api/settings').set('Origin','https://ajena.example').send({ffmpegPath:'x',ffprobePath:'y'});expect(r.status).toBe(403);});
 it('bloquea hosts ajenos incluso sin Origin',async()=>{const r=await request(createApp(new Engine(dir))).get('/api/health').set('Host','ajena.example');expect(r.status).toBe(403);});
 it('valida rutas y campos desconocidos',async()=>{const app=createApp(new Engine(dir));expect((await request(app).put('/api/settings').send({ffmpegPath:'',ffprobePath:'x'})).status).toBe(400);expect((await request(app).put('/api/settings').send({ffmpegPath:'x',ffprobePath:'y',apiKey:'secret'})).status).toBe(400);});
 it('informa funciones no construidas sin simular resultados',async()=>{const r=await request(createApp(new Engine(dir))).post('/api/analyze').send({});expect(r.status).toBe(404);});
 it('detecta FFmpeg y FFprobe nativos y devuelve datos reales',async()=>{const r=await request(createApp(new Engine(dir))).get('/api/health');expect(r.status).toBe(200);expect(r.body.app).toBe('Resumen Labs');expect(r.body.checks.ffmpeg.ok).toBe(true);expect(r.body.checks.ffprobe.ok).toBe(true);expect(r.body.system.cores).toBeGreaterThan(0);expect(r.body.system.dataDirectory).toBe(dir);expect(r.headers['cache-control']).toBe('no-store');});
});
