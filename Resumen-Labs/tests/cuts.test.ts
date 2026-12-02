import {it,expect,afterEach} from 'vitest';
import {mkdtemp,mkdir,rm,writeFile,readFile,stat,readdir} from 'node:fs/promises';
import os from 'node:os';import path from 'node:path';
import {selectCuts,cutDialogues} from '../server/src/cut-selection';
import {Cuts} from '../server/src/cuts';import {command} from '../server/src/voices';
import type {AnalysisResult} from '../shared/src/types';
const dirs:string[]=[];afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
const data=(duration=120):AnalysisResult=>({schemaVersion:1,projectId:'p',createdAt:'today',options:{dialogue:false,audioIndex:null,threshold:.3,language:'es'},shots:[{id:'s1',start:0,end:duration}],transcript:[{id:'d1',start:2,end:5,text:'No te vayas.',words:[],language:'es'}],dialogueStatus:'done'});
it('proposes chronological nonoverlapping ranges within bounds and exact budget without model calls',()=>{const a=data(7200);a.shots=Array.from({length:720},(_,i)=>({id:'s'+i,start:i*10,end:(i+1)*10}));const clips=selectCuts(a,7200,1500,100,7000);expect(clips.length).toBeGreaterThan(20);expect(clips.reduce((s,c)=>s+c.end-c.start,0)).toBeCloseTo(1500);clips.forEach((c,i)=>{expect(c.start).toBeGreaterThanOrEqual(i?clips[i-1].end:100);expect(c.end).toBeLessThanOrEqual(7000);});expect(selectCuts(a,7200,8000).reduce((s,c)=>s+c.end-c.start,0)).toBeCloseTo(7200);});
it('maps clipped dialogue to output time, preserving wording and marking partial speech',()=>{const a=data();a.transcript=[{...a.transcript[0],start:8,end:13},{...a.transcript[0],id:'d2',start:30,end:32}];expect(cutDialogues([{id:'cut-1',start:10,end:20,reason:''},{id:'cut-2',start:30,end:35,reason:''}],a.transcript)).toEqual([expect.objectContaining({text:'No te vayas.',start:0,end:3,partial:true}),expect.objectContaining({start:10,end:12,partial:false})]);});
async function fixture(){const dir=await mkdtemp(path.join(os.tmpdir(),'cuts-'));dirs.push(dir);await mkdir(path.join(dir,'p'));const media=path.join(dir,'source.mp4');await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=160x90:r=30:d=6','-f','lavfi','-i','sine=frequency=440:duration=6','-c:v','libx264','-preset','ultrafast','-c:a','aac','-shortest',media],new AbortController().signal);const a=data(6);const projects={folder:()=>path.join(dir,'p'),get:async()=>({duration:6,audioTracks:[{index:1}]}),media:async()=>media};const analysis={state:async()=>({job:{status:'completed'},result:a})};const engine={settings:async()=>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'})};const create=()=>new Cuts(engine as any,projects as any,analysis as any);return {dir,a,cuts:create(),create};}
async function finish(c:Cuts,attempts=300){for(let i=0;i<attempts;i++){const s=await c.state('p');if(s.job.status!=='running')return s;await new Promise(r=>setTimeout(r,30));}throw Error('timeout');}
it('renders silent video, retains script separately, reuses verified clips on restart and rejects stale edits',async()=>{const f=await fixture();let s=await f.cuts.propose('p',{minutes:1,start:0,end:6});const revision=s.plan!.revision;await expect(f.cuts.render('p',revision)).rejects.toThrow('Revisa');s=await f.cuts.edit('p',{revision,clips:[{id:'cut-1',start:1,end:5}],narration:'Guion narrado aparte.'});await expect(f.cuts.review('p',revision)).rejects.toThrow('Cambió');await f.cuts.review('p',s.plan!.revision);await f.cuts.render('p',s.plan!.revision);s=await finish(f.cuts);expect(s.job.status,s.job.message).toBe('completed');const video=await f.cuts.media('p',s.result!.runId);const probe=JSON.parse(await command('ffprobe',['-v','error','-show_streams','-of','json',video],new AbortController().signal));expect(probe.streams.map((v:any)=>v.codec_type)).toEqual(['video']);const bytes=await readFile(video);expect(bytes.length).toBeGreaterThan(1000);const part=(await readdir(path.dirname(video))).find(n=>n.endsWith('.mp4')&&n!=='summary.mp4')!;const stamp=(await stat(path.join(path.dirname(video),part))).mtimeMs;const reopened=f.create();await reopened.render('p',s.plan!.revision);s=await finish(reopened);expect(s.job.status,s.job.message).toBe('completed');expect((await stat(path.join(path.dirname(video),part))).mtimeMs).toBe(stamp);expect((await reopened.text('p')).narration).toBe('Guion narrado aparte.');await expect(reopened.media('p','../../x')).rejects.toThrow();f.a.transcript[0].text='Cambió.';expect((await reopened.state('p')).stale).toBe(true);await expect(reopened.render('p',s.plan!.revision)).rejects.toThrow('Cambió');},30000);
it('persists failure and allows resume without destroying previous files',async()=>{const f=await fixture();const s=await f.cuts.propose('p',{minutes:1,start:0,end:6});await expect(f.cuts.edit('p',{revision:s.plan!.revision,clips:[{id:'cut-1',start:4,end:3}],narration:''})).rejects.toThrow();await writeFile(path.join(f.dir,'p','cuts-job.json'),JSON.stringify({status:'running',progress:30,message:'x'}));expect((await f.create().state('p')).job.status).toBe('interrupted');expect((await f.cuts.state('p')).plan?.revision).toBe(s.plan?.revision);});

it('joins three real cuts without per-cut AAC delay and retains output dialogue offsets',async()=>{const f=await fixture();let s=await f.cuts.propose('p',{minutes:1,start:0,end:6});const planFile=path.join(f.dir,'p','cuts-plan.json');const p=s.plan!;p.clips=[{id:'cut-1',start:0,end:1,reason:''},{id:'cut-2',start:2,end:3,reason:''},{id:'cut-3',start:4,end:5,reason:''}];await writeFile(planFile,JSON.stringify(p));await f.cuts.review('p',p.revision);await f.cuts.render('p',p.revision);s=await finish(f.cuts);expect(s.job.status,s.job.message).toBe('completed');const out=await f.cuts.media('p',s.result!.runId);const probe=JSON.parse(await command('ffprobe',['-v','error','-show_entries','stream=codec_type,duration:format=duration','-of','json',out],new AbortController().signal));expect(Math.abs(Number(probe.format.duration)-3)).toBeLessThan(.05);expect((await f.cuts.text('p')).dialogues.map(l=>l.start)).toEqual([1,2]);},30000);
it('renders all 391 fractional cuts and reuses completed parts after cancellation',async()=>{
 const f=await fixture();
 const {plan}=await f.cuts.propose('p',{minutes:1,start:0,end:6});
 const clips=Array.from({length:391},(_,i)=>({id:'cut-'+(i+1),start:0,end:.242,reason:''}));
 await writeFile(path.join(f.dir,'p','cuts-plan.json'),JSON.stringify({...plan,clips,reviewed:true}));
 const folder=path.join(f.dir,'p','cuts-render-'+plan!.revision);
 await f.cuts.render('p',plan!.revision);
 let marker:string|undefined;
 for(let i=0;i<300&&!marker;i++){
  marker=(await readdir(folder).catch(()=>[])).find(name=>name.endsWith('.mp4.sha256'));
  if(!marker)await new Promise(r=>setTimeout(r,20));
 }
 expect(marker).toBeDefined();
 const checkpoint=await stat(path.join(folder,marker!));
 await f.cuts.cancel('p');
 expect((await finish(f.cuts)).job.status).toBe('cancelled');
 const reopened=f.create();
 await reopened.render('p',plan!.revision);
 const state=await finish(reopened,1300);
 expect(state.job.status,state.job.message).toBe('completed');
 expect((await stat(path.join(folder,marker!))).mtimeMs).toBe(checkpoint.mtimeMs);
 const file=await reopened.media('p',state.result!.runId);
 const probe=JSON.parse(await command('ffprobe',['-v','error','-show_entries','stream=codec_type,nb_frames,duration','-of','json',file],new AbortController().signal));
 expect(probe.streams).toHaveLength(1);
 expect(probe.streams[0]).toMatchObject({codec_type:'video',nb_frames:'2839'});
 expect(Number(probe.streams[0].duration)).toBeCloseTo(2839/30,2);
},60000);
