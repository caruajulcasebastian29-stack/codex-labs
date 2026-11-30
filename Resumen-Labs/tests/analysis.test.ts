import {beforeAll,beforeEach,afterEach,afterAll,it,expect} from 'vitest';
import {mkdtemp,readFile,rm,writeFile,readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';import request from 'supertest';
import {Engine} from '../server/src/engine';import {createApp} from '../server/src/app';import {makeShots,srt} from '../server/src/analysis';
let dir:string,fixtures:string,video:Buffer;const options={dialogue:false,audioIndex:null,language:'auto',threshold:0.3};
beforeAll(async()=>{fixtures=await mkdtemp(path.join(os.tmpdir(),'resumen-cuts-'));const file=path.join(fixtures,'cuts.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=red:s=320x180:r=24:d=1','-f','lavfi','-i','color=c=blue:s=320x180:r=24:d=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[out]','-map','[out]','-c:v','libx264','-pix_fmt','yuv420p',file]);video=await readFile(file);});
afterAll(async()=>{await rm(fixtures,{recursive:true,force:true});});beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'resumen-analysis-'));});afterEach(async()=>{await rm(dir,{recursive:true,force:true});});
async function imported(){const app=createApp(new Engine(dir));const r=await request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name','cuts.mp4').set('X-File-Size',String(video.length)).send(video);expect(r.status).toBe(201);return {app,id:r.body.id};}
async function finished(app:ReturnType<typeof createApp>,id:string){for(let i=0;i<100;i++){const r=await request(app).get(`/api/projects/${id}/analysis`);if(r.body.job.status!=='running')return r.body;await new Promise(r=>setTimeout(r,25));}throw Error('No terminó el análisis');}
it('detecta un corte real, cubre la película y conserva resultados al reiniciar',async()=>{const {app,id}=await imported();expect((await request(app).post(`/api/projects/${id}/analysis`).send(options)).status).toBe(202);const state=await finished(app,id);expect(state.job.status).toBe('completed');expect(state.result.shots).toHaveLength(2);expect(state.result.shots[0]).toMatchObject({start:0,end:1});expect(state.result.shots[1]).toMatchObject({start:1,end:2});expect(state.result.transcript).toEqual([]);const reopened=await request(createApp(new Engine(dir))).get(`/api/projects/${id}/analysis`);expect(reopened.body.result).toEqual(state.result);expect((await readdir(path.join(dir,'projects',id))).some(n=>n.startsWith('.analysis-'))).toBe(false);});
it('marca una ejecución interrumpida sin inventar éxito',async()=>{const {app,id}=await imported();await writeFile(path.join(dir,'projects',id,'analysis-job.json'),JSON.stringify({status:'running',phase:'shots',progress:10,message:'test',updatedAt:new Date().toISOString()}));const r=await request(app).get(`/api/projects/${id}/analysis`);expect(r.body.job.status).toBe('interrupted');expect(r.body.result).toBeNull();});
it('rechaza opciones inválidas y pistas inexistentes',async()=>{const {app,id}=await imported();expect((await request(app).post(`/api/projects/${id}/analysis`).send({...options,threshold:5})).status).toBe(400);expect((await request(app).post(`/api/projects/${id}/analysis`).send({...options,command:'x'})).status).toBe(400);});
it('cancela sin publicar resultados parciales',async()=>{const {app,id}=await imported();await request(app).post(`/api/projects/${id}/analysis`).send(options);const cancel=await request(app).post(`/api/projects/${id}/analysis/cancel`);expect(cancel.status).toBe(200);const r=await finished(app,id);expect(r.job.status).toBe('cancelled');expect(r.result).toBeNull();});
it('un fallo conserva el análisis anterior',async()=>{const {app,id}=await imported();await request(app).post(`/api/projects/${id}/analysis`).send(options);const first=await finished(app,id);await new Engine(dir).save({ffmpegPath:path.join(dir,'no-existe'),ffprobePath:'ffprobe'});await request(app).post(`/api/projects/${id}/analysis`).send(options);const second=await finished(app,id);expect(second.job.status).toBe('failed');expect(second.result).toEqual(first.result);});
it('permite corregir texto y exportar SRT con los mismos tiempos',async()=>{const {app,id}=await imported();const result={schemaVersion:1,projectId:id,createdAt:new Date().toISOString(),options,shots:makeShots([],2),transcript:[{id:'line-1',start:0.125,end:1.5,text:'Original',words:[],language:'es'}],dialogueStatus:'done'};await writeFile(path.join(dir,'projects',id,'analysis.json'),JSON.stringify(result));const edit=await request(app).patch(`/api/projects/${id}/analysis/lines/line-1`).send({text:'Texto corregido'});expect(edit.status).toBe(200);expect(edit.body.transcript[0]).toMatchObject({start:0.125,end:1.5,text:'Texto corregido',edited:true});const file=await request(app).get(`/api/projects/${id}/analysis/subtitles`);expect(file.text).toContain('00:00:00,125 --> 00:00:01,500\nTexto corregido');expect(file.headers['content-disposition']).toContain('dialogos.srt');});
it('cubre un video sin cortes y descarta marcas inválidas',()=>{expect(makeShots([NaN,-1,0,1,1,3],2)).toEqual([{id:'shot-1',start:0,end:1},{id:'shot-2',start:1,end:2}]);});

it('importa SRT completo conservando planos, copia exacta anterior y marcando el mapa como antiguo',async()=>{
 const {app,id}=await imported();
 const original={schemaVersion:1,projectId:id,createdAt:new Date().toISOString(),options,shots:makeShots([1],2),transcript:[{id:'line-1',start:0,end:.8,text:'Texto incompleto',words:[],language:'es',edited:true}],dialogueStatus:'done'};
 const folder=path.join(dir,'projects',id);await writeFile(path.join(folder,'analysis.json'),JSON.stringify(original));
 const {createHash}=await import('node:crypto');const sourceHash=createHash('sha256').update(JSON.stringify(original)).digest('hex');
 await writeFile(path.join(folder,'story.json'),JSON.stringify({version:1,projectId:id,sourceHash,model:'local',createdAt:'now',mode:'dialogue',blocks:[]}));
 const before=await request(app).get(`/api/projects/${id}/analysis`);
 const content='\uFEFF1\r\n00:00:00,100 --> 00:00:00,900\r\n<i>Inicio</i>\r\n\r\n2\r\n00:00:01,000 --> 00:00:01,900\r\nDesenlace que faltaba.\r\n';
 const result=await request(app).post(`/api/projects/${id}/analysis/subtitles/import`).set('Content-Type','text/plain').set('x-file-name','fiable.srt').set('x-analysis-revision',before.body.revision).send(content);
 expect(result.status).toBe(200);expect(result.body.result.shots).toEqual(original.shots);
 expect(result.body.result.transcript.map((s:any)=>s.text)).toEqual(['Inicio','Desenlace que faltaba.']);
 expect(result.body.result.transcript[1]).toMatchObject({start:1,end:1.9,words:[]});
 const saved=JSON.parse(await readFile(path.join(folder,result.body.result.transcriptSource.previousAnalysisFile),'utf8'));
 expect(saved).toEqual(original);expect((await request(app).get(`/api/projects/${id}/story`)).body.stale).toBe(true);
 const stale=await request(app).post(`/api/projects/${id}/analysis/subtitles/import`).set('Content-Type','text/plain').set('x-file-name','fiable.srt').set('x-analysis-revision',before.body.revision).send(content);
 expect(stale.status).toBe(409);expect((await readdir(path.join(folder,'analysis-history')))).toHaveLength(1);
});

it('rechaza subtítulos fuera de duración sin borrar diálogos ni guardar importaciones parciales',async()=>{
 const {app,id}=await imported();
 const original={schemaVersion:1,projectId:id,createdAt:'now',options,shots:makeShots([],2),transcript:[],dialogueStatus:'skipped'};
 const file=path.join(dir,'projects',id,'analysis.json');await writeFile(file,JSON.stringify(original));
 const state=(await request(app).get(`/api/projects/${id}/analysis`)).body;
 const response=await request(app).post(`/api/projects/${id}/analysis/subtitles/import`).set('Content-Type','text/plain').set('x-file-name','wrong.srt').set('x-analysis-revision',state.revision).send('1\n00:00:00,000 --> 00:00:01,000\nVálido\n\n2\n00:00:10,000 --> 00:00:11,000\nFuera');
 expect(response.status).toBe(400);expect(JSON.parse(await readFile(file,'utf8'))).toEqual(original);expect(await readdir(path.dirname(file))).not.toContain('analysis-history');
});

it('no pierde correcciones frente a dos importaciones concurrentes',async()=>{
 const {app,id}=await imported();const original={schemaVersion:1,projectId:id,createdAt:'now',options,shots:makeShots([],2),transcript:[],dialogueStatus:'skipped'};
 await writeFile(path.join(dir,'projects',id,'analysis.json'),JSON.stringify(original));
 const state=(await request(app).get(`/api/projects/${id}/analysis`)).body;
 const send=(text:string)=>request(app).post(`/api/projects/${id}/analysis/subtitles/import`).set('Content-Type','text/plain').set('x-file-name','dialogos.srt').set('x-analysis-revision',state.revision).send('1\n00:00:00,000 --> 00:00:01,000\n'+text);
 const responses=await Promise.all([send('Primero'),send('Segundo')]);expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
 expect(await readdir(path.join(dir,'projects',id,'analysis-history'))).toHaveLength(1);
});
