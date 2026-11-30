import {afterEach,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Engine} from '../server/src/engine';
import {Montage} from '../server/src/montage';
import type {Projects} from '../server/src/projects';
import type {VoiceResult,Voices} from '../server/src/voices';

const folders:string[]=[];
afterEach(async()=>{await Promise.all(folders.splice(0).map(folder=>rm(folder,{recursive:true,force:true})));});
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

it.each([{fit:'contain',duration:3.0736875,frames:93},{fit:'cover',duration:3.0736875,frames:93},{fit:'contain',duration:7,frames:210}] as const)('exports only the bound JPEG crop and holds it for measured speech ($fit, $duration s)',async({fit,duration,frames})=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'montage-jpeg-range-'));folders.push(directory);
 const folder=path.join(directory,'p');await mkdir(folder);
 const source=path.join(directory,'source.mp4'),audio=path.join(directory,'voice.wav'),image=path.resolve('validation/semantic-scenes/brain-1.jpg');
 execFileSync('ffmpeg',['-v','error','-loop','1','-framerate','30','-i',image,'-t','12','-vf','scale=640:360','-c:v','libx264','-pix_fmt','yuv420p','-threads','2',source]);
 const sourceProbe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=color_range','-of','json',source],{encoding:'utf8'}));
 expect(sourceProbe.streams[0].color_range).toBe('pc');
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',`sine=duration=${duration}:sample_rate=48000`,'-ac','1','-c:a','pcm_s16le',audio]);
 const voice:VoiceResult={version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026',duration,options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,segments:[{id:'phrase',text:'Se ve un cerebro.',voice:'test~0',start:0,end:duration,sourceStart:4.9263125,sourceEnd:8,cacheKey:'test',samples:Math.round(duration*48000),visualBeats:[{text:'Se ve un cerebro.',start:0,end:duration,sourceRanges:[{start:4.9263125,end:8}],cueIds:[],shotIds:[],holdLastFrame:true}]}]};
 const audioHash=digest(await readFile(audio));
 const projects={get:async()=>({duration:12}),folder:()=>folder,media:async()=>source} as unknown as Projects;
 const voices={state:async()=>({result:voice,stale:false,job:{status:'completed'}}),media:async()=>audio} as unknown as Voices;
 const montage=new Montage(new Engine(directory),projects,voices),draft=await montage.prepare('p',{format:'youtube',resolution:'720',fit,captions:'off',repetition:'reject'});
 expect(draft.clips.map(clip=>({frames:clip.frames,freeze:!!clip.freeze}))).toEqual([{frames:92,freeze:false},{frames:frames-92,freeze:true}]);
 const plan=await montage.review('p',draft.revision);await montage.start('p',plan.revision);
 let state=await montage.state('p');
 for(let n=0;n<1500&&state.job.status==='running';n++){await new Promise(resolve=>setTimeout(resolve,10));state=await montage.state('p');}
 expect(state.job.status,state.job.message).toBe('completed');
 const file=await montage.media('p',state.result!.runId),probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,nb_frames,pix_fmt,color_range,width,height,avg_frame_rate','-of','json',file],{encoding:'utf8'}));
 expect(probe.streams.find((stream:any)=>stream.codec_type==='video')).toMatchObject({nb_frames:String(frames),pix_fmt:'yuv420p',width:1280,height:720,avg_frame_rate:'30/1'});
 const pixels=(file:string,time:string)=>execFileSync('ffmpeg',['-v','error','-ss',time,'-i',file,'-frames:v','1','-vf','scale=96:54','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
 const expected=pixels(source,'5');
 for(const time of ['0.2',String((frames-1)/30)]){const actual=pixels(file,time);expect(actual.length).toBe(expected.length);const mean=actual.reduce((total,value,i)=>total+Math.abs(value-expected[i]),0)/actual.length;expect(mean).toBeLessThan(6);}
 expect(digest(await readFile(audio))).toBe(audioHash);
},30000);

it('renders the explicitly mapped phrase order instead of the order of scenes in the original movie',async()=>{
 const directory=await mkdtemp(path.join(os.tmpdir(),'montage-phrase-render-'));folders.push(directory);
 const folder=path.join(directory,'p');await mkdir(folder);
 const source=path.join(directory,'source.mp4'),audio=path.join(directory,'voice.wav');
 await writeFile(path.join(directory,'source-labels.ass'),`[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 180

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,1,0,8,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:03.00,Default,,0,0,0,,AZUL - FUENTE 1
Dialogue: 0,0:00:03.00,0:00:06.00,Default,,0,0,0,,ROJO - FUENTE 2
Dialogue: 0,0:00:06.00,0:00:09.00,Default,,0,0,0,,VERDE - FUENTE 3
`);
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=30:d=3','-f','lavfi','-i','color=c=red:s=320x180:r=30:d=3','-f','lavfi','-i','color=c=0x00FF00:s=320x180:r=30:d=3','-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0,ass=source-labels.ass[v]','-map','[v]','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',source],{cwd:directory});
 // This is a technical audio fixture, not real speech or a narrative-quality evaluation.
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=frequency=440:duration=3:sample_rate=48000','-ac','1','-c:a','pcm_s16le',audio]);
 const voice:VoiceResult={version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026',duration:3,options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,segments:[
  {id:'same-event:rex',parentId:'same-event',speaker:'burro',kind:'story',text:'Primero rojo. Después azul.',voice:'test~0',start:0,end:2,sourceStart:0,sourceEnd:9,sourceRanges:[{start:0,end:9}],cacheKey:'rex',samples:96000,visualBeats:[
   {text:'Primero rojo.',start:0,end:1,sourceRanges:[{start:3.2,end:5.6}],cueIds:['cue-red'],shotIds:['shot-red']},
   {text:'Después azul.',start:1,end:2,sourceRanges:[{start:.2,end:2.6}],cueIds:['cue-blue'],shotIds:['shot-blue']},
  ]},
  {id:'same-event:max',parentId:'same-event',speaker:'gato',kind:'story',text:'Y al final verde.',voice:'test~1',start:2,end:3,sourceStart:0,sourceEnd:9,sourceRanges:[{start:0,end:9}],cacheKey:'max',samples:48000,visualBeats:[
   {text:'Y al final verde.',start:0,end:1,sourceRanges:[{start:6.2,end:8.6}],cueIds:['cue-green'],shotIds:['shot-green']},
  ]},
 ]};
 const sourceHash=digest(await readFile(source)),audioHash=digest(await readFile(audio));
 const projects={get:async()=>({duration:9}),folder:()=>folder,media:async()=>source} as unknown as Projects;
 const voices={state:async()=>({result:voice,stale:false,job:{status:'completed'}}),media:async()=>audio} as unknown as Voices;
 // Available broad shots must not move an explicitly bound phrase back to an earlier image.
 await writeFile(path.join(folder,'analysis.json'),JSON.stringify({shots:[{id:'all-scenes',start:0,end:9},{id:'tempting-first-shot',start:0,end:1}],transcript:[]}));
 const montage=new Montage(new Engine(directory),projects,voices),draft=await montage.prepare('p',{format:'youtube',resolution:'720',fit:'contain',repetition:'reject'});
 expect(draft.synchronization).toBe('phrase');expect(draft.clips.map(c=>c.sourceStart)).toEqual([3.2,.2,6.2]);
 const plan=await montage.review('p',draft.revision);
 async function render(){
  await montage.start('p',plan.revision);
  for(let attempt=0;attempt<1500;attempt++){
   const state=await montage.state('p');
   if(state.job.status!=='running'){expect(state.job.status,state.job.message).toBe('completed');return state.result!;}
   await new Promise(resolve=>setTimeout(resolve,10));
  }
  throw Error('The phrase-bound montage did not complete.');
 }
 const rendered=await render(),file=await montage.media('p',rendered.runId),observed:{time:number;expected:string;rgb:number[]}[]=[];
 for(const [time,color,channel] of [[.2,'red',0],[.8,'red',0],[1.2,'blue',2],[1.8,'blue',2],[2.2,'green',1],[2.8,'green',1]] as const){
  const pixel=execFileSync('ffmpeg',['-v','error','-ss',String(time),'-i',file,'-frames:v','1','-vf','crop=iw:ih/2:0:ih/2,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  expect(pixel[channel],`At ${time}s the picture must match the ${color} phrase`).toBeGreaterThan(200);
  expect([...pixel].filter((_v,i)=>i!==channel).every(value=>value<50)).toBe(true);
  observed.push({time,expected:color,rgb:[...pixel]});
 }
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type,codec_name,width,height,nb_frames,sample_rate,duration','-of','json',file],{encoding:'utf8'}));
 expect(probe.streams.find((s:{codec_type:string})=>s.codec_type==='video')).toMatchObject({codec_name:'h264',width:1280,height:720,nb_frames:'90'});
 const stream=probe.streams.find((s:{codec_type:string})=>s.codec_type==='audio');expect(stream).toMatchObject({codec_name:'aac',sample_rate:'48000'});expect(Number(stream.duration)).toBeCloseTo(3,2);
 expect(digest(await readFile(source))).toBe(sourceHash);expect(digest(await readFile(audio))).toBe(audioHash);
 expect(rendered).toMatchObject({renderedClips:3,reusedClips:0});
 const cached=await render();expect(cached).toMatchObject({renderedClips:0,reusedClips:3});
 if(process.env.MONTAGE_PHRASE_DEMO_DIR){
  const base=path.resolve(process.env.MONTAGE_PHRASE_DEMO_DIR);await mkdir(base,{recursive:true});const output=await mkdtemp(path.join(base,'phrase-render-'));
  await copyFile(source,path.join(output,'Fuente-azul-rojo-verde.mp4'));await copyFile(await montage.media('p',cached.runId),path.join(output,'Montaje-rojo-azul-verde.mp4'));await writeFile(path.join(output,'validacion.json'),JSON.stringify({scope:'Technical FFmpeg color-order regression with explicitly supplied phrase timestamps and sine-wave audio. Does not validate speech alignment, movie comprehension or narrative quality.',sourceOrder:['blue','red','green'],montageOrder:['red','blue','green'],observed,plan},null,2));
 }
},30000);
