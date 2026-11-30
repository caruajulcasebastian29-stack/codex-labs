import {afterEach,beforeEach,expect,it} from 'vitest';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,utimes,writeFile} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';import {pathToFileURL} from 'node:url';
import {Updates} from '../server/src/updates';import {Engine} from '../server/src/engine';
import {UPDATE_FEED_URL,UPDATE_SITE_URL} from '../shared/src/update-key';
let folder:string;const services:Updates[]=[];
beforeEach(async()=>{folder=await mkdtemp(path.join(os.tmpdir(),'updates-test-'));});
afterEach(async()=>{for(const service of services.splice(0))service.shutdown();await rm(folder,{recursive:true,force:true});});
const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
async function fixture(extra:{badSignature?:boolean;partial?:boolean;request?:typeof fetch;distribution?:'private-file'|'online'}={}){
 const installer=path.join(folder,'installed');await mkdir(installer);await writeFile(path.join(installer,'installation.json'),JSON.stringify({appId:'resumen-labs-local-v1',schemaVersion:1,launcherProtocol:2}));for(const name of ['apply-update.ps1','update-tools.mjs'])await writeFile(path.join(installer,name),'Controlled existing resource');
 const {buildPayload}=await import(pathToFileURL(path.resolve('desktop/build-payload.mjs')).href);
 const built=await buildPayload({outDir:path.join(folder,'payload'),zipPath:path.join(folder,'package.zip'),buildClient:false});const zip=await readFile(built.archive);
 const version=JSON.parse(await readFile(path.join(built.directory,'package.json'),'utf8')).version;
 const keys=generateKeyPairSync('ed25519');const raw=Buffer.from(JSON.stringify({schemaVersion:1,appId:'resumen-labs-local-v1',version,platform:'windows-x64',launcherProtocol:2,sourceCommit:'a'.repeat(40),createdAt:new Date().toISOString(),package:{url:UPDATE_SITE_URL+'updates/app-'+version+'.zip',sha256:hash(zip),bytes:zip.length}}));
 const envelope={manifest:raw.toString('base64'),signature:sign(null,raw,keys.privateKey).toString('base64')};if(extra.badSignature)envelope.signature=Buffer.alloc(64).toString('base64');
 let calls=0;const launched:{executable:string;args:string[]}[]=[];
 const fetcher:typeof fetch=extra.request??(async(input)=>{calls++;return String(input)===UPDATE_FEED_URL?Response.json(envelope):new Response(extra.partial?zip.subarray(0,Math.floor(zip.length/2)):zip);});
 const engine=new Engine(path.join(folder,'data'));const updates=new Updates(engine,{distribution:extra.distribution??'online',platform:'win32',installDirectory:installer,currentVersion:'0.7.99',publicKey:keys.publicKey.export({type:'spki',format:'pem'}).toString(),request:fetcher,launch:async(executable,args)=>{launched.push({executable,args});return 123456;}});services.push(updates);
 return {updates,engine,launched,calls:()=>calls,bundle:Buffer.from(JSON.stringify({kind:'resumen-labs-private-update-v1',envelope,package:(extra.partial?zip.subarray(0,zip.length/2):zip).toString('base64')}))};
}
it('descarga y comprueba el paquete firmado antes de iniciar el worker instalado, conservando los datos',async()=>{
 const f=await fixture();await mkdir(f.engine.directory,{recursive:true});const sentinel=path.join(f.engine.directory,'manual.txt');await writeFile(sentinel,'Keep');
 expect((await f.updates.check()).job.status).toBe('available');expect((await f.updates.prepare()).job.status).toBe('ready');expect(f.launched).toHaveLength(0);
 expect((await f.updates.apply()).job.status).toBe('applying');expect(f.launched).toHaveLength(1);expect(f.launched[0].args).toContain(path.join(folder,'installed','apply-update.ps1'));expect(await readFile(sentinel,'utf8')).toBe('Keep');
 f.updates.shutdown();expect(JSON.parse(await readFile(path.join(f.engine.directory,'updates/status.json'),'utf8')).status).toBe('applying');
});
it('rechaza una firma falsa antes de descargar o aplicar código',async()=>{
 const f=await fixture({badSignature:true});expect((await f.updates.check()).job.status).toBe('failed');expect(f.calls()).toBe(1);await expect(f.updates.prepare()).rejects.toThrow();expect(f.launched).toHaveLength(0);
});
it('no publica una descarga parcial como lista para actualizar',async()=>{
 const f=await fixture({partial:true});await f.updates.check();expect((await f.updates.prepare()).job.status).toBe('failed');await expect(f.updates.apply()).rejects.toThrow();expect(f.launched).toHaveLength(0);
});
it('el motor sin soporte de actualización no intenta instalar ni simula estar actualizado',async()=>{
 let calls=0;const updates=new Updates(new Engine(folder),{platform:'linux',request:async()=>{calls++;throw Error('Unexpected network');}});services.push(updates);
 expect((await updates.state()).supported).toBe(false);await expect(updates.check()).rejects.toThrow('una vez');expect(calls).toBe(0);
});
it('recupera una actualización interrumpida antes de guardar el PID sin bloquear el estudio para siempre',async()=>{
 const f=await fixture(),directory=path.join(f.engine.directory,'updates');await mkdir(directory,{recursive:true});
 const old=new Date(Date.now()-11*60*1000),status=path.join(directory,'status.json');
 await writeFile(status,JSON.stringify({status:'applying',message:'Interrumpida antes del arranque',progress:null,bytes:0,totalBytes:null,version:'0.8.0',updatedAt:old.toISOString()}));await utimes(status,old,old);
 // A previous handoff must not keep the job alive using an unrelated live PID.
 await writeFile(path.join(directory,'handoff.json'),JSON.stringify({workerPid:process.pid,version:'0.7.99',createdAt:new Date().toISOString()}));
 await f.updates.initialize();expect(f.updates.isRunning()).toBe(true);
 expect((await f.updates.state()).job).toMatchObject({status:'failed',message:expect.stringContaining('interrumpió')});expect(f.updates.isRunning()).toBe(false);
 expect((await f.updates.check()).job.status).toBe('available');
});
it('no desbloquea una actualización recién iniciada que aún no tiene PID',async()=>{
 const f=await fixture(),directory=path.join(f.engine.directory,'updates');await mkdir(directory,{recursive:true});
 await writeFile(path.join(directory,'status.json'),JSON.stringify({status:'applying',message:'Iniciando',progress:null,bytes:0,totalBytes:null,version:'0.8.0',updatedAt:new Date().toISOString()}));
 expect((await f.updates.state()).job.status).toBe('applying');expect(f.updates.isRunning()).toBe(true);
});
it('explica un canal no publicado sin afirmar que la aplicación esté actualizada ni pedir reintentos inútiles',async()=>{
 const f=await fixture({request:async()=>new Response('Not found',{status:404})});
 const state=await f.updates.check();expect(state.job.status).toBe('failed');expect(state.job.message).toContain('canal web');expect(state.job.message).toContain('versión instalada sigue funcionando');expect(state.availableVersion).toBeNull();expect(f.launched).toHaveLength(0);
});
it('comprueba y aplica un archivo privado sin consultar ninguna web',async()=>{
 const f=await fixture({distribution:'private-file',request:async()=>{throw Error('No network is allowed');}});
 expect(await f.updates.check()).toMatchObject({distribution:'private-file',siteUrl:'',job:{status:'idle'}});
 await expect(f.updates.prepare()).rejects.toThrow('.rlupdate');
 expect((await f.updates.importPackage(f.bundle)).job.status).toBe('ready');expect(f.launched).toHaveLength(0);
 expect((await f.updates.apply()).job.status).toBe('applying');expect(f.launched).toHaveLength(1);
});
it.each([{badSignature:true},{partial:true}])('rechaza un archivo privado alterado sin iniciar código: %j',async(extra)=>{
 const f=await fixture({...extra,distribution:'private-file'});
 expect((await f.updates.importPackage(f.bundle)).job.status).toBe('failed');await expect(f.updates.apply()).rejects.toThrow();expect(f.launched).toHaveLength(0);expect(f.calls()).toBe(0);
});
it('el modo privado predeterminado no busca un canal público y retira el antiguo error 404',async()=>{
 const f=await fixture({distribution:'private-file'}),directory=path.join(f.engine.directory,'updates');await mkdir(directory,{recursive:true});
 await writeFile(path.join(directory,'status.json'),JSON.stringify({status:'failed',message:'No se pudo comprobar la actualización (HTTP 404).',progress:null,bytes:0,totalBytes:null}));
 const result=await f.updates.check();expect(result.job.status).toBe('idle');expect(result.job.message).toContain('archivo');expect(f.calls()).toBe(0);
 const service=new Updates(new Engine(folder));services.push(service);expect((await service.state()).distribution).toBe('private-file');
});
it('rechaza contenido JSON ajeno y conserva el motor sin aplicar cambios',async()=>{
 const f=await fixture({distribution:'private-file'});
 expect((await f.updates.importPackage(Buffer.from('{"kind":"other"}'))).job.status).toBe('failed');expect(f.launched).toHaveLength(0);expect(f.calls()).toBe(0);
});
