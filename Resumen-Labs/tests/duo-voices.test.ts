import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,open,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {randomUUID,createHash} from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import {Engine} from '../server/src/engine';
import type {Projects} from '../server/src/projects';
import type {Scripts,ScriptResult} from '../server/src/script';
import {audioKey,command,flattenScriptUnits,narrationSrt,VoiceOptions,Voices,type VoiceOptionsType,type VoiceProvider} from '../server/src/voices';

let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'duo-voices-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
const installed=[0,1,2].map(speaker=>({id:`test~${speaker}`,name:`Voz ${speaker}`,language:'es',speaker,modelPath:'unused'}));

async function fixture(){
 const folder=path.join(directory,'p');await mkdir(folder);
 const turns=[
  {id:'turn-1',speaker:'gato',kind:'story',intent:'curious',action:'point',text:'Al llegar, Ana encuentra el camino cerrado.'},
  {id:'turn-2',speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:'Gran día para estrenar las piernas.'},
  {id:'turn-3',speaker:'gato',kind:'story',intent:'confident',action:'talk',text:'Decide regresar al pueblo.'},
 ] as const;
 const script:ScriptResult={version:1,projectId:'p',revision:randomUUID(),sourceHash:'x',createdAt:'2026',reviewedAt:'2026',options:{model:'m',format:'youtube',targetSeconds:60,wordsPerMinute:160,sourceHash:'x',eventIds:['one','two'],narratorMode:'duo'},segments:[
  {id:'one',eventId:'one',text:turns.map(turn=>turn.text).join(' '),turns:turns.map(turn=>({...turn})),start:10,end:21,sourceRanges:[{start:10,end:11},{start:20,end:21}],evidence:['a'],edited:false},
  {id:'two',eventId:'two',text:'Antes de irse, guarda la carta.',start:30,end:33,evidence:['b'],edited:false},
 ]};
 const calls:{voice:string;text:string;delivery:string|undefined}[]=[];
 const provider:VoiceProvider={ready:async()=>true,list:async()=>installed,signature:async voice=>'hash-'+voice.id,synthesize:async(voice,text,_speed,output,signal,delivery)=>{
  calls.push({voice:voice.id,text,delivery});
  await command('ffmpeg',['-v','error','-y','-f','lavfi','-i',`sine=frequency=${330+voice.speaker*220}:duration=${.08+voice.speaker*.03}`,'-c:a','pcm_s16le',output],signal);
 }};
 const projects={get:async()=>({duration:90}),folder:()=>folder} as unknown as Projects;
 const scripts={state:async()=>({job:{status:'completed'},result:script,stale:false})} as unknown as Scripts;
 const engine=new Engine(directory),voices=new Voices(engine,projects,scripts,provider);
 const options:VoiceOptionsType={revision:script.revision,voice:'test~0',cast:{gato:'test~0',burro:'test~1'},speed:1,overrides:[]};
 return {folder,script,provider,voices,options,calls,reopen:()=>new Voices(engine,projects,scripts,provider)};
}
async function finish(voices:Voices){
 for(let i=0;i<1000;i++){const state=await voices.state('p');if(state.job.status!=='running')return state;await new Promise(resolve=>setTimeout(resolve,10));}
 throw Error('La narración no terminó.');
}

it('aplana turnos con identidad estable y fuentes originales; conserva los párrafos antiguos',async()=>{
 const f=await fixture(),units=flattenScriptUnits(f.script);
 expect(units.map(unit=>unit.id)).toEqual(['one:turn-1','one:turn-2','one:turn-3','two']);
 for(const unit of units.slice(0,3))expect(unit).toMatchObject({parentId:'one',start:10,end:21,sourceRanges:[{start:10,end:11},{start:20,end:21}]});
 expect(units[1]).toMatchObject({speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:f.script.segments[0].turns![1].text});
 expect(units[3]).toEqual({id:'two',text:'Antes de irse, guarda la carta.',start:30,end:33});
 const state=await f.voices.state('p');expect(state.paragraphs[1]).toMatchObject({id:'one:turn-2',parentId:'one',speaker:'burro',action:'shrug'});
 expect(state.paragraphs[1]).not.toHaveProperty('start');
 expect(VoiceOptions.safeParse({...f.options,cast:{gato:'../bad',burro:'test~1'}}).success).toBe(false);
 expect(VoiceOptions.safeParse({...f.options,cast:{gato:'test~0',burro:'test~1',other:'test~2'}}).success).toBe(false);
});

it('sintetiza cada turno con su voz, une WAV reales y mide tiempos sin pronunciar etiquetas o acciones',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const state=await finish(f.voices);
 expect(state.job.status,state.job.message).toBe('completed');
 const result=state.result!,units=flattenScriptUnits(f.script);
 expect(f.calls).toEqual(units.map((unit,i)=>({voice:i===1?'test~1':'test~0',text:unit.text,delivery:'storyteller'})));
 expect(result.segments.map(segment=>segment.voice)).toEqual(['test~0','test~1','test~0','test~0']);
 expect(result.segments[1]).toMatchObject({id:'one:turn-2',parentId:'one',speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',sourceStart:10,sourceEnd:21,sourceRanges:f.script.segments[0].sourceRanges});
 let samples=0;for(const segment of result.segments){expect(segment.start).toBe(samples/48000);samples+=segment.samples;expect(segment.end).toBe(samples/48000);}
 const file=await f.voices.media('p',result.runId),wav=await readFile(file);
 expect(wav.subarray(0,4).toString()).toBe('RIFF');
 const probe=JSON.parse(await command('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=duration_ts,sample_rate,channels','-of','json',file],new AbortController().signal)).streams[0];
 expect(probe).toMatchObject({sample_rate:'48000',channels:1,duration_ts:samples});expect(result.duration).toBe(samples/48000);
 const srt=narrationSrt(result);for(const unit of units)expect(srt).toContain(unit.text);
 expect(srt).not.toMatch(/gato:|burro:|sarcastic|shrug|comment/iu);expect(srt.match(/ --> /g)).toHaveLength(4);
 expect((await f.reopen().state('p')).result).toEqual(result);
},20000);

it('mantiene la caché v2 y regenera solo la voz cambiada; actualizar gestos o fuentes reutiliza el audio',async()=>{
 const expected=createHash('sha256').update(JSON.stringify({version:2,text:'Hola',voice:'test~0',signature:'hash',speed:1,delivery:'storyteller',timing:'sentence-rhythm-v1',normalization:'mono48k-loudnorm-18-pad250ms'})).digest('hex');
 expect(audioKey('Hola','test~0','hash',1)).toBe(expected);
 const f=await fixture();await f.voices.start('p',f.options);expect((await finish(f.voices)).job.status).toBe('completed');
 await f.voices.start('p',f.options);expect((await finish(f.voices)).result!.reused).toBe(4);expect(f.calls).toHaveLength(4);
 const next={...f.options,cast:{gato:'test~2',burro:'test~1'}};await f.voices.start('p',next);const changed=await finish(f.voices);
 expect(changed.result!.reused).toBe(2);expect(f.calls.slice(4).map(call=>call.voice)).toEqual(['test~2','test~2']);
 const turn=f.script.segments[0].turns![0];turn.intent='worried';turn.action='hold_head';f.script.segments[0].section='trailer';f.script.segments[0].sourceRanges=[{start:12,end:13},{start:22,end:23}];f.script.revision=randomUUID();
 await f.voices.start('p',{...next,revision:f.script.revision});const cues=await finish(f.voices);
 expect(cues.job.status,cues.job.message).toBe('completed');expect(cues.result!.reused).toBe(4);expect(f.calls).toHaveLength(6);
 expect(cues.result!.segments[0]).toMatchObject({section:'trailer',intent:'worried',action:'hold_head',sourceRanges:f.script.segments[0].sourceRanges});
 expect(cues.result!.duration).toBe(changed.result!.duration);expect(await readdir(path.join(f.folder,'voice-cache'))).toHaveLength(6);
},20000);

it('aplica primero la voz del turno, luego la asignación antigua del padre y después el reparto',async()=>{
 const f=await fixture();await f.voices.start('p',{...f.options,overrides:[{segmentId:'one',voice:'test~2'},{segmentId:'one:turn-2',voice:'test~0'}]});const state=await finish(f.voices);
 expect(state.job.status,state.job.message).toBe('completed');expect(state.result!.segments.map(segment=>segment.voice)).toEqual(['test~2','test~0','test~2','test~0']);
 await expect(f.voices.start('p',{...f.options,overrides:[{segmentId:'one:missing',voice:'test~0'}]})).rejects.toThrow('ajenas');
},20000);

it('exige el reparto instalado y dos voces distintas antes de generar; conserva el audio anterior',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const before=await finish(f.voices),file=await f.voices.media('p',before.result!.runId),wav=await readFile(file),saved=await readFile(path.join(f.folder,'voice.json'));
 for(const cast of [undefined,{gato:'test~0'},{gato:'test~0',burro:'missing~0'},{gato:'test~0',burro:'test~0'}]){
  await f.voices.start('p',{...f.options,cast});const state=await finish(f.voices);
  expect(state.job.status).toBe('failed');expect(state.job.message).toMatch(/voz|voces/u);expect(state.job.message).toContain('audio anterior');expect(state.result).toEqual(before.result);
  expect(await readFile(file)).toEqual(wav);expect(await readFile(path.join(f.folder,'voice.json'))).toEqual(saved);
 }
 expect(f.calls).toHaveLength(4);
},20000);

it('cancela un turno sin publicar fragmentos ni reemplazar la narración terminada',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const before=await finish(f.voices),file=await f.voices.media('p',before.result!.runId),wav=await readFile(file);
 let entered!:()=>void;const started=new Promise<void>(resolve=>entered=resolve);
 f.provider.synthesize=async()=>{entered();await new Promise<void>(()=>{});};
 await f.voices.start('p',{...f.options,cast:{gato:'test~2',burro:'test~1'}});await started;await f.voices.cancel('p');const state=await finish(f.voices);
 expect(state.job.status).toBe('cancelled');expect(state.result).toEqual(before.result);expect(await readFile(file)).toEqual(wav);
 expect((await readdir(f.folder)).filter(name=>name.startsWith('.voice-'))).toEqual([]);
},20000);

it('rechaza más de quince minutos según las muestras reales de los turnos en caché',async()=>{
 const f=await fixture(),cache=path.join(f.folder,'voice-cache');await mkdir(cache);
 // Sparse PCM files make the duration check independent of text estimates and
 // avoid synthesizing fifteen minutes merely to exercise the actual limit.
 for(const unit of flattenScriptUnits(f.script).slice(0,3)){
  const voice=unit.speaker==='burro'?'test~1':'test~0',samples=300*48000+4800,bytes=samples*2,header=Buffer.alloc(44);
  header.write('RIFF');header.writeUInt32LE(36+bytes,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(48000,24);header.writeUInt32LE(96000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(bytes,40);
  const file=path.join(cache,audioKey(unit.text,voice,'hash-'+voice,1)+'.wav');await writeFile(file,header);const handle=await open(file,'r+');try{await handle.truncate(44+bytes);}finally{await handle.close();}
 }
 await f.voices.start('p',f.options);const state=await finish(f.voices);
 expect(state.job.status).toBe('failed');expect(state.job.message).toContain('15 minutos');expect(state.result).toBeNull();expect(f.calls).toEqual([]);
 expect((await readdir(f.folder)).filter(name=>/^voice-[a-f0-9-]+\.wav$/u.test(name))).toEqual([]);
},20000);

it('limita un sketch a treinta segundos medidos sin reemplazar la narración anterior',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const previous=await finish(f.voices);
 const media=await f.voices.media('p',previous.result!.runId),original=await readFile(media);
 f.script.segments[0].turns![1].kind='sketch';f.script.revision=randomUUID();
 const unit=flattenScriptUnits(f.script)[1],samples=31*48000,bytes=samples*2,header=Buffer.alloc(44);
 header.write('RIFF');header.writeUInt32LE(36+bytes,4);header.write('WAVEfmt ',8);header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(48000,24);header.writeUInt32LE(96000,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(bytes,40);
 const cached=path.join(f.folder,'voice-cache',audioKey(unit.text,'test~1','hash-test~1',1)+'.wav');await writeFile(cached,header);const handle=await open(cached,'r+');try{await handle.truncate(44+bytes);}finally{await handle.close();}
 await f.voices.start('p',{...f.options,revision:f.script.revision});const failed=await finish(f.voices);
 expect(failed.job.status).toBe('failed');expect(failed.job.message).toContain('30 segundos de audio real');expect(failed.result).toEqual(previous.result);expect(await readFile(media)).toEqual(original);
 expect((await readdir(f.folder)).filter(name=>name.startsWith('.voice-'))).toEqual([]);
},20000);
