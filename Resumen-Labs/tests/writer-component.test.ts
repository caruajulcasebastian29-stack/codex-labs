import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Components} from '../server/src/components';
import {Engine} from '../server/src/engine';
import {ComponentsRequest,LOCAL_WRITER_MODEL} from '../shared/src/components';
import {primaryComponentsReady} from '../client/src/PreparationPanel';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'writer-component-'));});
afterEach(async()=>{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
async function oldCatalog(){
 const file=path.join(directory,'catalog.json');
 await writeFile(file,JSON.stringify({schemaVersion:1,components:{},models:{story:'qwen2.5:3b',vision:'qwen2.5vl:3b'}}));
 return file;
}
function localRuntime({version='0.40.14',installed=[] as string[],probeStatus=200,probeDone=true}={}){
 const models=new Set(installed);
 const fetcher=vi.fn<typeof fetch>(async(url,options)=>{
  const endpoint=String(url).split('/').at(-1);
  if(endpoint==='version')return Response.json({version});
  if(endpoint==='tags')return Response.json({models:[...models].map(name=>({name}))});
  if(endpoint==='pull'){
   const body=JSON.parse(options!.body as string);models.add(body.model);
   return new Response('{"status":"success"}\n');
  }
  if(endpoint==='generate')return Response.json({done:probeDone,response:'Sí'}, {status:probeStatus});
  throw Error('Unexpected component request: '+endpoint);
 });
 const bodies=(endpoint:string)=>fetcher.mock.calls.filter(([url])=>String(url).endsWith('/'+endpoint)).map(([,options])=>JSON.parse(options!.body as string));
 return {fetcher,bodies};
}
async function finished(components:Components){await vi.waitFor(()=>expect(components.isRunning()).toBe(false),{timeout:3000});return components.state();}

it('la pantalla mantiene listos los componentes principales aunque falten ambos modelos opcionales',()=>{
 const items=['python','whisper','voice','ollama','story-model','writer-model','vision-model'].map(id=>({id:id as Exclude<import('../shared/src/components').ComponentName,'all'>,label:id,ready:!['writer-model','vision-model'].includes(id),message:''}));
 expect(primaryComponentsReady(items)).toBe(true);
 expect(primaryComponentsReady(items.map(item=>({...item,ready:item.id==='story-model'?false:item.ready})))).toBe(false);
 expect(primaryComponentsReady([])).toBe(false);
});

it('prepara solo el redactor con un catálogo antiguo sin modificarlo ni tocar los datos existentes',async()=>{
 const catalogPath=await oldCatalog(),catalogBytes=await readFile(catalogPath),marker=path.join(directory,'saved-checkpoint.json');
 await writeFile(marker,'{"preserve":"existing story and cached work"}');
 const original=await readFile(marker),runtime=localRuntime();
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});
 expect(ComponentsRequest.parse({name:'writer-model'})).toEqual({name:'writer-model'});
 await components.start('writer-model');const state=await finished(components);
 expect(state.job.status,state.job.message).toBe('completed');
 expect(runtime.bodies('pull')).toEqual([{model:LOCAL_WRITER_MODEL,stream:true}]);
 expect(runtime.bodies('generate')).toEqual([{model:LOCAL_WRITER_MODEL,prompt:'Responde con una palabra.',stream:false,keep_alive:0,think:false,options:{num_ctx:8192,num_predict:1}}]);
 expect(state.items.find(item=>item.id==='writer-model')?.ready).toBe(true);
 expect(state.items.find(item=>item.id==='story-model')?.ready).toBe(false);
 expect(state.items.find(item=>item.id==='vision-model')?.ready).toBe(false);
 expect(await readFile(catalogPath)).toEqual(catalogBytes);expect(await readFile(marker)).toEqual(original);
});

it('la preparación principal conserva el modelo factual y deja el redactor opcional sin descargar',async()=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime({installed:['qwen2.5:3b']});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});
 const preparation=components as unknown as {whisper:()=>Promise<void>;voice:()=>Promise<void>};
 const whisper=vi.spyOn(preparation,'whisper').mockResolvedValue(),voice=vi.spyOn(preparation,'voice').mockResolvedValue();
 await components.start('all');const state=await finished(components);
 expect(state.job.status,state.job.message).toBe('completed');expect(whisper).toHaveBeenCalledOnce();expect(voice).toHaveBeenCalledOnce();
 expect(runtime.bodies('pull')).toEqual([]);
 expect(runtime.bodies('generate')).toEqual([{model:'qwen2.5:3b',prompt:'Responde con una palabra.',stream:false,keep_alive:0,options:{num_ctx:1024,num_predict:1}}]);
 expect(state.items.find(item=>item.id==='writer-model')?.ready).toBe(false);
 expect(state.items.find(item=>item.id==='story-model')?.ready).toBe(true);
});

it.each(['0.8.9','0.8.100','unknown'])('un motor externo incompatible (%s) conserva sus modelos y ofrece reintentar desde el botón',async version=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime({version,installed:[LOCAL_WRITER_MODEL,'qwen2.5:3b']});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});
 await components.start('writer-model');const state=await finished(components);
 expect(state.job.status).toBe('failed');expect(state.job.message).toContain('0.9.0');expect(state.job.message).toContain('Preparar este componente');
 expect(state.items.find(item=>item.id==='writer-model')).toMatchObject({ready:false,message:state.job.message});
 expect(state.items.find(item=>item.id==='story-model')?.ready).toBe(true);
 expect(runtime.bodies('pull')).toEqual([]);expect(runtime.bodies('generate')).toEqual([]);
 expect(runtime.fetcher.mock.calls.every(([url])=>['version','tags'].includes(String(url).split('/').at(-1)!))).toBe(true);
});

it.each(['0.9.0','0.40.14','1.0.0'])('admite el control de pensamiento con Ollama %s sin descargar de nuevo el modelo',async version=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime({version,installed:[LOCAL_WRITER_MODEL]});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});
 await components.start('writer-model');const state=await finished(components);
 expect(state.job.status,state.job.message).toBe('completed');expect(runtime.bodies('pull')).toEqual([]);
 expect(runtime.bodies('generate')[0]).toMatchObject({model:LOCAL_WRITER_MODEL,think:false,keep_alive:0});
});

it.each([{probeStatus:500,probeDone:true},{probeStatus:200,probeDone:false}])('no anuncia preparación terminada cuando el modelo no responde completamente ($probeStatus, $probeDone)',async options=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime({...options,installed:[LOCAL_WRITER_MODEL]});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});
 await components.start('writer-model');const state=await finished(components);
 expect(state.job.status).toBe('failed');expect(runtime.bodies('generate')).toHaveLength(1);
 expect(state.items.find(item=>item.id==='writer-model')).toMatchObject({ready:false,message:state.job.message});
 const reopened=await new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher}).state();
 expect(reopened.items.find(item=>item.id==='writer-model')?.ready).toBe(false);
 expect(runtime.bodies('pull')).toEqual([]);
});


it.each(['late','timeout'])('reintenta el catálogo tras una descarga confirmada: %s',async failure=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime();const original=runtime.fetcher.getMockImplementation()!;let pulled=false,verificationReads=0;
 runtime.fetcher.mockImplementation(async(url,options)=>{
  if(String(url).endsWith('/tags')&&pulled&&verificationReads++===0){if(failure==='timeout')throw new DOMException('Probe timed out','TimeoutError');return Response.json({models:[]});}
  const response=await original(url,options);if(String(url).endsWith('/pull'))pulled=true;return response;
 });
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});await components.start('writer-model');const state=await finished(components);
 expect(state.job.status,state.job.message).toBe('completed');expect(verificationReads).toBeGreaterThanOrEqual(2);expect(runtime.bodies('pull')).toHaveLength(1);expect(runtime.bodies('generate')).toHaveLength(1);
});

it('rechaza un catálogo que sigue sin confirmar el modelo, sin iniciar una inferencia',async()=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime();const original=runtime.fetcher.getMockImplementation()!;let pulled=false,reads=0;
 runtime.fetcher.mockImplementation(async(url,options)=>{if(String(url).endsWith('/tags')&&pulled){reads++;return Response.json({models:[]});}const response=await original(url,options);if(String(url).endsWith('/pull'))pulled=true;return response;});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});await components.start('writer-model');const state=await finished(components);
 expect(state.job.status).toBe('failed');expect(state.job.message).toContain('tres comprobaciones');expect(reads).toBe(4);expect(runtime.bodies('generate')).toHaveLength(0);
});

it('no acepta una descarga sin mensaje final aunque aparezca en el catálogo',async()=>{
 const catalogPath=await oldCatalog(),runtime=localRuntime();const original=runtime.fetcher.getMockImplementation()!;
 runtime.fetcher.mockImplementation(async(url,options)=>{const response=await original(url,options);return String(url).endsWith('/pull')?new Response('{"status":"pulling manifest"}\n'):response;});
 const components=new Components(new Engine(directory),{platform:'win32',catalogPath,request:runtime.fetcher});await components.start('writer-model');const state=await finished(components);
 expect(state.job.status).toBe('failed');expect(state.job.message).toContain('confirmación final');expect(runtime.bodies('generate')).toHaveLength(0);
});
