import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Components} from '../server/src/components';
import {Engine} from '../server/src/engine';
import {VOICE_CATALOG,VoicePreparationOptions} from '../shared/src/voice-catalog';

let directory:string;
const instances:Components[]=[];
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'component-voices-'));});
afterEach(async()=>{const owned=instances.splice(0);for(const instance of owned)instance.shutdown();try{await Promise.all(owned.map(instance=>vi.waitFor(()=>expect(instance.isRunning()).toBe(false))));}finally{vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});}});

type ControlledMethods={
 packages:(catalog:unknown,signal:AbortSignal)=>Promise<void>;
 command:(executable:string,args:string[],signal:AbortSignal,timeout?:number)=>Promise<string>;
 whisper:(catalog:unknown,signal:AbortSignal)=>Promise<void>;
 pull:(model:string,catalog:unknown,signal:AbortSignal)=>Promise<void>;
};
async function controlled(failure?:string){
 const catalogPath=path.join(directory,'catalog.json');
 await writeFile(catalogPath,JSON.stringify({schemaVersion:1,components:{},models:{story:'qwen2.5:3b',vision:'qwen2.5vl:3b'}}));
 const models=path.join(directory,'models','voices');await mkdir(models,{recursive:true});
 const oldModel=path.join(models,'manual.onnx'),oldConfig=oldModel+'.json';
 await writeFile(oldModel,'MANUAL MODEL');await writeFile(oldConfig,'{"manual":"pronunciación editada"}');
 const fetcher=vi.fn<typeof fetch>(async()=>{throw Error('Unexpected network download');});
 const instance=new Components(new Engine(directory),{platform:'win32',catalogPath,request:fetcher});instances.push(instance);
 const methods=instance as unknown as ControlledMethods;
 vi.spyOn(methods,'packages').mockResolvedValue();
 const whisper=vi.spyOn(methods,'whisper').mockResolvedValue(),pull=vi.spyOn(methods,'pull').mockResolvedValue();
 let release=()=>{};
 const command=vi.spyOn(methods,'command').mockImplementation(async(_executable,args,signal)=>{
  if(args[0].endsWith('prepare_voices.py')){
   await new Promise<void>((resolve,reject)=>{
    release=resolve;signal.addEventListener('abort',()=>reject(signal.reason),{once:true});if(signal.aborted)reject(signal.reason);
   });
   signal.throwIfAborted();if(failure)throw Error(failure);
   const model=path.join(models,args.at(-1)!+'.onnx');await writeFile(model,'CONTROLLED MODEL');await writeFile(model+'.json','{}');
  }
  return '';
 });
 const saved=async()=>JSON.parse(await readFile(path.join(directory,'components-job.json'),'utf8'));
 const unchanged=async()=>{expect(await readFile(oldModel,'utf8')).toBe('MANUAL MODEL');expect(await readFile(oldConfig,'utf8')).toBe('{"manual":"pronunciación editada"}');};
 return {instance,command,fetcher,whisper,pull,saved,unchanged,release:()=>release()};
}

it('el catálogo y la petición solo permiten las cuatro voces conocidas, sin opciones de descarga',()=>{
 expect(VOICE_CATALOG.map(item=>item.id)).toEqual(['es_ES-davefx-medium','es_ES-sharvard-medium','es_MX-claude-high','es_AR-daniela-high']);
 for(const item of VOICE_CATALOG)expect(VoicePreparationOptions.parse({voice:item.id})).toEqual({voice:item.id});
 for(const voice of ['../manual','C:\\manual','es_ES-davefx-medium; echo unsafe','https://example.test/model.onnx','unknown'])expect(VoicePreparationOptions.safeParse({voice}).success).toBe(false);
 expect(VoicePreparationOptions.safeParse({voice:VOICE_CATALOG[0].id,url:'https://example.test/model.onnx'}).success).toBe(false);
});

it('rechaza identificadores inseguros y plataformas no admitidas antes de iniciar un trabajo',async()=>{
 const fixture=await controlled();
 await expect(fixture.instance.prepareVoice('../manual')).rejects.toMatchObject({status:400});
 const unsupported=new Components(new Engine(directory),{platform:'linux',request:fixture.fetcher});
 await expect(unsupported.prepareVoice('es_MX-claude-high')).rejects.toThrow('Windows');
 expect(fixture.instance.isRunning()).toBe(false);expect(fixture.command).not.toHaveBeenCalled();expect(fixture.fetcher).not.toHaveBeenCalled();
 await expect(fixture.saved()).rejects.toMatchObject({code:'ENOENT'});await fixture.unchanged();
});

it.each(VOICE_CATALOG)('prepara $id como trabajo asíncrono de voz y verifica ese mismo modelo',async({id})=>{
 const fixture=await controlled();
 const response=await fixture.instance.prepareVoice(id);expect(response.job).toMatchObject({status:'running',component:'voice'});
 await vi.waitFor(()=>expect(fixture.command).toHaveBeenCalledTimes(1));
 expect(fixture.command.mock.calls[0][1].slice(-3)).toEqual(['--directory',path.join(directory,'models','voices'),id]);
 // The phase checkpoint is queued atomically; command entry does not mean
 // that its durable write has completed on Windows. Wait for that same state.
 await vi.waitFor(async()=>expect(await fixture.saved()).toMatchObject({status:'running',component:'voice',phase:'voice-model'}));
 await expect(fixture.instance.prepareVoice('es_ES-davefx-medium')).rejects.toMatchObject({status:409});
 fixture.release();await vi.waitFor(()=>expect(fixture.instance.isRunning()).toBe(false));
 expect(await fixture.saved()).toMatchObject({status:'completed',component:'voice'});
 expect(fixture.command.mock.calls[1][1].at(-1)).toBe(path.join(directory,'models','voices',id+'.onnx'));
 expect(fixture.fetcher).not.toHaveBeenCalled();await fixture.unchanged();
});

it('persiste los errores de preparación y conserva los modelos y configuraciones anteriores',async()=>{
 const fixture=await controlled('Controlled preparation failure');await fixture.instance.prepareVoice('es_MX-claude-high');
 await vi.waitFor(()=>expect(fixture.command).toHaveBeenCalledTimes(1));fixture.release();
 await vi.waitFor(()=>expect(fixture.instance.isRunning()).toBe(false));
 expect(await fixture.saved()).toMatchObject({status:'failed',component:'voice',message:'Controlled preparation failure'});
 await fixture.unchanged();expect(fixture.fetcher).not.toHaveBeenCalled();
});

it('cancela la preparación seleccionada mediante el trabajo de componentes y conserva los modelos',async()=>{
 const fixture=await controlled();await fixture.instance.prepareVoice('es_AR-daniela-high');
 await vi.waitFor(()=>expect(fixture.command).toHaveBeenCalledTimes(1));fixture.instance.cancel();
 await vi.waitFor(()=>expect(fixture.instance.isRunning()).toBe(false));
 expect(await fixture.saved()).toMatchObject({status:'cancelled',component:'voice'});
 expect(fixture.command).toHaveBeenCalledTimes(1);await fixture.unchanged();
});

it.each(['voice','all'] as const)('la preparación principal %s conserva Davefx como voz predeterminada',async(name)=>{
 const fixture=await controlled();await fixture.instance.start(name);
 await vi.waitFor(()=>expect(fixture.command).toHaveBeenCalledTimes(1));
 expect(fixture.command.mock.calls[0][1].at(-1)).toBe('es_ES-davefx-medium');fixture.release();
 await vi.waitFor(()=>expect(fixture.instance.isRunning()).toBe(false));expect(await fixture.saved()).toMatchObject({status:'completed',component:name});
 expect(fixture.whisper).toHaveBeenCalledTimes(name==='all'?1:0);expect(fixture.pull).toHaveBeenCalledTimes(name==='all'?1:0);
});
