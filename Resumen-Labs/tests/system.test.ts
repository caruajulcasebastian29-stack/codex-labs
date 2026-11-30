import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import request from 'supertest';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import {Components} from '../server/src/components';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'resumen-system-'));});
afterEach(async()=>{vi.restoreAllMocks();vi.unstubAllEnvs();await rm(directory,{recursive:true,force:true});});

it('solo permite cerrar el motor al lanzador que conoce su token efímero',async()=>{
 vi.stubEnv('RESUMEN_SHUTDOWN_TOKEN','a-test-token-only');
 const app=createApp(new Engine(directory)),stop=vi.fn();app.locals.requestShutdown=stop;
 expect((await request(app).post('/api/system/shutdown')).status).toBe(403);
 expect((await request(app).post('/api/system/shutdown').set('x-resumen-launch-token','b-test-token-only')).status).toBe(403);
 expect(stop).not.toHaveBeenCalled();
 expect((await request(app).post('/api/system/shutdown').set('x-resumen-launch-token','a-test-token-only')).status).toBe(202);
 await new Promise(resolve=>setImmediate(resolve));expect(stop).toHaveBeenCalledOnce();
});

it('el cierre no queda abierto si el motor no fue iniciado por la aplicación',async()=>{
 vi.stubEnv('RESUMEN_SHUTDOWN_TOKEN','');
 const app=createApp(new Engine(directory));app.locals.requestShutdown=vi.fn();
 expect((await request(app).post('/api/system/shutdown').set('x-resumen-launch-token','anything')).status).toBe(403);
});

it('rechaza componentes arbitrarios y permite consultar y cancelar una preparación',async()=>{
 const app=createApp(new Engine(directory));
 expect((await request(app).post('/api/components/prepare').send({name:'https://arbitrary.example/tool.exe'})).status).toBe(400);
 vi.spyOn(Components.prototype,'isRunning').mockReturnValue(true);
 expect((await request(app).put('/api/settings').send({ffmpegPath:'x',ffprobePath:'x'})).status).toBe(409);
 expect((await request(app).get('/api/components')).status).toBe(200);
 const cancel=vi.spyOn(Components.prototype,'cancel').mockReturnValue({message:'Cancelación solicitada.'});
 expect((await request(app).post('/api/components/cancel')).status).toBe(200);
 expect(cancel).toHaveBeenCalledOnce();
});
