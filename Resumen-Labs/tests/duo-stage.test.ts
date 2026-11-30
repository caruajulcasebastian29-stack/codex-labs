import {afterAll,afterEach,beforeAll,beforeEach,expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import request from 'supertest';
import {createApp} from '../server/src/app';
import {DuoStage,stageFilter} from '../server/src/duo-stage';
import {Engine} from '../server/src/engine';
import type {Montage,MontagePlan,MontageResult} from '../server/src/montage';
import type {Projects} from '../server/src/projects';
import type {Voices,VoiceResult} from '../server/src/voices';

let directory:string,fixtures:string;
const voice=():VoiceResult=>({version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026-01-01',duration:.8,options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,segments:[
 {id:'t1',text:'El puente está cerrado.',voice:'test~0',speaker:'gato',kind:'sketch',intent:'confident',action:'hold_head',start:0,end:.4,sourceStart:2,sourceEnd:5,cacheKey:'a',samples:19200},
 {id:'t2',text:'Pues habrá que dar un rodeo.',voice:'test~0',speaker:'burro',kind:'sketch',intent:'curious',action:'stop_spoiler',start:.4,end:.8,sourceStart:2,sourceEnd:5,cacheKey:'b',samples:19200}
]});

// Deliberately simple RGBA test cutouts; no downloaded character art is needed.
function png(red:number,green:number,blue:number){
 const crc32=(data:Buffer)=>{let crc=0xffffffff;for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;};
 const chunk=(name:string,data:Buffer)=>{const type=Buffer.from(name),size=Buffer.alloc(4),crc=Buffer.alloc(4);size.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([size,type,data,crc]);};
 const width=40,height=64,header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
 const pixels=Buffer.alloc(height*(1+width*4));
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){const i=y*(1+width*4)+1+x*4;pixels[i]=red;pixels[i+1]=green;pixels[i+2]=blue;pixels[i+3]=x>=4&&x<36&&y>=4&&y<60?255:0;}
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}

beforeAll(async()=>{
 fixtures=await mkdtemp(path.join(os.tmpdir(),'duo-stage-fixtures-'));await mkdir(path.join(fixtures,'assets'));
 await writeFile(path.join(fixtures,'assets','gato.png'),png(255,0,0));await writeFile(path.join(fixtures,'assets','burro.png'),png(255,255,0));
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=0x003000:s=320x180:r=30:d=0.8','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=0.8','-map','0:v','-map','1:a','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p','-c:a','aac','-t','0.8',path.join(fixtures,'montage.mp4')]);
});
afterAll(async()=>{await rm(fixtures,{recursive:true,force:true});});
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'duo-stage-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});

async function fixture(missingAssets=false,solo?:'gato'|'burro',bundled=false){
 const folder=path.join(directory,'p');await mkdir(folder);let narration=voice(),voiceStale=false;
 if(solo)narration.segments=narration.segments.map(segment=>({...segment,speaker:solo,action:'talk'}));
 const plan:MontagePlan={version:1,revision:randomUUID(),voiceRunId:narration.runId,createdAt:'2026',reviewedAt:'2026',settings:{format:'youtube',resolution:'720',fit:'contain'},duration:.8,totalFrames:24,clips:[]};
 const montageResult:MontageResult={runId:randomUUID(),planRevision:plan.revision,voiceRunId:narration.runId,duration:.8,width:320,height:180,createdAt:'2026'};
 const projects={get:async()=>({duration:90}),folder:()=>folder} as unknown as Projects;
 const voices={state:async()=>({result:narration,stale:voiceStale,job:{status:'completed'}})} as unknown as Voices;
 const montage={state:async()=>({plan,result:montageResult,stale:false,resultStale:false,job:{status:'completed'}}),media:async()=>path.join(fixtures,'montage.mp4')} as unknown as Montage;
 const engine=new Engine(directory),settings=engine.settings.bind(engine);let beforeSettings:(()=>Promise<void>)|null=null;
 engine.settings=async()=>{const wait=beforeSettings;beforeSettings=null;if(wait)await wait();return settings();};
 const assets=bundled?path.resolve('client/public/duo'):path.join(fixtures,missingAssets?'missing-assets':'assets');const stage=new DuoStage(engine,projects,voices,montage,assets);
 return {stage,folder,plan,montageResult,narration:()=>narration,poseActions:()=>{narration.segments[0].action='facepalm';narration.segments[1].action='laugh';narration.segments[1].intent='excited';},source:path.join(fixtures,'montage.mp4'),reopen:()=>new DuoStage(engine,projects,voices,montage,assets),stale:()=>{voiceStale=true;},legacy:()=>{narration.segments=narration.segments.map(({speaker:_,...segment})=>segment);},change:()=>{narration={...narration,runId:randomUUID()};},hold:()=>{
  let enter!:()=>void,release!:()=>void;const ready=new Promise<void>(resolve=>enter=resolve),gate=new Promise<void>(resolve=>release=resolve);
  beforeSettings=async()=>{enter();await gate;};return {ready,release};
 }};
}
async function finish(stage:DuoStage){
 const deadline=Date.now()+6000;
 while(Date.now()<deadline){const state=await stage.state('p');if(state.job.status!=='running')return state;await new Promise(resolve=>setTimeout(resolve,10));}
 throw Error('La escena no llegó a un estado final.');
}
const probe=(file:string)=>JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,width,height,duration','-of','json',file],{encoding:'utf8'}));
const hash=(buffer:Buffer)=>createHash('sha256').update(buffer).digest('hex');

it('rechaza turnos sin personaje, solapados, fuera de duración o excesivos antes de renderizar',()=>{
 const invalid:VoiceResult[]=[];
 let v=voice();delete v.segments[0].speaker;invalid.push(v);
 v=voice();v.segments[1].start=.3;invalid.push(v);
 v=voice();v.segments[1].end=.9;invalid.push(v);
 v=voice();v.segments[1].end=.7;invalid.push(v);
 v=voice();v.duration=901;invalid.push(v);
 v=voice();v.segments[0].start=NaN;invalid.push(v);
 v=voice();v.segments=Array.from({length:481},()=>({...v.segments[0]}));invalid.push(v);
 for(const value of invalid)expect(()=>stageFilter(value,320,180)).toThrow();
});

it('explica la falta de recursos y bloquea la escena sin alterar el montaje',async()=>{
 const f=await fixture(true);const before=hash(await readFile(f.source)),state=await f.stage.state('p');
 expect(state).toMatchObject({ready:false,assetsReady:false,assetAvailability:{gato:false,burro:false},result:null});expect(state.unavailableReason).toContain('PNG');
 expect(state.limitations).toContain('Sin sincronía labial');await expect(f.stage.start('p')).rejects.toThrow('PNG');
 expect(hash(await readFile(f.source))).toBe(before);
});

it('reconoce ambos PNG con una narración anterior sin hablantes y pide turnos en vez de imágenes',async()=>{
 const f=await fixture();f.legacy();const state=await f.stage.state('p');
 expect(state).toMatchObject({ready:false,assetsReady:true,assetAvailability:{gato:true,burro:true}});
 expect(state.unavailableReason).toContain('narración por turnos');expect(state.unavailableReason).not.toContain('PNG');
 await expect(f.stage.start('p')).rejects.toThrow('narración por turnos');
});

it('importa ambos PNG del proyecto, los entrega por assetMedia y los conserva al reabrir',async()=>{
 const f=await fixture(true),gato=png(20,80,240),burro=png(160,80,20);
 await expect(f.stage.assetMedia('p','gato')).rejects.toThrow('Todavía');
 await expect(f.stage.assetMedia('p','otro')).rejects.toThrow('inválido');
 const first=await f.stage.importAsset('p','gato',gato);expect(first).toMatchObject({assetsReady:false,assetAvailability:{gato:true,burro:false}});
 const second=await f.stage.importAsset('p','burro',burro);expect(second).toMatchObject({ready:true,assetsReady:true,assetAvailability:{gato:true,burro:true},unavailableReason:null});
 expect(await f.stage.assetMedia('p','gato')).toBe(path.join(f.folder,'duo-assets','gato.png'));
 expect(await readFile(await f.stage.assetMedia('p','gato'))).toEqual(gato);
 expect(await readFile(await f.reopen().assetMedia('p','burro'))).toEqual(burro);
 expect((await f.reopen().state('p')).assetsReady).toBe(true);
 expect((await readdir(path.join(f.folder,'duo-assets'))).sort()).toEqual(['burro.png','gato.png']);
});

it.each(['gato','burro'] as const)('exporta el modo solo de %s con su único PNG sin mostrar un compañero duplicado',async speaker=>{
 const f=await fixture(true,speaker),other=speaker==='gato'?'burro':'gato';
 const imported=await f.stage.importAsset('p',speaker,png(255,0,0));
 expect(imported).toMatchObject({ready:true,assetsReady:true,assetAvailability:{[speaker]:true,[other]:false},unavailableReason:null});
 await expect(f.stage.assetMedia('p',other)).rejects.toThrow('Todavía');
 await f.stage.start('p');const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');
 expect(state).toMatchObject({ready:true,stale:false,assetAvailability:{[speaker]:true,[other]:false}});
 const file=await f.stage.media('p',state.result!.runId),rgb=execFileSync('ffmpeg',['-v','error','-ss','0.2','-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
 let count=0,minX=320,maxX=-1,maxY=-1;
 for(let y=0;y<180;y++)for(let x=0;x<320;x++){const i=(y*320+x)*3;if(rgb[i]>170&&rgb[i+1]<70&&rgb[i+2]<70){count++;minX=Math.min(minX,x);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}}
 expect(count).toBeGreaterThan(300);
 if(speaker==='gato')expect(maxX).toBeLessThan(320*.3);else expect(minX).toBeGreaterThan(320*.7);
 expect(maxY).toBeLessThan(180*.85);
 expect(probe(file).streams.some((stream:{codec_type:string})=>stream.codec_type==='audio')).toBe(true);
 expect((await readdir(path.join(f.folder,'duo-assets')))).toEqual([speaker+'.png']);
},15000);

it('las imágenes del proyecto sustituyen los recursos incluidos y guardan la anterior al reemplazar',async()=>{
 const f=await fixture(),bundled=path.join(fixtures,'assets','gato.png'),bundledBefore=await readFile(bundled);
 await f.stage.start('p');const previous=await finish(f.stage);expect(previous.job.status,previous.job.message).toBe('completed');
 const video=await f.stage.media('p',previous.result!.runId),videoBefore=hash(await readFile(video));
 const first=png(40,80,240),second=png(240,80,40);
 const imported=await f.stage.importAsset('p','gato',first);
 expect(imported).toMatchObject({assetsReady:true,stale:true,result:previous.result});
 expect(await f.stage.assetMedia('p','burro')).toBe(path.join(fixtures,'assets','burro.png'));
 expect(await readFile(await f.stage.assetMedia('p','gato'))).toEqual(first);
 await f.stage.importAsset('p','gato',second);
 const history=path.join(f.folder,'duo-assets','history'),saved=await readdir(history);
 expect(saved).toHaveLength(1);expect(saved[0]).toMatch(/^gato-[a-f0-9-]+\.png$/);
 expect(await readFile(path.join(history,saved[0]))).toEqual(first);
 expect(await readFile(await f.reopen().assetMedia('p','gato'))).toEqual(second);
 expect(await readFile(bundled)).toEqual(bundledBefore);expect(hash(await readFile(video))).toBe(videoBefore);
},15000);

it('rechaza importaciones inválidas sin cambiar la imagen guardada ni su historial',async()=>{
 const f=await fixture(),first=png(20,80,240),current=png(240,80,20);
 await f.stage.importAsset('p','gato',first);await f.stage.importAsset('p','gato',current);
 const folder=path.join(f.folder,'duo-assets'),history=path.join(folder,'history'),saved=await readdir(history),before=await readFile(path.join(history,saved[0]));
 const tooWide=Buffer.from(current);tooWide.writeUInt32BE(4097,16);
 const invalid=[Buffer.from('no es un PNG'),Buffer.alloc(8*1024**2+1),tooWide,current.subarray(0,33)];
 for(const bytes of invalid){
  await expect(f.stage.importAsset('p','gato',bytes)).rejects.toThrow();
  expect(await readFile(await f.stage.assetMedia('p','gato'))).toEqual(current);
  expect(await readdir(history)).toEqual(saved);expect(await readFile(path.join(history,saved[0]))).toEqual(before);
 }
 await expect(f.stage.importAsset('p','../gato',current)).rejects.toThrow('Max o Rex');
 expect((await readdir(folder)).some(name=>name.startsWith('.import-'))).toBe(false);
});

it('la ruta de imágenes acepta PNG binario, devuelve el recurso guardado y rechaza tipos ajenos',async()=>{
 const id=randomUUID(),folder=path.join(directory,'projects',id);await mkdir(folder,{recursive:true});
 await writeFile(path.join(folder,'project.json'),JSON.stringify({id,name:'Prueba PNG',originalName:'test.mp4',sourceMediaId:'source.mp4',duration:.8,resolution:{width:320,height:180},fps:30,currentStage:2,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),schemaVersion:1,sizeBytes:1,videoCodec:'h264',container:'mp4',audioTracks:[]}));
 const app=createApp(new Engine(directory)),url=`/api/projects/${id}/duo-stage/assets/gato`,bytes=png(20,80,240);
 try{
  const imported=await request(app).post(url).set('Content-Type','image/png').send(bytes);expect(imported.status,JSON.stringify(imported.body)).toBe(200);
  const media=await request(app).get(url);expect(media.status).toBe(200);expect(media.headers['content-type']).toContain('image/png');expect(media.body).toEqual(bytes);
  expect((await request(app).post(url).set('Content-Type','text/plain').send('no es PNG')).status).toBe(400);
  expect((await request(app).post(`/api/projects/${id}/duo-stage/assets/otro`).set('Content-Type','image/png').send(bytes)).status).toBe(400);
  expect((await request(app).get(url)).body).toEqual(bytes);
 }finally{app.locals.stopAnalysis();}
});

it('exporta recortes 2D con movimiento visible, audio y duración medidos, conservando el montaje',async()=>{
 const f=await fixture(),before=hash(await readFile(f.source));
 await expect(f.stage.start('p',{revision:randomUUID()})).rejects.toThrow('cambió');
 await f.stage.start('p',{revision:f.plan.revision});const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');
 expect(state.result).toMatchObject({renderer:'cutout-2d',lipSync:false,width:320,height:180,voiceRunId:f.montageResult.voiceRunId,montageRunId:f.montageResult.runId,planRevision:f.plan.revision});
 const file=await f.stage.media('p',state.result!.runId);expect((await stat(file)).size).toBeGreaterThan(1000);
 const info=probe(file),sourceInfo=probe(f.source),audio=info.streams.find((s:{codec_type:string})=>s.codec_type==='audio');
 expect(info.streams.find((s:{codec_type:string})=>s.codec_type==='video')).toMatchObject({width:320,height:180});
 expect(Number(info.format.duration)).toBeCloseTo(Number(sourceInfo.format.duration),2);expect(Number(audio.duration)).toBeCloseTo(.8,2);
 const pcm=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','s16le','pipe:1']);
 expect(pcm.length).toBeGreaterThan(48000*.7*2);let energy=0;for(let i=0;i<pcm.length;i+=2)energy+=Math.abs(pcm.readInt16LE(i));expect(energy/(pcm.length/2)).toBeGreaterThan(100);
 const redCenter=(time:string)=>{const rgb=execFileSync('ffmpeg',['-v','error','-ss',time,'-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);let sum=0,count=0;for(let y=0;y<180;y++)for(let x=0;x<320;x++){const i=(y*320+x)*3;if(rgb[i]>170&&rgb[i+1]<70&&rgb[i+2]<70){sum+=x;count++;}}expect(count).toBeGreaterThan(300);return sum/count;};
 expect(redCenter('0.2')-redCenter('0')).toBeGreaterThan(100);
 expect(hash(await readFile(f.source))).toBe(before);expect((await f.reopen().state('p')).result).toEqual(state.result);
 expect((await readdir(f.folder)).some(name=>name.startsWith('.duo-stage-'))).toBe(false);
},15000);

it.each(['cancelled','stale'] as const)('conserva la escena anterior y el montaje cuando una nueva ejecución termina: %s',async outcome=>{
 const f=await fixture();await f.stage.start('p');const first=await finish(f.stage);expect(first.job.status,first.job.message).toBe('completed');
 const previousFile=await f.stage.media('p',first.result!.runId),previous=hash(await readFile(previousFile)),montageBefore=hash(await readFile(f.source)),hold=f.hold();
 await f.stage.start('p');await hold.ready;await expect(f.stage.start('p')).rejects.toThrow('proceso');
 await expect(f.stage.importAsset('p','gato',png(80,80,240))).rejects.toThrow('termine');
 if(outcome==='cancelled')await f.stage.cancel('p');else f.stale();hold.release();
 const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe(outcome==='cancelled'?'cancelled':'failed');expect(state.result).toEqual(first.result);
 expect(hash(await readFile(previousFile))).toBe(previous);expect(hash(await readFile(f.source))).toBe(montageBefore);
 expect((await readdir(f.folder)).filter(name=>/^duo-stage-.*\.mp4$/.test(name))).toEqual([path.basename(previousFile)]);
 expect((await readdir(f.folder)).some(name=>name.startsWith('.duo-stage-'))).toBe(false);
},15000);

it('renderiza los atlas incluidos con poses dirigidas sin cambiar el audio del montaje',async()=>{
 const f=await fixture(false,undefined,true);f.poseActions();await f.stage.start('p',{revision:f.plan.revision});const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');
 expect(state.result!.assetsSignature).toContain('directed-poses-v1');
 const file=await f.stage.media('p',state.result!.runId);
 const decoded=(p:string)=>execFileSync('ffmpeg',['-v','error','-i',p,'-map','0:a:0','-f','s16le','pipe:1']);expect(decoded(file)).toEqual(decoded(f.source));
 const frame=(time:string)=>execFileSync('ffmpeg',['-v','error','-ss',time,'-i',file,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1']);
 expect(frame('0.1').length).toBeGreaterThan(3000);expect(hash(frame('0.1'))).not.toBe(hash(frame('0.6')));
},20000);

it('conserva el filtro anterior para narraciones sin sección y para conversación explícita',()=>{
 const legacy=voice(),before=stageFilter(legacy,320,180,{gato:true,burro:true});
 expect(before).toContain('enable=1');expect(before).not.toContain('not(');
 for(const segment of legacy.segments)segment.section='dialogue';
 expect(stageFilter(legacy,320,180,{gato:true,burro:true})).toBe(before);
});

it('admite narración sin personaje sólo en el TRAILER y usa sus tiempos medidos sin redondearlos',()=>{
 const narration=voice();narration.segments[0].section='trailer';narration.segments[0].start=.1234375;narration.segments[0].end=.2875;delete narration.segments[0].speaker;
 expect(()=>stageFilter(narration,320,180)).not.toThrow();
 const filter=stageFilter(narration,320,180);
 expect(filter).toContain('gte(t,0.1234375)*lt(t,0.2875)');expect(filter).not.toContain('gte(t,0.12344)');
 narration.segments[0].section='dialogue';expect(()=>stageFilter(narration,320,180)).toThrow('por turnos');
 delete narration.segments[0].section;expect(()=>stageFilter(narration,320,180)).toThrow('por turnos');
});

function countAvatarPixels(file:string,time:string){
 const rgb=execFileSync('ffmpeg',['-v','error','-ss',time,'-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);let count=0;
 for(let i=0;i<rgb.length;i+=3)if(rgb[i]>170&&rgb[i+2]<80&&(rgb[i+1]<70||rgb[i+1]>170))count++;
 return count;
}
const decodedStageAudio=(file:string)=>execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','s16le','pipe:1']);

it('oculta ambos avatares durante el TRAILER y los muestra en la transición exacta a la conversación',async()=>{
 const f=await fixture(),narration=f.narration(),sourceBefore=hash(await readFile(f.source));
 narration.segments[0].section='trailer';narration.segments[1].section='dialogue';
 await f.stage.start('p');const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');
 const file=await f.stage.media('p',state.result!.runId);
 expect(countAvatarPixels(file,'0.1')).toBe(0);expect(countAvatarPixels(file,'0.36')).toBe(0);
 expect(countAvatarPixels(file,'0.4')).toBeGreaterThan(600);expect(countAvatarPixels(file,'0.7')).toBeGreaterThan(600);
 expect(decodedStageAudio(file)).toEqual(decodedStageAudio(f.source));expect(Number(probe(file).format.duration)).toBeCloseTo(narration.duration,2);expect(hash(await readFile(f.source))).toBe(sourceBefore);
 // Section metadata is part of rendering compatibility, even if an external
 // reader modifies the saved section without replacing the audio's run ID.
 delete narration.segments[0].section;expect((await f.stage.state('p')).stale).toBe(true);
},15000);

it('sólo oculta intervalos TRAILER explícitos: conserva huecos y no inventa un inicio hasta la conversación',async()=>{
 const f=await fixture(),narration=f.narration(),[first,second]=narration.segments;
 narration.segments=[
  {...first,id:'trailer-1',section:'trailer',start:.1,end:.2,samples:4800},
  {...second,id:'trailer-2',section:'trailer',start:.3,end:.5,samples:9600},
  {...second,id:'dialogue',section:'dialogue',start:.6,end:.8,samples:9600},
 ];
 await f.stage.start('p');const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');const file=await f.stage.media('p',state.result!.runId);
 for(const time of ['0.03','0.20','0.50','0.63'])expect(countAvatarPixels(file,time),`avatares visibles fuera del TRAILER en ${time}`).toBeGreaterThan(600);
 for(const time of ['0.13','0.30'])expect(countAvatarPixels(file,time),`sin avatares dentro del TRAILER en ${time}`).toBe(0);
 expect(decodedStageAudio(file)).toEqual(decodedStageAudio(f.source));expect(Number(probe(file).format.duration)).toBeCloseTo(.8,2);
},15000);

it('un video enteramente TRAILER conserva su imagen y audio sin añadir avatares ni exigir personajes de voz',async()=>{
 const f=await fixture(),narration=f.narration();
 narration.segments=narration.segments.map(({speaker:_speaker,...segment})=>({...segment,section:'trailer'}));
 expect((await f.stage.state('p')).ready).toBe(true);await f.stage.start('p');const state=await finish(f.stage);expect(state.job.status,state.job.message).toBe('completed');const file=await f.stage.media('p',state.result!.runId);
 for(const time of ['0','0.2','0.4','0.7'])expect(countAvatarPixels(file,time)).toBe(0);
 expect(decodedStageAudio(file)).toEqual(decodedStageAudio(f.source));expect(Number(probe(file).format.duration)).toBeCloseTo(.8,2);
},15000);
