import {afterAll,beforeAll,expect,it} from 'vitest';
import {createHash,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Engine} from '../server/src/engine';
import {Montage,makePlan,validatePlan,type MontageSettings} from '../server/src/montage';
import type {Projects} from '../server/src/projects';
import {renderKey} from '../server/src/render-cache';
import type {VoiceResult,Voices} from '../server/src/voices';

const settings:MontageSettings={format:'youtube',resolution:'720',fit:'contain',repetition:'reject'};
const voice=():VoiceResult=>({version:1,projectId:'p',runId:randomUUID(),scriptRevision:randomUUID(),createdAt:'2026',duration:4,options:{revision:randomUUID(),voice:'test~0',speed:1,overrides:[]},reused:0,segments:[
 {id:'event:story-1',parentId:'event',speaker:'gato',kind:'story',text:'Ana entra en la casa.',voice:'test~0',start:0,end:1,sourceStart:1,sourceEnd:3,cacheKey:'a',samples:48000},
 {id:'event:sketch',parentId:'event',speaker:'burro',kind:'sketch',text:'Un momento. Yo llamaría primero.',voice:'test~1',start:1,end:3,sourceStart:1,sourceEnd:3,cacheKey:'b',samples:96000},
 {id:'later:story',parentId:'later',speaker:'gato',kind:'story',text:'Al encontrar la puerta abierta, sigue adelante.',voice:'test~0',start:3,end:4,sourceStart:3,sourceEnd:5,cacheKey:'c',samples:48000}
]});
let root:string;
beforeAll(async()=>{root=await mkdtemp(path.join(os.tmpdir(),'duo-freeze-'));});
afterAll(async()=>{await rm(root,{recursive:true,force:true});});

it('holds the last cited frame for a sketch without borrowing future footage or changing narration timing',()=>{
 const v=voice(),plan=makePlan(v,6,settings),clip=plan.clips[1];
 expect(plan.clips).toHaveLength(3);
 expect(clip).toMatchObject({paragraphId:'event:sketch',freeze:true,frameStart:30,frames:60,evidenceStart:1,evidenceEnd:3});
 expect(clip.sourceStart).toBeCloseTo(1+29/30,8);
 expect(plan.clips[2]).toMatchObject({paragraphId:'later:story',frameStart:90,sourceStart:3});
 expect(plan.totalFrames).toBe(120);expect(plan.duration).toBe(v.duration);expect(plan.voiceRunId).toBe(v.runId);
 validatePlan(plan,6);
});

it('a long sketch can hold a valid short reference near the source end, but cannot cite a missing frame',()=>{
 const v=voice();v.duration=4;v.segments=[{...v.segments[1],start:0,end:4,sourceStart:5.8,sourceEnd:5.95,samples:192000}];
 const plan=makePlan(v,6,settings);expect(plan.clips).toHaveLength(1);expect(plan.clips[0]).toMatchObject({sourceStart:5.8,frames:120,freeze:true});
 expect(()=>validatePlan(plan,6)).not.toThrow();
 plan.clips[0].sourceStart=5.99;expect(()=>validatePlan(plan,6)).toThrow('fuera');
 v.segments[0].sourceRanges=[{start:6,end:7}];expect(()=>makePlan(v,6,settings)).toThrow('intervalo');
});

it('invalidates the previous color-conversion cache and keeps frozen and moving clips separate',()=>{
 const clip=makePlan(voice(),6,settings).clips[0],ordinary=renderKey('source','ffmpeg',clip,settings);
 const expected=createHash('sha256').update(JSON.stringify({version:1,source:'source',encoder:'ffmpeg',start:clip.sourceStart.toFixed(6),frames:clip.frames,format:settings.format,resolution:settings.resolution,fit:settings.fit,profile:'h264-crf20-veryfast-yuv420p-30fps-timescale15360'})).digest('hex');
 expect(ordinary).not.toBe(expected);expect(renderKey('source','ffmpeg',{...clip,freeze:true},settings)).not.toBe(ordinary);
});

it('two speakers resume the next cited frame after a sketch instead of replaying their parent event',()=>{
 const v=voice();v.segments=v.segments.map(s=>({...s,parentId:'event',sourceStart:1,sourceEnd:5}));
 const plan=makePlan(v,6,settings);
 expect(plan.clips[0]).toMatchObject({sourceStart:1,frames:30,sourceGroup:'event'});
 expect(plan.clips[1]).toMatchObject({freeze:true,frames:60});expect(plan.clips[1].sourceStart).toBeCloseTo(1+29/30,8);
 expect(plan.clips[2]).toMatchObject({sourceStart:2,frames:30,sourceGroup:'event'});
 expect(plan.clips[2].sourceStart).toBeCloseTo(plan.clips[1].sourceStart+1/30,8);
});

it('parent turns share disjoint source intervals without using the gap or counting a sketch as moving footage',()=>{
 const v=voice();v.duration=5;v.segments[2].end=5;v.segments[2].samples=96000;
 v.segments=v.segments.map(s=>({...s,parentId:'event',sourceStart:1,sourceEnd:6,sourceRanges:[{start:1,end:2},{start:4,end:6}]}));
 const plan=makePlan(v,7,settings),moving=plan.clips.filter(c=>!c.freeze);
 expect(moving.map(c=>[c.sourceStart,c.frames])).toEqual([[1,30],[4,60]]);
 expect(plan.clips[1].sourceStart).toBeCloseTo(1+29/30,8);expect(plan.totalFrames).toBe(150);validatePlan(plan,7);
});

it('combined dialogue duration cannot silently repeat its parent source footage',()=>{
 const v=voice();v.segments=v.segments.map(s=>({...s,parentId:'event',sourceStart:1,sourceEnd:2}));
 expect(()=>makePlan(v,6,settings)).toThrow('le faltan');
 const allowed=makePlan(v,6,{...settings,repetition:'allow'});expect(allowed.clips[0].sourceStart).toBe(1);expect(allowed.clips.at(-1)?.sourceStart).toBe(1);
 expect(allowed.clips.filter(c=>!c.freeze).every(c=>c.sourceStart>=1&&c.sourceStart+c.frames/30<=2)).toBe(true);
});

async function fixture(){
 const directory=await mkdtemp(path.join(root,'project-')),folder=path.join(directory,'p'),original=path.join(directory,'source.mp4'),audio=path.join(directory,'voice.wav');await mkdir(folder);
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=30:duration=6','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',original]);
 execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','sine=duration=4:sample_rate=48000','-ac','1','-c:a','pcm_s16le',audio]);
 const r=voice(),projects={get:async()=>({duration:6}),folder:()=>folder,media:async()=>original} as unknown as Projects,voices={state:async()=>({result:r,stale:false,job:{status:'completed'}}),media:async()=>audio} as unknown as Voices;
 return {montage:new Montage(new Engine(directory),projects,voices),folder};
}
async function finish(montage:Montage){
 for(let attempt=0;attempt<1500;attempt++){const state=await montage.state('p');if(state.job.status!=='running')return state;await new Promise(r=>setTimeout(r,10));}throw Error('Montage timeout');
}

it('splitting a paused image keeps the same source frame; shot proposals do not replace it with moving footage',async()=>{
 const f=await fixture();await writeFile(path.join(f.folder,'analysis.json'),JSON.stringify({shots:[{id:'one',start:0,end:6}],transcript:[]}));
 const plan=await f.montage.prepare('p',settings),frozen=plan.clips.find(c=>c.freeze)!;
 expect(frozen.sourceStart).toBeCloseTo(1+29/30,8);
 expect((await f.montage.candidates('p',frozen.id)).candidates).toEqual([]);
 const split=await f.montage.split('p',frozen.id,plan.revision,15),parts=split.clips.filter(c=>c.freeze);
 expect(parts.map(c=>c.sourceStart)).toEqual([frozen.sourceStart,frozen.sourceStart]);
 expect(parts.reduce((n,c)=>n+c.frames,0)).toBe(60);expect(split.totalFrames).toBe(120);validatePlan(split,6);
 const restored=await f.montage.undo('p',split.revision);expect(restored.clips).toEqual(plan.clips);
});

it('real export freezes only the sketch, resumes moving images and preserves measured audio and cached export',async()=>{
 const f=await fixture();let plan=await f.montage.prepare('p',settings);plan=await f.montage.review('p',plan.revision);await f.montage.start('p',plan.revision);const first=await finish(f.montage);
 expect(first.job.status,first.job.message).toBe('completed');expect(first.result).toMatchObject({duration:4,renderedClips:3,reusedClips:0});
 const file=await f.montage.media('p',first.result!.runId),bytes=await readFile(file);
 const pixels=(time:string)=>execFileSync('ffmpeg',['-v','error','-ss',time,'-i',file,'-frames:v','1','-vf','scale=160:90','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
 const held=pixels('1.2'),later=pixels('2.8');
 // Lossy frames can differ slightly, but a held test pattern remains visually unchanged.
 let error=0;for(let i=0;i<held.length;i++)error+=Math.abs(held[i]-later[i]);expect(error/held.length).toBeLessThan(.4);
 const lastStory=pixels('0.98');let pauseJump=0;for(let i=0;i<held.length;i++)pauseJump+=Math.abs(held[i]-lastStory[i]);expect(pauseJump/held.length).toBeLessThan(1);
 const moving=pixels('3.2');let changed=0;for(let i=0;i<held.length;i++)changed+=Math.abs(held[i]-moving[i]);expect(changed/held.length).toBeGreaterThan(8);
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','format=duration:stream=codec_type,duration,width,height','-of','json',file],{encoding:'utf8'}));
 expect(probe.streams.find((s:{codec_type:string})=>s.codec_type==='video')).toMatchObject({width:1280,height:720});
 expect(Number(probe.streams.find((s:{codec_type:string})=>s.codec_type==='audio').duration)).toBeCloseTo(4,1);
 const pcm=execFileSync('ffmpeg',['-v','error','-i',file,'-map','0:a:0','-ac','1','-ar','8000','-f','s16le','pipe:1']);expect(pcm.some(byte=>byte!==0)).toBe(true);
 await f.montage.start('p',plan.revision);const cached=await finish(f.montage);expect(cached.job.status,cached.job.message).toBe('completed');expect(cached.result).toMatchObject({renderedClips:0,reusedClips:3});expect((await readFile(await f.montage.media('p',cached.result!.runId))).length).toBe(bytes.length);
},30000);
