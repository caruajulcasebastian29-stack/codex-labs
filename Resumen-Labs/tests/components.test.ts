import {it,expect,beforeEach,afterEach,vi} from 'vitest';
import {mkdtemp,readFile,writeFile,rm,stat,mkdir,statfs} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {Components,downloadVerified,safeArchivePath} from '../server/src/components';
import {Engine} from '../server/src/engine';
import {ComponentsRequest} from '../shared/src/components';
vi.mock('node:fs/promises',async original=>({...await original<typeof import('node:fs/promises')>(),statfs:vi.fn()}));
let directory:string;
beforeEach(async()=>{vi.mocked(statfs).mockResolvedValue({bavail:8*1024**3,bsize:1} as any);vi.stubEnv('RESUMEN_EVIDENCE_MODEL_DIR',process.env.RESUMEN_EVIDENCE_MODEL_DIR);directory=await mkdtemp(path.join(os.tmpdir(),'components-'));});
afterEach(async()=>{vi.unstubAllEnvs();await rm(directory,{recursive:true,force:true});});
const content=Buffer.from('a verified component archive fixture');
const hash=(input:Uint8Array)=>createHash('sha256').update(input).digest('hex');
const target=()=>path.join(directory,'component.zip');
const request=(body:BodyInit,status=200,headers:Record<string,string>={})=>vi.fn<typeof fetch>(async()=>new Response(body,{status,headers}));
const catalog=async()=>{
 const file=path.join(directory,'catalog.json');
 await writeFile(file,JSON.stringify({schemaVersion:1,components:{python:{version:'3.12.10',url:'https://example.test/python.zip',sha256:hash(content),filename:'python.zip',archive:'zip',extractDirectory:'tools',executable:'python.exe'},vcredist:{version:'14.44.35211.0',url:'https://example.test/VC_redist.x64.exe',sha256:hash(content),filename:'VC_redist.x64.exe',archive:'exe',extractDirectory:'',executable:'VC_redist.x64.exe'}},models:{story:'qwen2.5:3b',vision:'qwen2.5vl:3b'}}));
 return file;
};
function isolatedSyntaxCommands(components:Components){
 let created=false,prepared=false;vi.stubEnv('RESUMEN_SYNTAX_PYTHON','');
 vi.spyOn(components as any,'evidenceReady').mockResolvedValue(true);vi.spyOn(components as any,'prepareEvidence').mockResolvedValue(undefined);
 const syntax=path.join(directory,'runtimes','syntax','Scripts','python.exe');
 return vi.spyOn(components as any,'command').mockImplementation(async(...args:unknown[])=>{
  const [executable,parameters]=args as [string,string[]];
  if(executable===syntax){
   if(parameters.includes('install')){prepared=true;return '';}
   if(parameters[0]==='-c'?!prepared:!created)throw Error('Not prepared');
  }
  if(parameters[1]==='venv'){created=true;await mkdir(path.dirname(syntax),{recursive:true});await writeFile(syntax,'controlled fixture, never executed');}
  return '';
 });
}

it('conserva caracteres españoles en los conductos Python privados de Windows',async()=>{
 for(const name of ['PYTHONUTF8','PYTHONIOENCODING','PYTHON_PATH','PIPER_PYTHON_PATH','WHISPER_MODEL_DIR','PIPER_VOICES_DIR'])vi.stubEnv(name,'prior-test-value');
 const python=path.join(directory,'runtimes','ai','Scripts','python.exe');await mkdir(path.dirname(python),{recursive:true});await writeFile(python,'not executed');
 const components=new Components(new Engine(directory),{platform:'win32'});await components.initializeRuntime();
 expect(process.env.PYTHONUTF8).toBe('1');expect(process.env.PYTHONIOENCODING).toBe('utf-8');
 expect(process.env.PYTHON_PATH).toBe(python);expect(process.env.PIPER_PYTHON_PATH).toBe(python);
 expect(process.env.WHISPER_MODEL_DIR).toBe('prior-test-value');
});

it('descarga por flujo, comprueba SHA256 y reutiliza únicamente el archivo verificado',async()=>{
 const fetcher=request(content,200,{'Content-Length':String(content.length)}),progress:{bytes:number;totalBytes:number|null}[]=[];
 await downloadVerified('https://example.test/verified.zip',hash(content),target(),new AbortController().signal,p=>progress.push(p),fetcher);
 expect(await readFile(target())).toEqual(content);expect(progress.at(-1)).toEqual({bytes:content.length,totalBytes:content.length});
 await downloadVerified('https://example.test/verified.zip',hash(content),target(),new AbortController().signal,undefined,fetcher);
 expect(fetcher).toHaveBeenCalledTimes(1);
});
it('retoma una descarga parcial solamente cuando el intervalo coincide',async()=>{
 const first=content.subarray(0,7);await writeFile(target()+'.part',first);
 const fetcher=request(content.subarray(7),206,{'Content-Range':`bytes 7-${content.length-1}/${content.length}`,'Content-Length':String(content.length-7)});
 await downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,fetcher);
 expect((fetcher.mock.calls[0][1]?.headers as Record<string,string>).Range).toBe('bytes=7-');
 expect(await readFile(target())).toEqual(content);
 await expect(stat(target()+'.part')).rejects.toMatchObject({code:'ENOENT'});
});
it('escribe todos los bytes de varios fragmentos grandes',async()=>{
 const chunks=[Buffer.alloc(2*1024*1024,17),Buffer.alloc(3*1024*1024,29),Buffer.alloc(19,53)],expected=Buffer.concat(chunks);
 const fetcher=vi.fn<typeof fetch>(async()=>new Response(new ReadableStream({pull(stream){const next=chunks.shift();if(next)stream.enqueue(next);else stream.close();}})));
 await downloadVerified('https://example.test/component.zip',hash(expected),target(),new AbortController().signal,undefined,fetcher);
 expect(hash(await readFile(target()))).toBe(hash(expected));expect((await stat(target())).size).toBe(expected.length);
});
it('usa el total declarado del intervalo y rechaza extremos inválidos antes de escribir',async()=>{
 await writeFile(target()+'.part',content.subarray(0,7));
 for(const range of [`bytes 7-6/${content.length}`,`bytes 7-${content.length}/${content.length}`,'bytes 7-99999999999999999999/999999999999999999999']){
  await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,request(content.subarray(7),206,{'Content-Range':range}))).rejects.toThrow('intervalo');
  expect(await readFile(target()+'.part')).toEqual(content.subarray(0,7));
 }
 const progress:{bytes:number;totalBytes:number|null}[]=[];
 await downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,p=>progress.push(p),request(content.subarray(7),206,{'Content-Range':`bytes 7-${content.length-1}/${content.length}`}));
 expect(progress.at(-1)).toEqual({bytes:content.length,totalBytes:content.length});
});
it('reinicia de forma segura si el servidor ignora Range, sin añadir bytes repetidos',async()=>{
 await writeFile(target()+'.part',content.subarray(0,7));
 await downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,request(content));
 expect(await readFile(target())).toEqual(content);
});
it('rechaza un intervalo incoherente y conserva el avance sin mezclar datos',async()=>{
 const first=content.subarray(0,7);await writeFile(target()+'.part',first);
 const fetcher=request(content.subarray(5),206,{'Content-Range':`bytes 5-${content.length-1}/${content.length}`});
 await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,fetcher)).rejects.toThrow('intervalo');
 expect(await readFile(target()+'.part')).toEqual(first);await expect(stat(target())).rejects.toMatchObject({code:'ENOENT'});
});
it('nunca instala bytes con hash distinto y permite volver a descargar',async()=>{
 await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,request('corrupt'))).rejects.toThrow('SHA256');
 await expect(stat(target())).rejects.toMatchObject({code:'ENOENT'});await expect(stat(target()+'.part')).rejects.toMatchObject({code:'ENOENT'});
 await downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,request(content));
 expect(await readFile(target())).toEqual(content);
});
it('conserva un fragmento al cancelar y no lo anuncia como archivo instalado',async()=>{
 const controller=new AbortController();
 const fetcher=vi.fn<typeof fetch>(async()=>new Response(new ReadableStream({start(stream){stream.enqueue(content.subarray(0,7));stream.enqueue(content.subarray(7));stream.close();}})));
 await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),controller.signal,p=>{if(p.bytes>=7)controller.abort();},fetcher)).rejects.toThrow();
 expect((await stat(target()+'.part')).size).toBeGreaterThan(0);await expect(stat(target())).rejects.toMatchObject({code:'ENOENT'});
});
it('cierra el flujo pendiente al cancelar sin borrar el parcial',async()=>{
 const controller=new AbortController(),cancel=vi.fn();
 const fetcher=vi.fn<typeof fetch>(async()=>new Response(new ReadableStream({start(stream){stream.enqueue(content.subarray(0,7));},cancel})));
 await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),controller.signal,p=>{if(p.bytes>=7)controller.abort();},fetcher)).rejects.toThrow();
 expect(cancel).toHaveBeenCalledTimes(1);expect(await readFile(target()+'.part')).toEqual(content.subarray(0,7));
});
it('promueve un parcial ya completo sin volver a solicitarlo',async()=>{
 await writeFile(target()+'.part',content);const fetcher=request(content);
 await downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,fetcher);
 expect(fetcher).not.toHaveBeenCalled();expect(await readFile(target())).toEqual(content);
});
it('exige HTTPS y rechaza credenciales incrustadas o rutas que escapen del paquete',async()=>{
 const fetcher=request(content);
 for(const url of ['http://example.test/a','https://user:password@example.test/a'])await expect(downloadVerified(url,hash(content),target(),new AbortController().signal,undefined,fetcher)).rejects.toThrow('HTTPS');
 for(const name of ['../other','a/../../other','C:\\outside','C:relative','\\\\host\\share','/absolute','a\0b'])expect(()=>safeArchivePath(directory,name)).toThrow('ruta');
 expect(safeArchivePath(directory,'tools/python.exe')).toBe(path.join(directory,'tools','python.exe'));expect(fetcher).not.toHaveBeenCalled();
});
it('en Linux informa que la preparación de Windows no está ejecutada, sin descargar ni inventar éxito',async()=>{
 const fetcher=request(content),components=new Components(new Engine(directory),{platform:'linux',request:fetcher});
 const state=await components.state();expect(state.supported).toBe(false);expect(state.items).toHaveLength(7);expect(state.items.every(item=>!item.ready)).toBe(true);expect(state.job.status).toBe('idle');
 await expect(components.start('all')).rejects.toThrow('Windows');expect(fetcher).not.toHaveBeenCalled();
});
it('rechaza la preparación con poco espacio sin descargar ni tocar proyectos',async()=>{
 vi.mocked(statfs).mockResolvedValue({bavail:1024,bsize:1} as any);await writeFile(path.join(directory,'project-marker'),'keep');
 const fetcher=request(content),components=new Components(new Engine(directory),{platform:'win32',catalogPath:await catalog(),request:fetcher});await components.start('vision-model');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 expect(fetcher).not.toHaveBeenCalled();expect((await components.state()).job.message).toContain('2 GB');expect(await readFile(path.join(directory,'project-marker'),'utf8')).toBe('keep');
});
it('rechaza un verificador de imágenes con huella incorrecta y conserva los datos de voz',async()=>{
 const fetcher=request('corrupt model'),components=new Components(new Engine(directory),{platform:'win32',request:fetcher});await writeFile(path.join(directory,'voice-marker'),'keep');
 await expect((components as any).prepareEvidence(new AbortController().signal)).rejects.toThrow('SHA256');expect(fetcher.mock.calls[0][0]).toContain('/resolve/ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e/onnx/model.onnx');expect(await readFile(path.join(directory,'voice-marker'),'utf8')).toBe('keep');
});
it('la API solo acepta componentes conocidos y no opciones de descarga o comandos',()=>{
 expect(ComponentsRequest.parse({name:'all'})).toEqual({name:'all'});
 expect(ComponentsRequest.safeParse({name:'python',url:'https://example.test/untrusted.exe'}).success).toBe(false);
 expect(ComponentsRequest.safeParse({name:'arbitrary-command'}).success).toBe(false);
});
it('un cierre durante preparación se muestra como interrumpido al reabrir, conservando el estado y archivos',async()=>{
 const saved={status:'running',component:'whisper',phase:'whisper-model',message:'Descargando',progress:17,bytes:100,totalBytes:1000};
 const file=path.join(directory,'components-job.json');await writeFile(file,JSON.stringify(saved));await writeFile(path.join(directory,'user-project-marker'),'keep');
 const components=new Components(new Engine(directory),{platform:'linux'}),state=await components.state();
 expect(state.job.status).toBe('interrupted');expect(state.job.component).toBe('whisper');expect(state.job.message).toContain('se interrumpió');
 expect(JSON.parse(await readFile(file,'utf8'))).toEqual(saved);expect(await readFile(path.join(directory,'user-project-marker'),'utf8')).toBe('keep');
});
it('un estado de preparación dañado no inventa éxito ni borra los datos guardados',async()=>{
 const file=path.join(directory,'components-job.json');await writeFile(file,'invalid JSON');
 const state=await new Components(new Engine(directory),{platform:'linux'}).state();
 expect(state.job.status).toBe('failed');expect(state.items.every(item=>!item.ready)).toBe(true);expect(await readFile(file,'utf8')).toBe('invalid JSON');
});
it('guarda la etapa activa y la cancelación final sin sobrescribirlas con checkpoints antiguos',async()=>{
 const catalogPath=await catalog(),partial=path.join(directory,'downloads',hash(content).slice(0,16)+'-python.zip.part');
 await mkdir(path.dirname(partial),{recursive:true});await writeFile(partial,content.subarray(0,7));
 await writeFile(path.join(directory,'user-project-marker'),'keep');
 const fetcher=vi.fn<typeof fetch>((_url,options)=>new Promise((_resolve,reject)=>{
  const signal=options!.signal!;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});if(signal.aborted)reject(signal.reason);
 }));
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher}),jobFile=path.join(directory,'components-job.json');
 try{
  await components.start('python');
  await vi.waitFor(async()=>{expect(JSON.parse(await readFile(jobFile,'utf8')).phase).toBe('downloading');});
  const reopened=await new Components(new Engine(directory),{platform:'linux'}).state();
  expect(reopened.job.status).toBe('interrupted');expect(reopened.job.phase).toBe('downloading');expect(reopened.job.component).toBe('python');
  components.cancel();await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
  const saved=JSON.parse(await readFile(jobFile,'utf8'));expect(saved.status).toBe('cancelled');expect(saved.component).toBe('python');
  expect(await readFile(partial)).toEqual(content.subarray(0,7));expect(await readFile(path.join(directory,'user-project-marker'),'utf8')).toBe('keep');
  expect((await new Components(new Engine(directory),{platform:'linux'}).state()).job.status).toBe('cancelled');
 }finally{components.shutdown();}
});
it('un catálogo incompleto falla con un estado persistido y no descarga componentes alternativos',async()=>{
 const catalogPath=path.join(directory,'invalid-catalog.json');await writeFile(catalogPath,'{}');const fetcher=request(content);
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});
 await components.start('all');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 expect(JSON.parse(await readFile(path.join(directory,'components-job.json'),'utf8'))).toMatchObject({status:'failed',component:'all'});expect(fetcher).not.toHaveBeenCalled();
});
it('admite el prerrequisito EXE del bootstrap, pero nunca ejecuta un EXE como archivo ZIP de Python',async()=>{
 const catalogPath=await catalog(),value=JSON.parse(await readFile(catalogPath,'utf8'));value.components.python.archive='exe';await writeFile(catalogPath,JSON.stringify(value));
 const fetcher=request(content),components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});
 await components.start('python');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 const saved=JSON.parse(await readFile(path.join(directory,'components-job.json'),'utf8'));expect(saved.status).toBe('failed');expect(saved.message).toContain('ZIP');expect(fetcher).not.toHaveBeenCalled();
});
it.each([{status:200,result:{done:true,response:'Sí'},expected:'completed'},{status:500,result:{error:'requires more system memory'},expected:'failed'},{status:200,result:{done:false,response:'incompleta'},expected:'failed'}])('exige una respuesta confirmada en la comprobación del modelo ($status, $expected)',async({status,result,expected})=>{
 const catalogPath=await catalog();
 const fetcher=vi.fn<typeof fetch>(async(url)=>{
  const endpoint=String(url).split('/').at(-1);
  if(endpoint==='version')return Response.json({version:'0.40.14'});
  if(endpoint==='tags')return Response.json({models:[{name:'qwen2.5:3b'}]});
  if(endpoint==='generate')return Response.json(result,{status});
  throw Error('unexpected request');
 });
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});
 await components.start('story-model');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 const saved=JSON.parse(await readFile(path.join(directory,'components-job.json'),'utf8'));expect(saved.status).toBe(expected);
 const generated=fetcher.mock.calls.find(([url])=>String(url).endsWith('/generate'));expect(generated).toBeDefined();
 expect(JSON.parse(generated![1]!.body as string)).toMatchObject({model:'qwen2.5:3b',stream:false,keep_alive:0,options:{num_predict:1,num_ctx:1024}});
});
it('prepara el analizador en un entorno aislado de las voces y el observador visual desde el botón de sincronización',async()=>{
 const catalogPath=await catalog(),models=new Set(['qwen2.5vl:3b']);
 const fetcher=vi.fn<typeof fetch>(async(url,init)=>{
  const endpoint=String(url).split('/').at(-1);
  if(endpoint==='version')return Response.json({version:'0.40.14'});
  if(endpoint==='tags')return Response.json({models:[...models].map(name=>({name}))});
  if(endpoint==='pull'){models.add(JSON.parse(init!.body as string).model);return new Response('{"status":"success"}\n');}
  if(endpoint==='generate')return Response.json({done:true,response:'Sí'});
  throw Error('Unexpected request');
 });
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});
 const command=isolatedSyntaxCommands(components);
 expect((await components.state()).items.find(item=>item.id==='vision-model')!.ready).toBe(false);
 await components.start('vision-model');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 expect(JSON.parse(await readFile(path.join(directory,'components-job.json'),'utf8')).status).toBe('completed');
 expect((await components.state()).items.find(item=>item.id==='vision-model')!.ready).toBe(true);
 expect(fetcher.mock.calls.filter(([url])=>String(url).endsWith('/generate')).map(([,init])=>JSON.parse(init!.body as string).model)).toEqual(['qwen2.5vl:3b']);
 const install=command.mock.calls.find(([,args])=>(args as string[]).includes('install'))!;
 expect(install[0]).toBe(path.join(directory,'runtimes','syntax','Scripts','python.exe'));expect(install[1]).toEqual(expect.arrayContaining(['--require-hashes','--only-binary=:all:']));expect((install[1] as string[]).at(-1)).toContain('requirements-syntax-windows.lock');
 expect(process.env.RESUMEN_SYNTAX_PYTHON).toBe(install[0]);
});
it('mantiene habilitado el reintento de sincronización si un modelo registrado no puede completar su comprobación',async()=>{
 const catalogPath=await catalog(),fetcher=vi.fn<typeof fetch>(async(url)=>{
  const endpoint=String(url).split('/').at(-1);
  if(endpoint==='version')return Response.json({version:'0.40.14'});
  if(endpoint==='tags')return Response.json({models:[{name:'qwen3:4b'},{name:'qwen2.5vl:3b'}]});
  if(endpoint==='generate')return Response.json({done:false,response:''});
  throw Error('Unexpected request');
 });
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});isolatedSyntaxCommands(components);await components.start('vision-model');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));
 const state=await components.state();expect(state.job.status).toBe('failed');expect(state.items.find(item=>item.id==='vision-model')!.ready).toBe(false);
});
it('rechaza una redirección que intenta quitar TLS antes de escribir los bytes',async()=>{
 const response=new Response(content);Object.defineProperty(response,'url',{value:'http://example.test/untrusted'});
 const fetcher=vi.fn<typeof fetch>(async()=>response);
 await expect(downloadVerified('https://example.test/component.zip',hash(content),target(),new AbortController().signal,undefined,fetcher)).rejects.toThrow('TLS');
 await expect(stat(target())).rejects.toMatchObject({code:'ENOENT'});await expect(stat(target()+'.part')).rejects.toMatchObject({code:'ENOENT'});
});

it('does not launch readiness imports while preparation is changing the runtime',async()=>{
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath:await catalog()});
 let release!:()=>void;const gate=new Promise<void>(resolve=>{release=resolve;});
 const preparing=vi.spyOn(components as any,'ensurePython').mockImplementation(async()=>gate);
 const probe=vi.spyOn(components as any,'probe').mockResolvedValue(false);
 await components.start('python');await vi.waitFor(()=>expect(preparing).toHaveBeenCalled());
 try{const state=await components.state();expect(state.job.status).toBe('running');expect(probe).not.toHaveBeenCalled();expect(state.items.some(i=>i.ready)).toBe(false);}
 finally{release();await vi.waitFor(()=>expect(components.isRunning()).toBe(false));}
});
it('discards a readiness read begun before preparation instead of returning stale items with completed status',async()=>{
 const fetcher=vi.fn<typeof fetch>(async url=>String(url).endsWith('/version')?Response.json({version:'0.40.14'}):Response.json({models:[]}));
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath:await catalog(),request:fetcher});
 vi.spyOn(components as any,'ensurePython').mockResolvedValue(undefined);vi.spyOn(components as any,'exists').mockResolvedValue(true);vi.spyOn(components as any,'evidenceReady').mockResolvedValue(true);
 let release!:()=>void,entered!:()=>void;const blocked=new Promise<void>(r=>{release=r;}),began=new Promise<void>(r=>{entered=r;});
 const probe=vi.spyOn(components as any,'probe').mockResolvedValue(true);probe.mockImplementationOnce(async()=>{entered();await blocked;return false;});
 const oldRead=components.state();await began;await components.start('python');await vi.waitFor(()=>expect(components.isRunning()).toBe(false));release();
 const state=await oldRead;expect(state.job.status).toBe('completed');expect(state.items.find(i=>i.id==='whisper')?.ready).toBe(true);expect(state.items.find(i=>i.id==='voice')?.ready).toBe(true);expect(probe.mock.calls.length).toBeGreaterThan(1);
});
