import {it,expect,beforeEach,afterEach,vi} from 'vitest';
import {mkdtemp,mkdir,rm,writeFile,readFile,readdir} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {randomUUID,createHash} from 'node:crypto';
import {Voices,audioKey,audioTimeline,narrationSrt,VoiceOptions,VoicePreviewOptions,command,type VoiceProvider,type VoiceOptionsType} from '../server/src/voices';import {Engine} from '../server/src/engine';import type {Projects} from '../server/src/projects';import type {Scripts,ScriptResult} from '../server/src/script';
let dir:string;
beforeEach(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'voice-test-'));});afterEach(async()=>{vi.useRealTimers();await rm(dir,{recursive:true,force:true});});
const choices=[{id:'test~0',name:'Prueba A',language:'es',modelPath:'unused',speaker:0},{id:'test~1',name:'Prueba B',language:'es',modelPath:'unused',speaker:1}];
async function fixture(custom?:Partial<VoiceProvider>,aligner?:typeof import('../server/src/audio-alignment').alignNarration){await mkdir(path.join(dir,'p'));let calls=0,stale=false;const script:ScriptResult={version:1,projectId:'p',revision:randomUUID(),sourceHash:'x',createdAt:'2026',reviewedAt:'2026',options:{model:'m',format:'youtube',targetSeconds:60,wordsPerMinute:160,sourceHash:'x',eventIds:['one','two']},segments:[{id:'one',eventId:'one',text:'Un camino cerrado.',start:10,end:12,evidence:['a'],edited:false},{id:'two',eventId:'two',text:'Una decisión inesperada.',start:25,end:27,evidence:['b'],edited:false}]};
 const projects={get:async()=>({duration:90}),folder:()=>path.join(dir,'p')} as unknown as Projects;const scripts={state:async()=>({job:{status:'completed'},result:script,stale})} as unknown as Scripts;const provider:VoiceProvider={ready:async()=>true,list:async()=>choices,signature:async()=> 'hash',synthesize:async(_voice,_text,_speed,output,signal)=>{calls++;await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=400:duration=0.12','-c:a','pcm_s16le',output],signal);},...custom};const voices=new Voices(new Engine(dir),projects,scripts,provider,aligner),options:VoiceOptionsType={revision:script.revision,voice:'test~0',speed:1,overrides:[]};return {voices,options,script,provider,calls:()=>calls,stale:()=>{stale=true;},reopen:()=>new Voices(new Engine(dir),projects,scripts,provider,aligner)};}
async function finish(voices:Voices){for(let i=0;i<600;i++){const s=await voices.state('p');if(s.job.status!=='running')return s;await new Promise(r=>setTimeout(r,10));}throw Error('timeout');}
it('valida voz, velocidad y rutas maliciosas',()=>{expect(VoiceOptions.safeParse({revision:randomUUID(),voice:'../../secret',speed:1,overrides:[]}).success).toBe(false);expect(VoiceOptions.safeParse({revision:randomUUID(),voice:'test~0',speed:8,overrides:[]}).success).toBe(false);});
it('invalida caché cuando cambia texto, voz, modelo o velocidad',()=>{const key=audioKey('Hola','test~0','hash',1);for(const next of [audioKey('Adiós','test~0','hash',1),audioKey('Hola','test~1','hash',1),audioKey('Hola','test~0','other',1),audioKey('Hola','test~0','hash',1.15)])expect(next).not.toBe(key);});
it('acumula muestras exactas sin confundir tiempo original y narración',()=>{const segments=audioTimeline([{id:'a',text:'hola',voice:'v',sourceStart:10,sourceEnd:20,cacheKey:'x',samples:48001},{id:'b',text:'adiós',voice:'v',sourceStart:30,sourceEnd:40,cacheKey:'y',samples:48002}]);expect(segments[1].start).toBe(48001/48000);expect(segments[1].end).toBe(96003/48000);expect(segments[1].sourceStart).toBe(30);});
it('genera WAV real, mide, reabre, exporta SRT y reutiliza audios sin cambios',async()=>{const f=await fixture();await f.voices.start('p',f.options);const a=await finish(f.voices);expect(a.job.status,a.job.message).toBe('completed');expect(f.calls()).toBe(2);expect(a.result!.duration).toBe(a.result!.segments.at(-1)!.end);expect((await readFile(await f.voices.media('p',a.result!.runId))).subarray(0,4).toString()).toBe('RIFF');expect(await f.voices.subtitles('p')).toContain('00:00:00,000 -->');expect(narrationSrt(a.result!)).toContain('Un camino cerrado.');expect((await f.reopen().state('p')).result).toEqual(a.result);await f.voices.start('p',f.options);const b=await finish(f.voices);expect(b.result!.reused).toBe(2);expect(f.calls()).toBe(2);});
it('cambiar voz de un párrafo regenera solo ese fragmento',async()=>{const f=await fixture();await f.voices.start('p',f.options);await finish(f.voices);await f.voices.start('p',{...f.options,overrides:[{segmentId:'two',voice:'test~1'}]});const s=await finish(f.voices);expect(s.job.status).toBe('completed');expect(f.calls()).toBe(3);expect(s.result!.reused).toBe(1);expect(s.result!.segments[1].voice).toBe('test~1');});
it('bloquea guion sin revisión y asignaciones ajenas',async()=>{const f=await fixture();await expect(f.voices.start('p',{...f.options,overrides:[{segmentId:'no',voice:'test~0'}]})).rejects.toThrow();f.script.reviewedAt=null;await expect(f.voices.start('p',f.options)).rejects.toThrow('revisa');});
it('marca audio obsoleto después de editar guion y bloquea sus subtítulos',async()=>{const f=await fixture();await f.voices.start('p',f.options);await finish(f.voices);f.script.revision=randomUUID();expect((await f.voices.state('p')).stale).toBe(true);await expect(f.voices.subtitles('p')).rejects.toThrow('actualizada');await expect(f.voices.media('p','../../bad')).rejects.toThrow();});
it('falla sin voz instalada conservando el audio anterior',async()=>{const f=await fixture();await f.voices.start('p',f.options);const first=await finish(f.voices);await f.voices.start('p',{...f.options,voice:'missing~0'});const second=await finish(f.voices);expect(second.job.status).toBe('failed');expect(second.result).toEqual(first.result);});
it('cancela síntesis en curso sin publicar audio parcial',async()=>{let enter!:()=>void;const ready=new Promise<void>(r=>enter=r);const f=await fixture({synthesize:async(_v,_t,_s,_o,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancel')),{once:true});})});await f.voices.start('p',f.options);await ready;await expect(f.voices.start('p',f.options)).rejects.toThrow();await f.voices.cancel('p');const s=await finish(f.voices);expect(s.job.status).toBe('cancelled');expect(s.result).toBeNull();});
it('detecta interrupción y no publica si el mapa cambia durante la síntesis',async()=>{let invalidate=()=>{};const f=await fixture({synthesize:async(_v,_t,_s,out,signal)=>{invalidate();await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=0.1',out],signal);}});invalidate=f.stale;await writeFile(path.join(dir,'p','voice-job.json'),JSON.stringify({status:'running',progress:1,message:'x'}));expect((await f.voices.state('p')).job.status).toBe('interrupted');await f.voices.start('p',f.options);const s=await finish(f.voices);expect(s.job.status).toBe('failed');expect(s.result).toBeNull();});

it('conserva referencias separadas aunque reutilice el audio del párrafo',async()=>{const f=await fixture();f.script.segments[0].sourceRanges=[{start:10,end:11},{start:20,end:21}];await f.voices.start('p',f.options);const a=await finish(f.voices);expect(a.result!.segments[0].sourceRanges).toEqual(f.script.segments[0].sourceRanges);f.script.segments[0].sourceRanges=[{start:12,end:13},{start:22,end:23}];f.script.revision=randomUUID();await f.voices.start('p',{...f.options,revision:f.script.revision});const b=await finish(f.voices);expect(b.job.status,b.job.message).toBe('completed');expect(b.result!.reused).toBe(2);expect(b.result!.segments[0].sourceRanges).toEqual(f.script.segments[0].sourceRanges);expect(b.result!.duration).toBe(a.result!.duration);expect(f.calls()).toBe(2);});

it('normaliza el estilo antiguo y valida texto de muestra, estilos y rutas',()=>{
 const options={revision:randomUUID(),voice:'test~0',speed:1,overrides:[]};
 expect(VoiceOptions.parse(options).delivery).toBe('storyteller');
 expect(VoiceOptions.safeParse({...options,delivery:'invented'}).success).toBe(false);
 expect(VoicePreviewOptions.parse({voice:'test~0',speed:1,text:'  ¿Entrar?  '})).toEqual({voice:'test~0',speed:1,delivery:'storyteller',text:'¿Entrar?'});
 for(const bad of [{text:' '},{text:'a'.repeat(601)},{voice:'../../x'},{speed:0},{delivery:'invented'}])expect(VoicePreviewOptions.safeParse({voice:'test~0',speed:1,text:'Hola',...bad}).success).toBe(false);
});

it('separa todos los ritmos del caché anterior y reutiliza cada estilo sin borrar los otros',async()=>{
 const legacy=createHash('sha256').update(JSON.stringify({version:1,text:'Hola',voice:'test~0',signature:'hash',speed:1,normalization:'mono48k-loudnorm-18-pad250ms'})).digest('hex');
 const styles=['storyteller','comedy','romance','suspense','drama','action'] as const;
 expect(new Set(styles.map(style=>audioKey('Hola','test~0','hash',1,style))).size).toBe(6);
 expect(audioKey('Hola','test~0','hash',1)).toBe(audioKey('Hola','test~0','hash',1,'storyteller'));
 expect(audioKey('Hola','test~0','hash',1)).not.toBe(legacy);
 const f=await fixture(),delivered:string[]=[];
 const original=f.provider.synthesize;f.provider.synthesize=async(...args)=>{delivered.push(args[5]!);await original(...args);};
 f.script.segments[0].sourceRanges=[{start:10,end:11},{start:20,end:21}];
 await f.voices.start('p',f.options);const first=await finish(f.voices);
 expect(first.result!.options.delivery).toBe('storyteller');
 const oldAudio=await readFile(await f.voices.media('p',first.result!.runId));
 await f.voices.start('p',{...f.options,delivery:'suspense'});const second=await finish(f.voices);
 expect(second.job.status,second.job.message).toBe('completed');expect(second.result!.reused).toBe(0);
 expect(second.result!.segments[0].sourceRanges).toEqual(f.script.segments[0].sourceRanges);
 expect(delivered).toEqual(['storyteller','storyteller','suspense','suspense']);
 expect((await readdir(path.join(dir,'p','voice-cache'))).length).toBe(4);
 await f.voices.start('p',f.options);const third=await finish(f.voices);
 expect(third.result!.reused).toBe(2);expect(f.calls()).toBe(4);
 expect(await readFile(await f.voices.media('p',third.result!.runId))).toEqual(oldAudio);
});

it('produce una muestra WAV con duración medida sin cambiar guion, fuentes, caché ni narración',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const before=await finish(f.voices);
 const folder=path.join(dir,'p'),saved=['voice.json','voice-job.json','script.json','analysis.json','blocks.json','transcript.json'];
 for(const file of saved.slice(2))await writeFile(path.join(folder,file),JSON.stringify({file,sourceRanges:[{start:21,end:26}],text:'Fuente original'}));
 const bytes=await Promise.all(saved.map(file=>readFile(path.join(folder,file)))),cache=await readdir(path.join(folder,'voice-cache')),oldFile=await f.voices.media('p',before.result!.runId),oldAudio=await readFile(oldFile);
 let delivered='';const original=f.provider.synthesize;f.provider.synthesize=async(...args)=>{delivered=args[5]!;await original(...args);};
 const result=await f.voices.preview('p',{voice:'test~1',speed:1.1,delivery:'comedy',text:'  Lo intenta. ¿Y ahora?  '});
 expect(result).toMatchObject({version:1,voice:'test~1',delivery:'comedy',text:'Lo intenta. ¿Y ahora?'});expect(delivered).toBe('comedy');
 const file=await f.voices.previewMedia('p',result.previewId),wav=await readFile(file);expect(wav.subarray(0,4).toString()).toBe('RIFF');
 const probe=JSON.parse(await command('ffprobe',['-v','error','-select_streams','a:0','-show_entries','stream=sample_rate,channels,codec_name,duration_ts','-of','json',file],new AbortController().signal)).streams[0];
 expect(probe).toMatchObject({sample_rate:'48000',channels:1,codec_name:'pcm_s16le'});expect(result.duration).toBe(probe.duration_ts/48000);
 expect(await Promise.all(saved.map(file=>readFile(path.join(folder,file))))).toEqual(bytes);
 expect(await readdir(path.join(folder,'voice-cache'))).toEqual(cache);expect(await readFile(oldFile)).toEqual(oldAudio);expect((await f.voices.state('p')).result).toEqual(before.result);
 await expect(f.voices.previewMedia('q',result.previewId)).rejects.toThrow();await expect(f.voices.previewMedia('p','../../voice.json')).rejects.toThrow();
 await writeFile(path.join(folder,'voice-preview-manual.wav'),'conservar');
 const next=await f.voices.preview('p',{voice:'test~0',speed:1,text:'Otra muestra.'});
 expect(next.delivery).toBe('storyteller');await expect(f.voices.previewMedia('p',result.previewId)).rejects.toThrow();
 await expect(readFile(file)).rejects.toMatchObject({code:'ENOENT'});expect(await readFile(path.join(folder,'voice-preview-manual.wav'),'utf8')).toBe('conservar');
 expect((await readdir(folder)).filter(name=>name.startsWith('.voice-preview-'))).toEqual([]);
});

it('bloquea generación simultánea entre proyectos y cancela la muestra conservando audio anterior',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const before=await finish(f.voices),oldFile=await f.voices.media('p',before.result!.runId),oldAudio=await readFile(oldFile);
 const previous=await f.voices.preview('p',{voice:'test~0',speed:1,text:'Muestra guardada.'}),previousFile=await f.voices.previewMedia('p',previous.previewId);
 let enter!:()=>void;const entered=new Promise<void>(resolve=>enter=resolve);
 f.provider.synthesize=async(_v,_t,_s,_o,signal)=>new Promise((_resolve,reject)=>{enter();signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});});
 const pending=f.voices.preview('p',{voice:'test~0',speed:1,text:'Esperando.'}).then(value=>({value,error:null}),error=>({value:null,error: error as Error}));await entered;
 expect((await f.voices.state('p')).job).toMatchObject({status:'running'});
 await expect(f.voices.start('q',f.options)).rejects.toThrow('proceso');await expect(f.voices.preview('q',{voice:'test~0',speed:1,text:'Otra.'})).rejects.toThrow('proceso');
 await expect(f.voices.cancel('p')).rejects.toThrow('narración activa');await expect(f.voices.cancelPreview('q')).rejects.toThrow('muestra');
 await f.voices.cancelPreview('p');expect((await pending).error?.message).toContain('cancelada');
 expect((await f.voices.state('p')).result).toEqual(before.result);expect(await readFile(oldFile)).toEqual(oldAudio);expect(await f.voices.previewMedia('p',previous.previewId)).toBe(previousFile);
 expect((await readdir(path.join(dir,'p'))).filter(name=>name.startsWith('.voice-preview-'))).toEqual([]);
});

it('limita el procesamiento de muestras a 90 segundos y libera el bloqueo sin publicar audio',async()=>{
 const f=await fixture();let enter!:()=>void;const entered=new Promise<void>(resolve=>enter=resolve);
 f.provider.synthesize=async()=>{enter();await new Promise<void>(()=>{});};
 vi.useFakeTimers();const pending=f.voices.preview('p',{voice:'test~0',speed:1,text:'Esperando.'}).then(()=>null,error=>error as Error);await entered;
 await vi.advanceTimersByTimeAsync(90000);expect((await pending)?.message).toContain('90 segundos');vi.useRealTimers();
 expect((await f.voices.state('p')).job.status).toBe('idle');expect((await readdir(path.join(dir,'p'))).filter(name=>name.includes('preview'))).toEqual([]);
});

it('rechaza muestras superiores a 60 segundos y conserva narración y muestra anteriores',async()=>{
 const f=await fixture();await f.voices.start('p',f.options);const before=await finish(f.voices),json=await readFile(path.join(dir,'p','voice.json'));
 const first=await f.voices.preview('p',{voice:'test~0',speed:1,text:'Muestra anterior.'}),firstFile=await f.voices.previewMedia('p',first.previewId);
 f.provider.synthesize=async(_v,_t,_s,out,signal)=>{await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=400:duration=61','-c:a','pcm_s16le',out],signal);};
 await expect(f.voices.preview('p',{voice:'test~0',speed:1,text:'Demasiado largo.'})).rejects.toThrow('60 segundos');
 expect(await readFile(path.join(dir,'p','voice.json'))).toEqual(json);expect((await f.voices.state('p')).result).toEqual(before.result);expect(await f.voices.previewMedia('p',first.previewId)).toBe(firstFile);
 expect((await readdir(path.join(dir,'p'))).filter(name=>name.startsWith('.voice-preview-'))).toEqual([]);
});

it('alinea frases sin volver a sintetizarlas al cambiar solo sus imágenes y conserva audio anterior si falla',async()=>{
 let calls=0,fail=false;
 const f=await fixture({synthesize:async(_v,_t,_s,out,signal)=>{await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=duration=3','-c:a','pcm_s16le',out],signal);}},async input=>{
  calls++;expect(input.chunks.map(c=>c.text)).toEqual(['Un camino cerrado.','Una salida abierta.']);if(fail)throw Error('Alineación no fiable.');
  return {schemaVersion:1,method:'whisper-cross-attention-dtw',duration:input.durationSeconds,sampleRate:48000,language:'es',tokenCount:10,meanProbability:.9,chunks:input.chunks.map((c,i)=>({...c,start:i?1.75:.1,end:i?2.9:1.5,tokenStart:i*5,tokenEnd:(i+1)*5,meanProbability:.9}))};
 });
 const scene=f.script.segments[0];scene.text='Un camino cerrado. Una salida abierta.';scene.turns=[{id:'max',speaker:'gato',kind:'story',intent:'neutral',action:'talk',text:scene.text,visualBeats:[{text:'Un camino cerrado.',cueIds:['a'],shotIds:[]},{text:'Una salida abierta.',cueIds:['b'],shotIds:[]}]}];scene.visualBindings={max:scene.turns[0].visualBeats!.map((b,i)=>({...b,sourceRanges:[{start:10+i*10,end:15+i*10}]}))};
 const options={...f.options,cast:{gato:'test~1'}};await f.voices.start('p',options);const first=await finish(f.voices);expect(first.job.status,first.job.message).toBe('completed');
 expect(first.result!.segments[0].visualBeats!.map(b=>[b.start,b.end])).toEqual([[0,1.75],[1.75,3.25]]);
 const oldAudio=await readFile(await f.voices.media('p',first.result!.runId));scene.visualBindings.max[0].sourceRanges=[{start:35,end:40}];f.script.revision=randomUUID();await f.voices.start('p',{...options,revision:f.script.revision});const second=await finish(f.voices);
 expect(second.job.status,second.job.message).toBe('completed');expect(second.result!.reused).toBe(2);expect(calls).toBe(2);expect(second.result!.segments[0].visualBeats![0].sourceRanges).toEqual([{start:35,end:40}]);expect(await readFile(await f.voices.media('p',second.result!.runId))).toEqual(oldAudio);
 fail=true;await f.voices.start('p',{...options,revision:f.script.revision});const failed=await finish(f.voices);expect(failed.job.status).toBe('failed');expect(failed.result).toEqual(second.result);expect(await readFile(await f.voices.media('p',second.result!.runId))).toEqual(oldAudio);
// Multiple real FFmpeg processes can exceed the default five seconds on Windows.
},15000);
