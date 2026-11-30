import {afterEach,beforeEach,expect,it} from 'vitest';
import request from 'supertest';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import type {Updates} from '../server/src/updates';
import {UPDATE_SITE_ORIGIN} from '../shared/src/update-key';
let folder:string;beforeEach(async()=>{folder=await mkdtemp(path.join(os.tmpdir(),'web-integration-'));});afterEach(async()=>{await rm(folder,{recursive:true,force:true});});
function fixture(){
 let running=false,calls=0,cancels=0,workerFinished=false;
 const state=()=>({supported:false,currentVersion:'0.8.0',availableVersion:null,siteUrl:UPDATE_SITE_ORIGIN,job:{status:'idle',message:'Controlled service fixture',progress:null,bytes:0,totalBytes:null}});
 const updates={initialize:async()=>{},shutdown:()=>{},isRunning:()=>running,state:async()=>{if(workerFinished)running=false;return state();},check:async()=>{calls++;return state();},prepare:async()=>{calls++;return state();},apply:async()=>{calls++;return state();},cancel:async()=>{cancels++;running=false;return state();}} as unknown as Updates;
 const app=createApp(new Engine(folder),{updates});
 const local=()=>request(app).get('/api/updates').set('Host','localhost:3711');
 return {app,local,start:()=>running=true,finishWorker:()=>workerFinished=true,counts:()=>({calls,cancels})};
}
it('permite consultar el actualizador local y restringe el formulario a acciones sin URLs externas',async()=>{
 const f=fixture();expect((await f.local()).status).toBe(200);
 expect((await request(f.app).post('/api/updates/check').set('Host','localhost:3711').send({url:'https://attacker.invalid/package'})).status).toBe(400);
 expect(f.counts().calls).toBe(0);
 expect((await request(f.app).post('/api/updates/check').set('Host','localhost:3711').send({})).status).toBe(200);
 expect(f.counts().calls).toBe(1);
});
it('la página pública y las páginas ajenas no pueden leer ni mandar órdenes a la API local',async()=>{
 const f=fixture();for(const origin of [UPDATE_SITE_ORIGIN,'https://attacker.invalid']){
  expect((await request(f.app).get('/api/updates').set('Host','localhost:3711').set('Origin',origin)).status).toBe(403);
  expect((await request(f.app).post('/api/updates/apply').set('Host','localhost:3711').set('Origin',origin).send({})).status).toBe(403);
 }
 expect(f.counts().calls).toBe(0);
});
it('bloquea modificaciones durante la actualización y conserva consulta y cancelación',async()=>{
 const f=fixture();f.start();
 expect((await request(f.app).put('/api/settings').set('Host','localhost:3711').send({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'})).status).toBe(409);
 expect((await f.local()).status).toBe(200);
 expect((await request(f.app).post('/api/updates/cancel').set('Host','localhost:3711').send({})).status).toBe(200);
 expect(f.counts().cancels).toBe(1);
});
it('no amplía los permisos de la API al autorizar solamente el transporte de la página local',async()=>{
 const f=fixture();const reply=await request(f.app).options('/').set('Host','localhost:3711').set('Origin',UPDATE_SITE_ORIGIN).set('Access-Control-Request-Private-Network','true');
 expect(reply.status).toBe(204);expect(reply.headers['access-control-allow-origin']).toBe(UPDATE_SITE_ORIGIN);
 const rejected=await request(f.app).options('/api/updates').set('Host','localhost:3711').set('Origin',UPDATE_SITE_ORIGIN).set('Access-Control-Request-Private-Network','true');
 expect(rejected.status).toBe(403);
 const other=await request(f.app).options('/').set('Host','localhost:3711').set('Origin','https://attacker.invalid').set('Access-Control-Request-Private-Network','true');
 expect(other.headers['access-control-allow-origin']).toBeUndefined();
 expect(reply.headers['content-security-policy']).toContain("frame-ancestors 'self' "+UPDATE_SITE_ORIGIN);
});
it('lee el resultado del actualizador reiniciado antes de bloquear una nueva tarea con un estado antiguo',async()=>{
 const f=fixture();f.start();f.finishWorker();
 expect((await request(f.app).post('/api/updates/check').set('Host','localhost:3711').send({})).status).toBe(200);
 expect(f.counts().calls).toBe(1);
});
it('sirve la interfaz de nuevo aunque el navegador envíe validadores del HTML de una versión anterior',async()=>{
 const f=fixture();const reply=await request(f.app).get('/').set('Host','localhost:3711').set('If-None-Match','W/"same-size-and-zip-timestamp"').set('If-Modified-Since','Fri, 01 Jan 2100 00:00:00 GMT');
 expect(reply.status).toBe(200);expect(reply.headers['cache-control']).toBe('no-store');expect(reply.headers.etag).toBeUndefined();expect(reply.headers['last-modified']).toBeUndefined();expect(reply.text).toContain('id="root"');
});
