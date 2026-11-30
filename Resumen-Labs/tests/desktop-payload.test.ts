import {afterEach,beforeAll,expect,it} from 'vitest';
import {access,mkdtemp,readFile,readdir,rm,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawn,type ChildProcess} from 'node:child_process';
import {createServer} from 'node:net';
import {fileURLToPath,pathToFileURL} from 'node:url';

type BuildResult={directory:string;archive:string;files:number;bytes:number;sha256:string;uncompressedBytes:number};
type Builder={buildPayload:(options:{outDir:string;zipPath:string;buildClient:boolean})=>Promise<BuildResult>};
const root=fileURLToPath(new URL('..',import.meta.url));
let builder:Builder;
const folders:string[]=[],children:ChildProcess[]=[];
beforeAll(async()=>{builder=await import(pathToFileURL(path.join(root,'desktop','build-payload.mjs')).href) as Builder;});
afterEach(async()=>{
 await Promise.all(children.splice(0).map(child=>new Promise<void>(resolve=>{if(child.exitCode!==null){resolve();return;}child.once('close',()=>resolve());child.kill('SIGTERM');})));
 await Promise.all(folders.splice(0).map(folder=>rm(folder,{recursive:true,force:true})));
});
async function temp(){const folder=await mkdtemp(path.join(os.tmpdir(),'resumen-desktop-payload-'));folders.push(folder);return folder;}
async function port(){const server=createServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const number=(server.address() as {port:number}).port;await new Promise<void>(resolve=>server.close(()=>resolve()));return number;}
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

it('empaqueta sin dependencias externas, sirve interfaz y exporta un MP4 real desde la carpeta portable',async()=>{
 const folder=await temp(),result=await builder.buildPayload({outDir:path.join(folder,'payload'),zipPath:path.join(folder,'runtime.zip'),buildClient:false});
 expect(await readdir(result.directory)).not.toContain('node_modules');
 const manifest=JSON.parse(await readFile(path.join(result.directory,'payload-manifest.json'),'utf8'));
 expect(manifest.entryPoint).toBe('server/src/main.mjs');
 for(const file of manifest.files){
  expect(file.path).not.toContain('node_modules');expect(path.isAbsolute(file.path)).toBe(false);
  expect(digest(await readFile(path.join(result.directory,file.path)))).toBe(file.sha256);
 }
 expect(await readFile(path.join(result.directory,'server','python','transcribe.py'),'utf8')).toContain('WhisperModel');
 for(const resource of ['desktop/runtime-catalog.json','server/powershell/extract-archive.ps1','server/python/requirements-windows.lock']){
  const present=await access(path.join(root,resource)).then(()=>true,()=>false);
  if(present){
   const copied=await readFile(path.join(result.directory,resource)),source=await readFile(path.join(root,resource));
   if(resource.endsWith('.ps1')){
    expect(copied.subarray(0,3)).toEqual(Buffer.from([0xef,0xbb,0xbf]));
    expect(copied.toString('utf8').replace(/^\uFEFF/,'')).toBe(source.toString('utf8').replace(/^\uFEFF/,''));
   }else expect(copied).toEqual(source);
  }
 }
 const number=await port();
 const child=spawn(process.execPath,[path.join(result.directory,manifest.entryPoint)],{cwd:result.directory,env:{...process.env,ENGINE_PORT:String(number),RESUMEN_DATA_DIR:path.join(folder,'data')},stdio:['ignore','pipe','pipe'],windowsHide:true});children.push(child);
 let output='';child.stdout?.on('data',chunk=>{output=(output+chunk.toString()).slice(-8000);});child.stderr?.on('data',chunk=>{output=(output+chunk.toString()).slice(-8000);});
 const deadline=Date.now()+15000,base=`http://127.0.0.1:${number}`;
 while(true){
  try{const response=await fetch(base+'/api/health');if(response.ok)break;}catch{}
  if(child.exitCode!==null||Date.now()>deadline)throw Error('El servidor empaquetado no arrancó: '+output);
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 const health=await (await fetch(base+'/api/health')).json();expect(health.checks.ffmpeg.ok).toBe(true);expect(health.checks.ffprobe.ok).toBe(true);expect(health.checks.storage.ok).toBe(true);
 const page=await fetch(base+'/');expect(page.status).toBe(200);const html=await page.text(),asset=html.match(/src="([^"]+\.js)"/)?.[1];expect(asset).toBeTruthy();expect((await fetch(base+asset)).status).toBe(200);
 const diagnostics=await (await fetch(base+'/api/diagnostics')).json();expect(diagnostics.items.find((item:{id:string})=>item.id==='video').status).toBe('verified');expect(diagnostics.fullWorkflowVerified).toBe(false);
 const components=await fetch(base+'/api/components');
 expect(components.status).toBe(200);const state=await components.json();expect(Array.isArray(state.items)).toBe(true);expect(state.supported).toBe(process.platform==='win32');
},30000);

it('produce ZIP y manifest deterministas y conserva las carpetas ajenas',async()=>{
 const folder=await temp(),directory=path.join(folder,'payload'),zipPath=path.join(folder,'runtime.zip');
 const first=await builder.buildPayload({outDir:directory,zipPath,buildClient:false}),firstBytes=await readFile(zipPath);
 const second=await builder.buildPayload({outDir:directory,zipPath,buildClient:false});expect(second.sha256).toBe(first.sha256);expect(await readFile(zipPath)).toEqual(firstBytes);
 expect(firstBytes.readUInt32LE(0)).toBe(0x04034b50);expect(await readFile(zipPath+'.sha256','utf8')).toContain(first.sha256);
 const existing=path.join(folder,'my-files');await mkdir(existing);await writeFile(path.join(existing,'manual.txt'),'Conservar');
 await expect(builder.buildPayload({outDir:existing,zipPath,buildClient:false})).rejects.toThrow('No se sobrescribieron');
 expect(await readFile(path.join(existing,'manual.txt'),'utf8')).toBe('Conservar');
 await expect(builder.buildPayload({outDir:root,zipPath,buildClient:false})).rejects.toThrow('no deben reemplazar');
 await writeFile(path.join(directory,'manual.txt'),'Conservar dentro de paquete');
 await expect(builder.buildPayload({outDir:directory,zipPath,buildClient:false})).rejects.toThrow('añadidos manualmente');
 expect(await readFile(path.join(directory,'manual.txt'),'utf8')).toBe('Conservar dentro de paquete');
 const otherZip=path.join(folder,'manual.zip');await writeFile(otherZip,'Archivo de usuario');
 await expect(builder.buildPayload({outDir:path.join(folder,'another-payload'),zipPath:otherZip,buildClient:false})).rejects.toThrow('ZIP de salida ya existe');
 expect(await readFile(otherZip,'utf8')).toBe('Archivo de usuario');
},30000);
