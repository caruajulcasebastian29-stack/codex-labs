import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import request from 'supertest';
import {createApp} from '../server/src/app';
import {Engine} from '../server/src/engine';
import {Voices} from '../server/src/voices';
import {Components} from '../server/src/components';
import {Processing} from '../server/src/processing';
let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'narration-api-'));});
afterEach(async()=>{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
it('rechaza muestras arbitrarias y demasiado largas antes de invocar el sintetizador',async()=>{
 const preview=vi.spyOn(Voices.prototype,'preview');const app=createApp(new Engine(directory));
 for(const body of [{voice:'../../executable~0',speed:1,text:'Hola'}, {voice:'voice~0',speed:0,text:'Hola'}, {voice:'voice~0',speed:1,text:'x'.repeat(601)}, {voice:'voice~0',speed:1,delivery:'imitate-channel',text:'Hola'}]){
  expect((await request(app).post('/api/projects/p/voice/preview').send(body)).status).toBe(400);
 }
 expect(preview).not.toHaveBeenCalled();app.locals.stopAnalysis();
});
it('aplica un perfil por defecto a la muestra sin iniciar una narración completa',async()=>{
 const sample={version:1 as const,previewId:'sample',duration:3,voice:'voice~0',delivery:'storyteller' as const,text:'Hola, ¿cómo estás?'};
 const preview=vi.spyOn(Voices.prototype,'preview').mockResolvedValue(sample),narration=vi.spyOn(Voices.prototype,'start');const app=createApp(new Engine(directory));
 const response=await request(app).post('/api/projects/p/voice/preview').send({voice:'voice~0',speed:1,text:'  Hola, ¿cómo estás?  '});
 expect(response.status).toBe(200);expect(response.body).toEqual(sample);
 expect(preview).toHaveBeenCalledWith('p',{voice:'voice~0',speed:1,delivery:'storyteller',text:sample.text});expect(narration).not.toHaveBeenCalled();app.locals.stopAnalysis();
});
it('protege el procesamiento de películas y deja disponible cancelar una muestra',async()=>{
 vi.spyOn(Processing.prototype,'isRunning').mockReturnValue(true);const preview=vi.spyOn(Voices.prototype,'preview');const cancel=vi.spyOn(Voices.prototype,'cancelPreview').mockResolvedValue({message:'Cancelación solicitada.'});const app=createApp(new Engine(directory));
 expect((await request(app).post('/api/projects/p/voice/preview').send({voice:'voice~0',speed:1,text:'Hola'})).status).toBe(409);
 expect(preview).not.toHaveBeenCalled();expect((await request(app).post('/api/projects/p/voice/preview/cancel').send({})).status).toBe(200);expect(cancel).toHaveBeenCalledWith('p');app.locals.stopAnalysis();
});
it('solo admite preparar voces del catálogo, sin aceptar rutas ni direcciones de descarga',async()=>{
 const prepare=vi.spyOn(Components.prototype,'prepareVoice').mockResolvedValue({job:{status:'running'}} as never);const app=createApp(new Engine(directory));
 expect((await request(app).post('/api/voices/prepare').send({voice:'https://example.org/model.onnx'})).status).toBe(400);
 expect((await request(app).post('/api/voices/prepare').send({voice:'es_AR-daniela-high',url:'https://example.org/model.onnx'})).status).toBe(400);expect(prepare).not.toHaveBeenCalled();
 expect((await request(app).post('/api/voices/prepare').send({voice:'es_AR-daniela-high'})).status).toBe(202);expect(prepare).toHaveBeenCalledWith('es_AR-daniela-high');app.locals.stopAnalysis();
});
