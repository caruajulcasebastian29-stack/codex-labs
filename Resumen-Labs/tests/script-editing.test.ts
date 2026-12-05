import {InvalidModelAnswerError} from '../server/src/story';
import {it,expect,afterEach,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,readFile,rm,stat} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {ScriptEditing} from '../server/src/script-editing';import {planNarratedCuts} from '../server/src/script-mount';
import {Cuts,frameCounts} from '../server/src/cuts';import {EditingScriptInput,TimedMontageInput,parseEditingText} from '../shared/src/script-editing';
import {command,type VoiceProvider} from '../server/src/voices';import {SceneSampleInputSchema,type SemanticModel} from '../server/src/semantic-model';import type {RetrievalModel} from '../server/src/script-retrieval';
const dirs:string[]=[];afterEach(async()=>{for(const dir of dirs.splice(0))await rm(dir,{recursive:true,force:true});});
const vector=(i:number)=>Array.from({length:768},(_,n)=>Number(n===i));
async function fixture(){const dir=await mkdtemp(path.join(os.tmpdir(),'script-editing-'));dirs.push(dir);await mkdir(path.join(dir,'p'));const media=path.join(dir,'movie.mp4');await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=red:s=160x90:r=30:d=4','-f','lavfi','-i','color=c=blue:s=160x90:r=30:d=4','-f','lavfi','-i','sine=frequency=900:duration=8','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-map','2:a','-c:v','libx264','-preset','ultrafast','-c:a','aac','-shortest',media],new AbortController().signal);
 const a={schemaVersion:1,projectId:'p',createdAt:'today',options:{dialogue:false,audioIndex:null,language:'es',threshold:.3},shots:[{id:'red',start:0,end:4},{id:'blue',start:4,end:8}],transcript:[],dialogueStatus:'skipped'};
 const engine={settings:async()=>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'})} as any,projects={folder:()=>path.join(dir,'p'),media:async()=>media,get:async()=>({id:'p',duration:8,audioTracks:[{index:1}]})} as any,analysis={state:async()=>({job:{status:'completed'},result:a})} as any;
 let embeds=0,checks:number[]=[],closed=false,fail=false,rejectAll=false,signatures=0,syntheses=0,failVoice=false;const spoken:{voice:string;text:string}[]=[];let workerImage=0,repeatFailure=false;
 const retrievalFactory=():RetrievalModel=>({start:async()=>{workerImage=0;closed=false;},images:async rgb=>{expect(rgb).toHaveLength(3);embeds++;return vector(Buffer.from(rgb[0],'base64')[2]>Buffer.from(rgb[0],'base64')[0]?1:0);},text:async()=>vector(0),close:()=>{closed=true;}});
 const visual:SemanticModel={models:async()=>['local'],assertReady:async()=>{expect(closed).toBe(true);},describe:async()=>{throw Error('No full-movie caption pass');},match:async()=>{throw Error('No textual selector');},verify:async(_m,_text,window)=>{SceneSampleInputSchema.parse(window);checks.push(window.start);if(repeatFailure&&_text.includes('repite'))throw new InvalidModelAnswerError('lectura incompleta');if(fail&&window.start===4)throw Error('Interrupción real de prueba');return {matches:!rejectAll&&!_text.includes('imposible')&&(_text.includes('última')?window.start>=7.2:_text.includes('roja')?window.start<4:window.start>=4),kind:'story',reason:window.start>=4?'Se ve la escena azul.':'La escena roja no muestra la idea.'};}};
 const voice:VoiceProvider={ready:async()=>true,list:async()=>[{id:'test~0',name:'Test',modelPath:'test',speaker:0,language:'es'}],signature:async()=>{signatures++;return 'voice-sha';},synthesize:async(_v,text,_speed,file,signal)=>{syntheses++;if(failVoice)throw Error('Voice failed before publication');spoken.push({voice:_v.id,text});await command('ffmpeg',['-v','error','-y','-f','lavfi','-i','sine=frequency=440:duration=2','-c:a','pcm_s16le',file],signal);}};
 const cuts=new Cuts(engine,projects,analysis),create=()=>new ScriptEditing(engine,projects,analysis,cuts,retrievalFactory,visual,voice);return {dir,editing:create(),create,cuts,a,counts:()=>({embeds,checks:[...checks],signatures,syntheses,spoken:[...spoken]}),fail:()=>{fail=true;},recover:()=>{fail=false;},reject:()=>{rejectAll=true;},breakVoice:()=>{failVoice=true;},setRepeatFailure:(value:boolean)=>{repeatFailure=value;}};
}
async function finish(editing:ScriptEditing){for(let i=0;i<800;i++){const s=await editing.state('p');if(s.job.status!=='running')return s;await new Promise(r=>setTimeout(r,20));}throw Error('Job timeout');}
async function save(f:Awaited<ReturnType<typeof fixture>>){const units=parseEditingText('MAX: La escena azul aparece.');return (await f.editing.save('p',{text:units.map(u=>u.text).join('\n\n'),units})).script!;}
it('preserves the spoken script and rejects duplicate IDs or omitted words',()=>{const units=parseEditingText('MAX: Hola.\n\nREX: Adiós.');expect(units.map(u=>u.text)).toEqual(['Hola.','Adiós.']);expect(units.every(u=>u.speaker===undefined)).toBe(true);expect(EditingScriptInput.safeParse({text:'Hola.',units}).success).toBe(false);});
it('rejects the top similarity result, checks actual images and resumes negatives after restart',async()=>{const f=await fixture(),script=await save(f);f.fail();await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});let state=await finish(f.editing);expect(state.job.status).toBe('failed');expect(f.counts().checks).toEqual([0,4]);expect(f.counts().embeds).toBe(2);f.recover();const reopened=f.create();await reopened.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});state=await finish(reopened);expect(state.job.status,state.job.message).toBe('completed');expect(f.counts().checks).toEqual([0,4,4]);expect(f.counts().embeds).toBe(2);expect(state.result!.matches[0].start).toBe(4);expect((await readFile(await reopened.frame('p','unit-1',1)))[0]).toBe(255);await reopened.review('p',state.result!.revision);expect((await f.cuts.state('p')).plan?.mode).toBe('script');},30000);
it('keeps unmatched blocks pending and blocks review instead of filling a random scene',async()=>{const f=await fixture(),script=await save(f);f.reject();await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});const s=await finish(f.editing);expect(s.result?.matches).toHaveLength(0);expect(s.result?.pending).toHaveLength(1);await expect(f.editing.review('p',s.result!.revision)).rejects.toThrow('pendientes');expect((await f.cuts.state('p')).plan).toBeNull();},30000);
it('exports SILENT cuts, synthesizes script only afterwards and combines without the movie audio',async()=>{const f=await fixture(),script=await save(f);await expect(f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1})).rejects.toThrow('Primero');await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});let s=await finish(f.editing);await f.editing.review('p',s.result!.revision);const plan=(await f.cuts.state('p')).plan!;await f.cuts.render('p',plan.revision);let c=await f.cuts.state('p');for(let i=0;i<500&&c.job.status==='running';i++){await new Promise(r=>setTimeout(r,20));c=await f.cuts.state('p');}expect(c.job.status,c.job.message).toBe('completed');const silent=await f.cuts.media('p',c.result!.runId);const probe=JSON.parse(await command('ffprobe',['-v','error','-show_streams','-of','json',silent],new AbortController().signal));expect(probe.streams.map((v:any)=>v.codec_type)).toEqual(['video']);await f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1});s=await finish(f.editing);expect(s.narration?.seconds).toBeCloseTo(2,1);expect(f.counts().signatures).toBe(1);await f.editing.combine('p',script.revision);s=await finish(f.editing);expect(s.job.status,s.job.message).toBe('completed');expect(s.combined).not.toBeNull();const combined=await f.editing.media('p','combined');const final=JSON.parse(await command('ffprobe',['-v','error','-show_streams','-show_format','-of','json',combined],new AbortController().signal));expect(final.streams.map((v:any)=>v.codec_type)).toEqual(['video','audio']);expect(Number(final.format.duration)).toBeCloseTo(2,1);expect(s.combined?.timeline?.[0]).toMatchObject({unitId:'unit-1',narration:{start:0,end:2},output:{start:0,end:2}});const data=await readFile(silent);expect(data.length).toBeGreaterThan(1000);await f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1});s=await finish(f.editing);expect(f.counts().syntheses).toBe(1);expect(s.combined).toBeNull();},30000);

it('keeps verified script order even when it reverses source chronology',async()=>{const f=await fixture();const units=parseEditingText('MAX: La escena azul aparece.\n\nREX: La escena roja aparece.').map((unit,i)=>({...unit,speaker:i===0?'max' as const:'rex' as const}));const script=(await f.editing.save('p',{text:units.map(u=>u.text).join('\n\n'),units})).script!;await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});const result=(await finish(f.editing)).result!;expect(result.pending).toHaveLength(0);await f.editing.review('p',result.revision);expect((await f.cuts.state('p')).plan!.clips.map(c=>c.start)).toEqual([4,0]);await f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1});const narrated=await finish(f.editing);expect(narrated.job.status).toBe('completed');expect(f.counts().spoken).toEqual(units.map(unit=>({voice:'test~0',text:unit.text})));const changed=[{...units[0],visualQuery:'Un nuevo objeto.'},units[1]];const revised=(await f.editing.save('p',{text:changed.map(u=>u.text).join('\n\n'),units:changed})).script!;const before=f.counts();await f.editing.search('p',{revision:revised.revision,model:'local',extend:false,start:0,end:8});await finish(f.editing);expect(f.counts().embeds).toBe(before.embeds);expect(f.counts().checks.slice(before.checks.length)).toEqual([4]);},30000);

it('does not advertise completion before its final checkpoint and active lock are released',async()=>{const f=await fixture(),script=await save(f);let entered!:()=>void,release!:()=>void;const waiting=new Promise<void>(r=>entered=r),gate=new Promise<void>(r=>release=r),original=(f.editing as any).write.bind(f.editing);vi.spyOn(f.editing as any,'write').mockImplementation(async(id:any,name:any,value:any)=>{if(name==='editing-job.json'&&value.status==='completed'){entered();await gate;}return original(id,name,value);});await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});await waiting;expect((await f.editing.state('p')).job.status).toBe('running');expect(f.editing.isRunning()).toBe(true);release();const s=await finish(f.editing);expect(s.job.status).toBe('completed');expect(f.editing.isRunning()).toBe(false);},30000);

it('preserves the last published narration bytes when a new voice attempt fails',async()=>{const f=await fixture(),script=await save(f);await f.editing.search('p',{revision:script.revision,model:'local',extend:false,start:0,end:8});const matched=await finish(f.editing);await f.editing.review('p',matched.result!.revision);await f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1});const good=await finish(f.editing),original=await readFile(await f.editing.media('p','voice'));f.breakVoice();await f.editing.narrate('p',{revision:script.revision,voice:'test~0',speed:1.1});const failed=await finish(f.editing);expect(failed.job.status).toBe('failed');expect(failed.narration?.revision).toBe(good.narration?.revision);expect(await readFile(await f.editing.media('p','voice'))).toEqual(original);},30000);
it('lets a verified chapter render and narrate while another block stays pending',async()=>{
 const f=await fixture();
 const units=parseEditingText('La escena azul aparece.\n\nAlgo imposible.\n\nLa escena roja aparece.');
 const {script}=await f.editing.save('p',{text:units.map(unit=>unit.text).join('\n\n'),units});
 await f.editing.search('p',{revision:script!.revision,model:'local',extend:false,start:0,end:8});
 const found=await finish(f.editing);
 expect(found.result?.pending.map(item=>item.unitId)).toEqual(['unit-2']);
 await expect(f.editing.review('p',found.result!.revision)).rejects.toThrow('pendientes');
 await expect(f.editing.review('p',found.result!.revision,{from:1,to:2})).rejects.toThrow('pendientes');
 await f.editing.review('p',found.result!.revision,{from:1,to:1});
 const {plan}=await f.cuts.state('p');
 expect(plan?.chapter).toEqual({from:1,to:1});
 expect(plan?.clips).toHaveLength(1);
 await f.cuts.render('p',plan!.revision);
 for(let i=0;i<300&&(await f.cuts.state('p')).job.status==='running';i++)await new Promise(r=>setTimeout(r,20));
 expect((await f.cuts.state('p')).job.status).toBe('completed');
 await f.editing.narrate('p',{revision:script!.revision,voice:'test~0',speed:1});
 const narrated=await finish(f.editing);
 expect(narrated.narration?.chapter).toEqual({from:1,to:1});
 expect(f.counts().spoken.map(row=>row.text)).toEqual([units[0].text]);
 await f.editing.combine('p',script!.revision);
 const combined=await finish(f.editing);
 expect(combined.combined).not.toBeNull();
 expect(combined.script?.units).toHaveLength(3);
 expect(combined.result?.pending).toHaveLength(1);
 await f.editing.review('p',found.result!.revision,{from:3,to:3});
 const changed=await f.editing.state('p');
 expect(changed.narration).toBeNull();
 expect(changed.combined).toBeNull();
},30000);

it('continues after unreadable candidates and tries only those candidates again on resume',async()=>{
 const f=await fixture();
 const units=parseEditingText('La descripción se repite.\n\nLa escena roja aparece.');
 const {script}=await f.editing.save('p',{text:units.map(unit=>unit.text).join('\n\n'),units});
 const input={revision:script!.revision,model:'local',extend:false,start:0,end:8};
 f.setRepeatFailure(true);
 await f.editing.search('p',input);
 const first=await finish(f.editing);
 expect(first.job.status).toBe('completed');
 expect(first.result!.pending).toMatchObject([{unitId:'unit-1',exhausted:false}]);
 expect(first.result!.matches.map(match=>match.unitId)).toEqual(['unit-2']);
 const checked=f.counts().checks.length;
 f.setRepeatFailure(false);
 const reopened=f.create();
 await reopened.search('p',input);
 const resumed=await finish(reopened);
 expect(resumed.result?.pending).toEqual([]);
 expect(resumed.result?.matches.map(match=>match.unitId).sort()).toEqual(['unit-1','unit-2']);
 expect(f.counts().checks.slice(checked)).toEqual([4]);
},30000);

it('expands the whole script search automatically when the first eight candidates are insufficient',async()=>{
 const f=await fixture();
 f.a.shots=Array.from({length:10},(_,index)=>({id:'shot-'+index,start:index*.8,end:(index+1)*.8}));
 const units=parseEditingText('La última escena muestra la resolución.\n\nLa escena roja aparece.');
 const {script}=await f.editing.save('p',{text:units.map(unit=>unit.text).join('\n\n'),units});
 await f.editing.search('p',{revision:script!.revision,model:'local',extend:false,start:0,end:8});
 const state=await finish(f.editing);
 expect(state.job.status,state.job.message).toBe('completed');
 expect(state.result?.pending).toEqual([]);
 expect(state.result?.matches.map(match=>match.unitId)).toEqual(['unit-1','unit-2']);
 expect(state.result?.matches[0].start).toBeCloseTo(7.2);
 await f.editing.review('p',state.result!.revision);
 expect((await f.cuts.state('p')).plan?.clips).toHaveLength(2);
},45000);

it('montages two real source colors at narration transitions and reports each source interval',async()=>{
 const f=await fixture(),units=parseEditingText('La escena azul aparece.\n\nLa escena roja aparece.');
 const {script}=await f.editing.save('p',{text:units.map(unit=>unit.text).join('\n\n'),units});
 await f.editing.search('p',{revision:script!.revision,model:'local',extend:false});
 const found=await finish(f.editing);
 expect(found.result).toMatchObject({start:0,end:8});
 await f.editing.review('p',found.result!.revision);
 const {plan}=await f.cuts.state('p');
 await f.cuts.render('p',plan!.revision);
 await vi.waitFor(async()=>expect((await f.cuts.state('p')).job.status).toBe('completed'),{timeout:20000});
 await f.editing.narrate('p',{revision:script!.revision,voice:'test~0',speed:1});
 expect((await finish(f.editing)).narration?.timing).toEqual([{unitId:'unit-1',start:0,end:2},{unitId:'unit-2',start:2,end:4}]);
 await f.editing.combine('p',script!.revision);
 const mounted=await finish(f.editing);
 expect(mounted.job.status,mounted.job.message).toBe('completed');
 const timeline=mounted.combined!.timeline!;
 expect(timeline.map(block=>block.output)).toEqual([{start:0,end:2},{start:2,end:4}]);
 expect(timeline.map(block=>block.source)).toEqual([{start:5,end:7},{start:1,end:3}]);
 const output=await f.editing.media('p','combined');
 const signal=new AbortController().signal;
 for(const [time,channel] of [[1,2],[3,0]] as const){
  const pixel=path.join(f.dir,'pixel-'+time);
  await command('ffmpeg',['-v','error','-ss',String(time),'-i',output,'-frames:v','1','-vf','scale=1:1,format=rgb24','-f','rawvideo',pixel],signal);
  const values=await readFile(pixel);
  expect(values[channel]).toBeGreaterThan(200);
  expect(values[channel===0?2:0]).toBeLessThan(30);
 }
},45000);

it('ignores legacy source-range tags when building spoken units',()=>{
 const units=parseEditingText('[cut-18 | 2241.81–2285.91]\n\nLa narración.\n\n[cut-19 | película 2400.00–2410.00 s]\n\nLa respuesta.');
 expect(units.map(unit=>unit.text)).toEqual(['La narración.','La respuesta.']);
});

it('mounts on the original dialogue clock without running visual verification',async()=>{
 const f=await fixture();
 Object.assign(f.a,{transcript:[
  {id:'line-1',start:.25,end:3.75,text:'Pregunta original.',words:[],language:'es'},
  {id:'line-2',start:4.25,end:7.75,text:'Respuesta original.',words:[],language:'es'}
 ]});
 const original=await f.editing.dialogueExchange('p');
 const annotated={...original,dialogues:original.dialogues.map((line,i)=>({...line,speaker:i?'Ana':null}))};
 await expect(f.editing.labelDialogues('p',{...annotated,dialogues:[{...annotated.dialogues[0],start:.5},annotated.dialogues[1]]})).rejects.toThrow('IDs, tiempos');
 const {dialogueRevision}=await f.editing.labelDialogues('p',annotated);
 await expect(f.editing.importTimedMontage('p',{dialogueRevision,blocks:[{first:'line-3',last:'line-2',text:'Inventado.',transition:'cut'}]})).rejects.toThrow('referencias');
 const state=await f.editing.importTimedMontage('p',{dialogueRevision,blocks:[
  {first:'line-1',last:'line-1',text:'Empieza el relato.',transition:'cut'},
  {first:'line-2',last:'line-2',text:'Acotación de la escena graciosa',transition:'fade',audio:'original',sourceStart:4.75,sourceEnd:6.25},
  {first:'line-1',last:'line-1',text:'Continúa el relato.',transition:'cut'}
 ]});
 expect(state.result?.matches.map(({start,end,verification})=>[start,end,verification])).toEqual([[.25,3.75,'dialogue'],[4.75,6.25,'dialogue'],[.25,3.75,'dialogue']]);
 expect(state.result?.matches[1].reason).toContain('Ana');
 expect(f.counts()).toMatchObject({embeds:0,checks:[]});
 await f.editing.review('p',state.result!.revision);
 const cuts=await f.cuts.state('p');
 await f.cuts.render('p',cuts.plan!.revision);
 await vi.waitFor(async()=>expect((await f.cuts.state('p')).job.status).toBe('completed'),{timeout:20000});
 await f.editing.narrate('p',{revision:state.script!.revision,voice:'test~0',speed:1});
 const narrated=await finish(f.editing);
 expect(narrated.job.status,narrated.job.message).toBe('completed');
 expect(f.counts().spoken.map(item=>item.text)).toEqual(['Empieza el relato.','Continúa el relato.']);
 await f.editing.combine('p',state.script!.revision);
 const mounted=await finish(f.editing);
 expect(mounted.job.status,mounted.job.message).toBe('completed');
 expect(mounted.combined?.timeline?.map(block=>[block.output.start,block.output.end,block.transition])).toEqual([[0,2,null],[2,3.5,'fade'],[3.5,5.5,'cut']]);
 expect(mounted.combined?.timeline?.[1]).toMatchObject({source:{start:4.75,end:6.25},audio:'original',speed:1});
 const output=await f.editing.media('p','combined');
 const waveform=async(file:string,seconds:string)=>{
  const raw=path.join(f.dir,'test-audio.raw');
  await command('ffmpeg',['-v','error','-y','-ss',seconds,'-i',file,'-t','0.25','-vn','-ac','1','-ar','8000','-f','s16le',raw],new AbortController().signal);
  return await readFile(raw);
 };
 const frequency=(pcm:Buffer)=>{
  let crossings=0,previous=0;
  for(let i=0;i+1<pcm.length;i+=2){
   const value=pcm.readInt16LE(i);
   if(previous<0&&value>=0)crossings++;
   previous=value;
  }
  return crossings/(pcm.length/(2*8000));
 };
 expect(frequency(await waveform(output,'0.5'))).toBeCloseTo(440,-1);
 expect(frequency(await waveform(output,'2.4'))).toBeCloseTo(900,-1);
 expect(frequency(await waveform(output,'4.2'))).toBeCloseTo(440,-1);
 const paused=await waveform(await f.editing.media('p','voice'),'2.4');
 expect(paused.length).toBeGreaterThan(0);
 expect(paused.every(byte=>byte===0)).toBe(true);
 const pixel=path.join(f.dir,'fade-pixel');
 await command('ffmpeg',['-v','error','-ss','2','-i',output,'-frames:v','1','-vf','scale=1:1,format=rgb24','-f','rawvideo',pixel],new AbortController().signal);
 expect([...await readFile(pixel)].every(v=>v<24)).toBe(true);
 Object.assign(f.a,{transcript:[...original.dialogues.slice(0,1),{...original.dialogues[1],text:'Diálogo corregido.'}]});
 expect(await f.editing.state('p')).toMatchObject({stale:true,dialogueRevision:null});
 await expect(f.cuts.render('p',cuts.plan!.revision)).rejects.toThrow('Cambió');
},45000);

it('recognizes an explicit original audio direction without narrating ambiguous time markers',()=>{
 const block={first:'line-1',last:'line-2',text:'(Aquí dejar el corte con audio original de 01:35.000 a 01:35.230)'};
 const base={dialogueRevision:'a'.repeat(64)};
 expect(TimedMontageInput.parse({...base,blocks:[block]}).blocks[0]).toMatchObject({audio:'original',sourceStart:95,sourceEnd:95.23});
 expect(TimedMontageInput.safeParse({...base,blocks:[{...block,text:'(audio original desde 1.35 hasta 1.35.23)'}]}).success).toBe(false);
 expect(TimedMontageInput.parse({...base,blocks:[{...block,text:'Se oyó el audio original durante la escena.'}]}).blocks[0].audio).toBeUndefined();
});

it('exports the confirmed moment from a movie without transcribed dialogue and protects transition decisions',async()=>{
 const f=await fixture();
 const exchange=await f.editing.dialogueExchange('p',true);
 expect(exchange).toMatchObject({dialogues:[]});
 const movieFingerprint=exchange.movieFingerprint;
 const first={sourceStart:1,sourceEnd:5,timeBasis:'confirmed',text:'La pista aparece.',required:{start:4.2,end:4.9}};
 const second={sourceStart:6,sourceEnd:8,timeBasis:'confirmed',text:'Mira la reacción.',transition:'fade',required:{start:6,end:6.2}};
 const invalid=TimedMontageInput.parse({movieFingerprint,blocks:[{...first,sourceEnd:9}]});
 await expect(f.editing.importTimedMontage('p',invalid)).rejects.toThrow('duración de la película');
 await expect(f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks:[{...first,sourceEnd:4}]}))).rejects.toThrow('dentro del corte');
 const edit=await f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks:[first,second]}));
 const revision=edit.script!.revision;
 await f.editing.review('p',edit.result!.revision);
 await f.editing.narrate('p',{revision,voice:'test~0',speed:1});
 const narration=await finish(f.editing);
 expect(narration.job.status,narration.job.message).toBe('completed');
 expect(f.counts()).toMatchObject({embeds:0,checks:[],spoken:[{text:first.text},{text:second.text}]});
 const preview=await f.editing.previewMount('p',revision);
 expect(preview.blocks.map(block=>block.source)).toEqual([{start:2.9,end:4.9},{start:6,end:8}]);
 expect(preview.blocks.every(block=>block.affected[0].boundary===1)).toBe(true);
 const cuts=(await f.cuts.state('p')).plan!;
 await f.cuts.render('p',cuts.revision);
 await vi.waitFor(async()=>{const current=await f.cuts.state('p');expect(current.job.status,current.job.message).toBe('completed');},{timeout:30000});
 await expect(f.editing.combine('p',{revision,planToken:'0'.repeat(64),transitions:[{boundary:1,choice:'accept'}]})).rejects.toThrow('vista previa actual');
 await expect(f.editing.combine('p',{revision,planToken:preview.token})).rejects.toThrow('Decide los empalmes');
 const sample=await f.editing.transitionSample('p',revision,preview.token,1);
 try{
  const frames=await command('ffprobe',['-v','error','-show_entries','stream=nb_frames','-of','csv=p=0',sample.out],new AbortController().signal);
  expect(Number(frames.trim())).toBe(60);
 }finally{await sample.cleanup();}
 await f.editing.combine('p',{revision,planToken:preview.token,transitions:[{boundary:1,choice:'cut'}]});
 const mounted=await finish(f.editing);
 expect(mounted.job.status,mounted.job.message).toBe('completed');
 expect(mounted.combined?.timeline?.map(block=>block.source)).toEqual(preview.blocks.map(block=>block.source));
 expect(mounted.combined?.timeline?.[1].transition).toBe('cut');
 const pixel=path.join(f.dir,'protected-pixel');
 await command('ffmpeg',['-v','error','-ss','1.5','-i',await f.editing.media('p','combined'),'-frames:v','1','-vf','scale=1:1,format=rgb24','-f','rawvideo',pixel],new AbortController().signal);
 const [r,,b]=await readFile(pixel);
 expect(b).toBeGreaterThan(r+100);
},50000);

it('preserves reviewed time references when a mixed plan has a changed dialogue',async()=>{
 const f=await fixture();
 const line={id:'line-1',start:2,end:4,text:'Un diálogo.',words:[],language:'es'};
 Object.assign(f.a,{transcript:[line]});
 const {revision,movieFingerprint}=await f.editing.dialogueExchange('p',true);
 const imported=await f.editing.importTimedMontage('p',TimedMontageInput.parse({dialogueRevision:revision,movieFingerprint,blocks:[
  {sourceStart:0,sourceEnd:1,timeBasis:'confirmed',text:'Antes de la primera frase.'},
  {first:line.id,last:line.id,text:'Durante el diálogo.'},
  {sourceStart:6,sourceEnd:8,timeBasis:'confirmed',text:'Después de la última frase.'}
 ]}));
 Object.assign(f.a,{transcript:[{...line,text:'Un diálogo corregido.'}]});
 const current=await f.editing.state('p');
 expect(current.stale).toBe(false);
 expect(current.changedUnits).toEqual(['unit-2']);
 await expect(f.editing.review('p',imported.result!.revision)).rejects.toThrow('pendientes');
 await expect(f.editing.review('p',imported.result!.revision,{from:3,to:3})).resolves.toMatchObject({result:{reviewed:true}});
 expect((await f.cuts.state('p')).plan?.clips).toMatchObject([{start:6,end:8}]);
 await writeFile(path.join(f.dir,'movie.mp4'),Buffer.concat([await readFile(path.join(f.dir,'movie.mp4')),Buffer.from('changed')]));
 expect((await f.editing.state('p')).stale).toBe(true);
 const saved=await readFile(path.join(f.dir,'p','editing-script.json'));
 await expect(f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks:[
  {sourceStart:6,sourceEnd:8,timeBasis:'confirmed',text:'La misma escena declarada en otra copia.'}
 ]}))).rejects.toThrow('otra copia');
 expect(await readFile(path.join(f.dir,'p','editing-script.json'))).toEqual(saved);
});

it('does not allow mounting when the generated voice cannot fit the protected interval',async()=>{
 const f=await fixture();
 const {movieFingerprint}=await f.editing.dialogueExchange('p',true);
 const imported=await f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks:[
  {sourceStart:0,sourceEnd:5,timeBasis:'confirmed',text:'Demasiado breve.',required:{start:1,end:4}}
 ]}));
 await f.editing.review('p',imported.result!.revision);
 const revision=imported.script!.revision;
 await f.editing.narrate('p',{revision,voice:'test~0',speed:1});
 await finish(f.editing);
 const plan=(await f.cuts.state('p')).plan!;
 await f.cuts.render('p',plan.revision);
 await vi.waitFor(async()=>{const cut=await f.cuts.state('p');expect(cut.job.status,cut.job.message).toBe('completed');},{timeout:30000});
 const preview=await f.editing.previewMount('p',revision);
 expect(preview.blocks[0].issue).toContain('no cabe');
 await expect(f.editing.combine('p',{revision,planToken:preview.token})).rejects.toThrow('no cabe');
 expect((await f.editing.state('p')).combined).toBeNull();
},45000);


it('covers the end of protected cuts at every millisecond, including original audio after narration',()=>{
 const units=[{id:'unit-1',text:'Narración.'},{id:'unit-2',text:'Audio original.'}];
 for(let ms=0;ms<1000;ms++){
  const end=4+ms/1000,duration=2+ms/1000;
  const clips=[{start:0,end,required:{start:3,end}},
   {start:10,end:10+duration,sourceAudio:1,required:{start:11,end:10+duration}}];
  const voiceEnd=10.01;
  const originalFrames=Math.ceil(duration*30-1e-7);
  const timing=[{unitId:units[0].id,start:0,end:voiceEnd},{unitId:units[1].id,start:voiceEnd,end:voiceEnd+originalFrames/30}];
  const result=planNarratedCuts({units,clips,expectedFrames:frameCounts(clips),timing});
  expect(result[0].issue).toBeUndefined();
  expect(result[1].issue).toBeUndefined();
  expect(result[0].timeline.source.end).toBeCloseTo(end,6);
  expect(result[1].timeline.source.end).toBeCloseTo(10+duration,6);
 }
});

it('refuses to import confirmed seconds without a fingerprint and accepts identical file bytes',async()=>{
 const f=await fixture();
 const original=await readFile(path.join(f.dir,'movie.mp4'));
 const {movieFingerprint}=await f.editing.dialogueExchange('p',true);
 const blocks=[{sourceStart:0,sourceEnd:1,timeBasis:'confirmed',text:'Una toma muda.'}];
 await expect(f.editing.importTimedMontage('p',TimedMontageInput.parse({blocks}))).rejects.toThrow('huella');
 await writeFile(path.join(f.dir,'movie.mp4'),original);
 expect((await f.editing.dialogueExchange('p',true)).movieFingerprint).toBe(movieFingerprint);
 await expect(f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks}))).resolves.toMatchObject({stale:false});
});


it('keeps a protected interval longer than the narration, padding each cut without changing the saved WAV',async()=>{
 const f=await fixture();
 const {movieFingerprint}=await f.editing.dialogueExchange('p',true);
 const blocks=[
  {sourceStart:0,sourceEnd:4,timeBasis:'confirmed',required:{start:.3,end:3.8},text:'Se ve el plano completo.'},
  {sourceStart:4,sourceEnd:5,timeBasis:'confirmed',audio:'original'},
  {sourceStart:5,sourceEnd:8,timeBasis:'confirmed',text:'Sigue la narración.'}
 ];
 const imported=await f.editing.importTimedMontage('p',TimedMontageInput.parse({movieFingerprint,blocks}));
 await f.editing.review('p',imported.result!.revision);
 const revision=imported.script!.revision;
 await f.editing.narrate('p',{revision,voice:'test~0',speed:.88});
 const narration=await finish(f.editing);
 expect(narration.narration?.options).toMatchObject({speed:.88});
 const wav=await f.editing.media('p','voice'),original=await readFile(wav);
 const shorter=await f.editing.previewMount('p',revision);
 expect(shorter.blocks[0].issue).toContain('Faltan 1.50 s');
 const full=await f.editing.previewMount('p',revision,true);
 expect(full.token).not.toBe(shorter.token);
 expect(full.blocks.every(block=>!block.issue)).toBe(true);
 expect(full.blocks.map(block=>block.source)).toEqual([{start:0,end:4},{start:4,end:5},{start:5,end:8}]);
 const cutPlan=(await f.cuts.state('p')).plan!;
 await f.cuts.render('p',cutPlan.revision);
 await vi.waitFor(async()=>{const s=await f.cuts.state('p');expect(s.job.status,s.job.message).toBe('completed');},{timeout:30000});
 await expect(f.editing.combine('p',{revision,keepFullCuts:true,planToken:shorter.token})).rejects.toThrow('vista previa');
 await f.editing.combine('p',{revision,keepFullCuts:true,planToken:full.token});
 const state=await finish(f.editing);
 expect(state.job.status,state.job.message).toBe('completed');
 expect(state.combined?.timeline?.map(block=>block.output)).toEqual([{start:0,end:4},{start:4,end:5},{start:5,end:8}]);
 const output=await f.editing.media('p','combined');
 const frequency=async(time:number)=>{
  const raw=path.join(f.dir,'kept-cuts-audio.raw');
  await command('ffmpeg',['-v','error','-y','-ss',String(time),'-i',output,'-t','0.25','-vn','-ac','1','-ar','8000','-f','s16le',raw],new AbortController().signal);
  const pcm=await readFile(raw);
  let crossings=0,previous=0,peak=0;
  for(let i=0;i+1<pcm.length;i+=2){
   const value=pcm.readInt16LE(i);
   peak=Math.max(peak,Math.abs(value));
   if(previous<0&&value>=0)crossings++;
   previous=value;
  }
  return {hz:crossings/(pcm.length/16000),peak};
 };
 expect((await frequency(.5)).hz).toBeCloseTo(440,-1);
 expect((await frequency(2.5)).peak).toBeLessThan(10);
 expect((await frequency(4.2)).hz).toBeCloseTo(900,-1);
 expect((await frequency(5.2)).hz).toBeCloseTo(440,-1);
 expect((await frequency(7.5)).peak).toBeLessThan(10);
 expect(await readFile(await f.editing.media('p','voice'))).toEqual(original);
},50000);

it('does not lose a protected original-audio frame at a half-frame boundary',()=>{
 const units=[{id:'unit-1',text:'Primero.'},{id:'unit-2',text:'Audio original.'},{id:'unit-3',text:'Después.'}];
 for(const [start,end,audioStart,audioEnd] of [[8.297,12.042,223200,404000],[39.319,41.579,1471200,1580000]]){
  const clips=[{start:0,end:3},{start,end,sourceAudio:1,required:{start,end}},{start:0,end:1}];
  const timing=[{unitId:units[0].id,start:0,end:audioStart/48000},{unitId:units[1].id,start:audioStart/48000,end:audioEnd/48000},
   {unitId:units[2].id,start:audioEnd/48000,end:(audioEnd+48000)/48000}];
  const plan=planNarratedCuts({units,clips,timing,expectedFrames:frameCounts(clips)});
  expect(plan[1].issue).toBeUndefined();
  expect(plan[1].timeline.source.end).toBeCloseTo(end,6);
 }
});
