import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Components} from '../server/src/components';
import {Engine} from '../server/src/engine';
let directory:string;const instances:Components[]=[];
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'resumen-studio-preparation-'));});
afterEach(async()=>{instances.splice(0).forEach(i=>i.shutdown());vi.restoreAllMocks();await rm(directory,{recursive:true,force:true});});
async function controlled(failSecond=false){
 const catalogPath=path.join(directory,'catalog.json');await writeFile(catalogPath,JSON.stringify({schemaVersion:1,components:{},models:{story:'qwen2.5:3b',vision:'qwen2.5vl:3b'}}));
 const modelDir=path.join(directory,'models','voices');await mkdir(modelDir,{recursive:true});const manual=path.join(modelDir,'manual.onnx');await writeFile(manual,'PRESERVE USER VOICE');
 for(const suffix of ['.onnx','.onnx.json'])await writeFile(path.join(modelDir,'es_ES-sharvard-medium'+suffix),'PRESERVE PREVIOUS SHARVARD'+suffix);
 const instance=new Components(new Engine(directory),{platform:'win32',catalogPath,request:async()=>{throw Error('No model download or inference is allowed in this controlled test');}});instances.push(instance);
 const methods=instance as unknown as {probe:()=>Promise<boolean>;packages:()=>Promise<void>;whisper:()=>Promise<void>;pull:()=>Promise<void>;command:(exe:string,args:string[],signal:AbortSignal)=>Promise<string>};
 vi.spyOn(methods,'probe').mockResolvedValue(true);vi.spyOn(methods,'packages').mockResolvedValue();
 vi.spyOn(methods,'whisper').mockImplementation(async()=>{const folder=path.join(directory,'models','small');await mkdir(folder,{recursive:true});for(const f of ['model.bin','config.json','tokenizer.json'])await writeFile(path.join(folder,f),'CONTROLLED');});
 const pull=vi.spyOn(methods,'pull');
 vi.spyOn(methods,'command').mockImplementation(async(_exe,args,signal)=>{signal.throwIfAborted();if(args[0].endsWith('prepare_voices.py')){const voice=args.at(-1)!;if(failSecond&&voice==='es_MX-claude-high')throw Error('Second voice unavailable');await writeFile(path.join(modelDir,voice+'.onnx'),'CONTROLLED '+voice);await writeFile(path.join(modelDir,voice+'.onnx.json'),'{}');}return '';});
 return {instance,pull,manual,modelDir,catalogPath};
}
it('prepares transcription and two distinct voices without downloading a local writer or deleting existing models',async()=>{
 const f=await controlled();expect((await f.instance.startStudio()).job.component).toBe('studio');await vi.waitFor(()=>expect(f.instance.isRunning()).toBe(false),{timeout:3000});
 const state=await f.instance.state();expect(state.job.status,state.job.message).toBe('completed');expect(state.studioReady).toBe(true);expect(state.recommendations).toMatchObject({transcription:'Whisper small · multilingüe',max:'Piper Davefx',rex:'Piper Claude · español de México'});expect(f.pull).not.toHaveBeenCalled();expect(await readFile(f.manual,'utf8')).toBe('PRESERVE USER VOICE');
 expect(await readFile(path.join(f.modelDir,'es_MX-claude-high.onnx'),'utf8')).toBe('CONTROLLED es_MX-claude-high');
 for(const suffix of ['.onnx','.onnx.json'])expect(await readFile(path.join(f.modelDir,'es_ES-sharvard-medium'+suffix),'utf8')).toBe('PRESERVE PREVIOUS SHARVARD'+suffix);
 await rm(path.join(f.modelDir,'es_MX-claude-high.onnx.json'));expect((await f.instance.state()).studioReady).toBe(false);
 const restarted=new Components(new Engine(directory),{platform:'linux',catalogPath:f.catalogPath});instances.push(restarted);expect((await restarted.state()).job).toMatchObject({status:'completed',component:'studio'});
});
it('keeps the first completed voice and user models when the second voice fails',async()=>{
 const f=await controlled(true);await f.instance.startStudio();await vi.waitFor(()=>expect(f.instance.isRunning()).toBe(false),{timeout:3000});
 const state=await f.instance.state();expect(state.job).toMatchObject({status:'failed',component:'studio',message:'Second voice unavailable'});expect(state.studioReady).toBe(false);expect(await readFile(path.join(f.modelDir,'es_ES-davefx-medium.onnx'),'utf8')).toContain('CONTROLLED');expect(await readFile(f.manual,'utf8')).toBe('PRESERVE USER VOICE');expect(f.pull).not.toHaveBeenCalled();
 for(const suffix of ['.onnx','.onnx.json'])expect(await readFile(path.join(f.modelDir,'es_ES-sharvard-medium'+suffix),'utf8')).toBe('PRESERVE PREVIOUS SHARVARD'+suffix);
});
