/** Real installed script → SigLIP shortlist → independent Qwen/NLI → silent cuts → Piper → preliminary mux. Synthetic licensed stills, not a full-film quality certificate. */
import {execFile} from 'node:child_process';import {promisify,parseArgs} from 'node:util';import {mkdtemp,readFile,writeFile,rm,rename} from 'node:fs/promises';import {fileURLToPath} from 'node:url';import path from 'node:path';import os from 'node:os';import {createHash} from 'node:crypto';import {command} from '../server/src/voices';import {installedJson} from './installed-app-http';
const {values}=parseArgs({options:{report:{type:'string'},base:{type:'string'},ffmpeg:{type:'string'},ffprobe:{type:'string'},data:{type:'string'}},strict:true});for(const key of ['report','base','ffmpeg','ffprobe','data'] as const)if(!values[key])throw Error('Missing --'+key);
const base=values.base!,ffmpeg=values.ffmpeg!,ffprobe=values.ffprobe!,signal=AbortSignal.timeout(70*60*1000),root=fileURLToPath(new URL('..',import.meta.url)),folder=await mkdtemp(path.join(os.tmpdir(),'script-native-')),run=promisify(execFile);const started=Date.now();const report:any={success:false,kind:'installed-script-driven-flow',syntheticInput:true,scope:'Actual installed local API, real SigLIP INT8 retrieval, independent Qwen/NLI verification on licensed stills, silent movie cuts, real Piper speech, dialogue-timed montage and selective use of original audio. Not whole-film comprehension, narrative importance, natural voice acting or fine synchronization.'};
const save=async()=>{report.elapsedMs=Date.now()-started;await writeFile(values.report!,JSON.stringify(report,null,2));};const assert=(condition:unknown,message:string)=>{if(!condition)throw Error(message);};
async function api(route:string,body?:unknown){report.lastRequest={route,method:body===undefined?'GET':'POST'};return installedJson<any>(base,route,body,signal);}
async function poll(route:string,seconds:number){const until=Date.now()+seconds*1000;let last='';while(Date.now()<until){const s=await api(route);report.lastState=s;if(s.job.message!==last){last=s.job.message;await save();}if(s.job.status!=='running'){assert(s.job.status==='completed',s.job.message);return s;}await new Promise(r=>setTimeout(r,1500));}throw Error('The current installed job exceeded its validation deadline.');}
async function probe(file:string){return JSON.parse(await command(ffprobe,['-v','error','-show_streams','-show_format','-of','json',file],signal));}
async function pixels(file:string,time:number){const r=await run(ffmpeg,['-v','error','-ss',String(time),'-i',file,'-frames:v','1','-vf','scale=64:36,format=rgb24','-threads:v','1','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:1024*1024,timeout:30000,windowsHide:true});return r.stdout;}
async function audioSamples(file:string,time:number){
 const result=await run(ffmpeg,[
  '-v','error','-ss',String(time),'-i',file,'-t','0.25','-vn','-ac','1','-ar','8000','-f','s16le','pipe:1'
 ],{encoding:'buffer',maxBuffer:1024*1024,timeout:30000,windowsHide:true});
 return result.stdout;
}
async function verifyDialogueMontage(project:string,editing:string,voice:string){
 report.phase='mount-dialogue-times-with-optional-original-audio';
 await save();
 const analysis=await api(project+'/analysis');
 const subtitles=await fetch(base+project+'/analysis/subtitles/import',{method:'POST',headers:{
  'Content-Type':'text/plain','X-File-Name':'timed-native.srt','X-Analysis-Revision':analysis.revision
 },body:'1\n00:00:04,100 --> 00:00:07,800\nHablan varias personas.\n\n2\n00:00:08,100 --> 00:00:10,500\nEste tramo conserva el audio de referencia.\n',signal});
 assert(subtitles.ok,'The timed montage could not import the original dialogue times.');
 const labels=await api(editing+'/dialogues');
 assert(labels.dialogues.length===2,'The dialogue exchange did not preserve both lines.');
 labels.dialogues[0].speaker='Narrador de referencia';
 const annotated=await api(editing+'/dialogues',labels);
 const sourceResponse=await fetch(base+editing+'/dialogues?includeEmpty=1',{signal});
 assert(sourceResponse.ok,'The installed application did not return the source reference.');
 const source=await sourceResponse.json() as {movieFingerprint:string};
 assert(/^[a-f0-9]{64}$/.test(source.movieFingerprint),'The source content fingerprint was missing.');
 const blocks=[
  {first:labels.dialogues[0].id,last:labels.dialogues[0].id,text:'En el primer plano se ve a varias personas.'},
  {audio:'original',timeBasis:'confirmed',sourceStart:8.5,sourceEnd:9.51,required:{start:9,end:9.51}}
 ];
 const otherCopy=await fetch(base+editing+'/timed-montage',{method:'POST',headers:{'Content-Type':'application/json'},
  body:JSON.stringify({dialogueRevision:annotated.dialogueRevision,movieFingerprint:'0'.repeat(64),blocks}),signal});
 assert(otherCopy.status===409,'Confirmed times from another source were accepted.');
 const timed=await api(editing+'/timed-montage',{dialogueRevision:annotated.dialogueRevision,movieFingerprint:source.movieFingerprint,blocks});
 assert(timed.result.matches.map((match:any)=>match.verification).join(',')==='dialogue,time','The expected dialogue and time references were not preserved.');
 const original=timed.result.matches[1];
 assert(original.start===8.5&&original.end===9.51&&Number.isInteger(original.sourceAudio),'The requested original source range was not preserved.');
 await api(editing+'/review',{revision:timed.result.revision});
 const cuts=await api(project+'/cuts');
 await api(project+'/cuts/render',{revision:cuts.plan.revision});
 await poll(project+'/cuts',180);
 await api(editing+'/voice',{revision:timed.script.revision,voice,speed:1});
 const narration=await poll(editing,180);
 const pause=narration.narration.timing[1];
 assert(Math.abs(pause.end-pause.start-31/30)<.001,'The narration does not leave room for the original clip.');
 const preview=await api(editing+'/preview',{revision:timed.script.revision});
 assert(!preview.blocks[1].issue&&preview.blocks[1].source.end===9.51,'The protected fractional end did not fit in the preview.');
 await api(editing+'/combine',{revision:timed.script.revision,planToken:preview.token});
 const mounted=await poll(editing,180);
 assert(mounted.combined.timeline[1].audio==='original','The timeline did not preserve the original audio flag.');
 const [mixed,voiceOnly]=await Promise.all(['combined','voice'].map(kind=>fetch(base+editing+'/media/'+kind,{signal})));
 assert(mixed.ok&&voiceOnly.ok,'The timed montage or separate WAV is missing.');
 const mp4=path.join(folder,'timed.mp4'),wav=path.join(folder,'timed-voice.wav');
 await Promise.all([writeFile(mp4,Buffer.from(await mixed.arrayBuffer())),writeFile(wav,Buffer.from(await voiceOnly.arrayBuffer()))]);
 const [pcm,quiet]=await Promise.all([audioSamples(mp4,pause.start+.2),audioSamples(wav,pause.start+.2)]);
 assert(quiet.length>0&&quiet.every(value=>value===0),'The original sound leaked into the separate narration WAV.');
 let crossings=0,previous=0;
 for(let offset=0;offset+1<pcm.length;offset+=2){
  const value=pcm.readInt16LE(offset);
  if(previous<0&&value>=0)crossings++;
  previous=value;
 }
 assert(pcm.length>0&&Math.abs(crossings/(pcm.length/16000)-900)<12,'The intended audio did not survive in the final montage.');
 report.protectedTimedMontageVerified=mounted.combined.timeline[1].source.end===9.51;
 assert(report.protectedTimedMontageVerified,'The exported montage differs from the preview.');
 report.wrongMovieFingerprintRejected=true;
 report.timedDialogueMontageVerified=true;
 report.selectiveOriginalAudioVerified=true;
 report.timedTimeline=mounted.combined.timeline;
 report.phase='mount-preserving-requested-cuts';
 const full=await api(editing+'/preview',{revision:timed.script.revision,keepFullCuts:true});
 assert(full.keepFullCuts&&full.blocks.every((block:any)=>!block.issue&&block.source.start===block.requested.start&&
  block.requested.end-block.source.end<=1/30+1e-7),'The full-cuts option omitted a requested source interval.');
 await api(editing+'/combine',{revision:timed.script.revision,planToken:full.token,keepFullCuts:true});
 const fullMount=await poll(editing,180);
 assert(fullMount.combined.timeline.length===2&&fullMount.combined.timeline.every((block:any,i:number)=>
  JSON.stringify(block.source)===JSON.stringify(full.blocks[i].source)&&JSON.stringify(block.output)===JSON.stringify(full.blocks[i].output)),
  'The full montage did not match the displayed preview.');
 const saved=await fetch(base+editing+'/media/voice',{signal});
 assert(saved.ok&&Buffer.from(await saved.arrayBuffer()).equals(await readFile(wav)),'The full montage changed the saved narration.');
 report.fullCutsMontageVerified=true;

}
try{
 report.phase='create-reference';
 const names=['authors','indoor-room','street-machine'];
 const directory=path.join(root,'validation','semantic-scenes');
 const manifest=JSON.parse(await readFile(path.join(directory,'source.json'),'utf8')) as {
  scenes:{id:string;frames:{path:string;sourceTime:number;sha256:string}[]}[];
 };
 // Provenance-checked center frames of two visually distinct scenes and the opening credits.
 const frames=await Promise.all(names.map(async name=>{
  const filename=name+'-1.jpg';
  const file=path.join(directory,filename);
  const record=manifest.scenes.find(scene=>scene.id===name)?.frames.find(frame=>path.basename(frame.path)===filename);
  const sha256=createHash('sha256').update(await readFile(file)).digest('hex');
  if(!record||record.sha256!==sha256)throw Error('Reference frame provenance mismatch: '+filename);
  return {file,filename,sourceTime:record.sourceTime,sha256};
 }));
 report.referenceFrames=frames.map(({filename,sourceTime,sha256})=>({filename,sourceTime,sha256}));
 await save();
 const movie=path.join(folder,'source.mp4');
 const filters=frames.map((_frame,i)=>`[${i}:v]scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,trim=duration=4,setpts=PTS-STARTPTS[v${i}]`).join(';')+';[v0][v1][v2]concat=n=3:v=1:a=0[v]';
 await command(ffmpeg,['-v','error','-y',...frames.flatMap(({file})=>['-loop','1','-t','4','-i',file]),'-f','lavfi','-i','sine=frequency=900:duration=12','-filter_complex',filters,'-map','[v]','-map','3:a','-c:v','libx264','-preset','ultrafast','-threads','2','-c:a','aac','-shortest',movie],signal);
 const bytes=await readFile(movie),uploaded=await fetch(base+'/api/projects/import',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-File-Name':'script-reference.mp4','X-File-Size':String(bytes.length)},body:bytes,signal});const p=await uploaded.json() as any;assert(uploaded.ok&&p.id,'The installed application did not import the reference.');const project='/api/projects/'+p.id,editing=project+'/script-editing';report.projectId=p.id;
 // Test visible subjects without relying on identity, exact counts, inferred actions, or the room's location.
 const units=[{id:'unit-1',text:'Se ve a varias personas.',visualQuery:'varias personas'},{id:'unit-2',text:'Se ve una máquina robótica de gran tamaño.',visualQuery:'una máquina robótica de gran tamaño'}];const script=(await api(editing+'/script',{text:units.map(u=>u.text).join('\n\n'),units})).script;assert(script?.units.length===2,'The script was not saved before selecting images.');report.scriptFirstVerified=true;
 report.phase='prepare-source-shots';await api(project+'/analysis',{dialogue:false,audioIndex:null,language:'es',threshold:.1});const a=await poll(project+'/analysis',120);report.analysis={shots:a.result?.shots,signals:a.result?.editingSignals};assert(a.result?.shots.length>=3,'The actual detector did not separate the reference images.');
 report.phase='search-script-images';await save();const cap=await api('/api/script-editing/capabilities');const model=cap.models.find((m:string)=>m==='qwen2.5vl:3b')??cap.models[0];assert(model,'Local vision is not ready');await api(editing+'/search',{revision:script.revision,model,start:4,end:Math.min(12,p.duration)});const matched=await poll(editing,55*60);report.matchDiagnostics=matched;const result=matched.result;assert(!matched.stale&&result?.matches.length===2&&result.pending.length===0,'The script has pending or missing visual matches.');for(const [i,m] of result.matches.entries()){assert(m.verification==='model'&&m.start>=4+i*4&&m.end<=8+i*4,'A phrase was bound to the wrong original image.');}report.realRetrievalVerified=true;report.realVisualVerificationVerified=true;await api(editing+'/review',{revision:result.revision});const cuts=await api(project+'/cuts');assert(cuts.plan.mode==='script'&&cuts.plan.scriptRevision===script.revision,'The cut plan does not belong to this script.');await api(project+'/cuts/render',{revision:cuts.plan.revision});const rendered=await poll(project+'/cuts',180);assert(!rendered.resultStale,'The silent result is stale.');
 const response=await fetch(base+project+'/cuts/video/'+rendered.result.runId,{signal});assert(response.ok,'The silent video is missing');const silent=path.join(folder,'silent.mp4');await writeFile(silent,Buffer.from(await response.arrayBuffer()));const video=await probe(silent);assert(video.streams.some((s:any)=>s.codec_type==='video')&&!video.streams.some((s:any)=>s.codec_type==='audio'),'The movie audio leaked into the cuts.');const compare=async(outputTime:number,sourceTime:number)=>{const [actual,expected]=await Promise.all([pixels(silent,outputTime),pixels(movie,sourceTime)]);assert(actual.length===expected.length&&actual.length===64*36*3,'Unexpected frame shape');const mse=actual.reduce((sum,n,i)=>sum+(n-expected[i])**2,0)/actual.length;assert(mse<100,'An exported cut shows a different source image.');return mse;};report.pixelMse=[await compare(2,6),await compare(6,10)];report.silentCutsVerified=true;report.scriptOrderVerified=true;
 report.phase='generate-actual-piper-voice';const voice=cap.voices.find((v:any)=>v.id==='es_ES-davefx-medium~0')?.id??cap.voices[0]?.id;assert(voice,'No prepared Piper voice');await api(editing+'/voice',{revision:script.revision,voice,speed:1});const narrated=await poll(editing,180);assert(narrated.narration?.seconds>1&&narrated.narration.scriptRevision===script.revision,'The narration is missing or belongs to another script.');assert(narrated.narration.options?.voice===voice,'The narration did not save the selected character voice.');report.narration=narrated.narration;report.narrationVerified=true;
 report.phase='combine-without-original-audio';await api(editing+'/combine',{revision:script.revision});const joined=await poll(editing,180);assert(joined.combined,'The aligned montage is missing');const combinedResponse=await fetch(base+editing+'/media/combined',{signal});assert(combinedResponse.ok,'Combined media unavailable');const final=path.join(folder,'combined.mp4');const finalBytes=Buffer.from(await combinedResponse.arrayBuffer());await writeFile(final,finalBytes);const combined=await probe(final);assert(combined.streams.filter((s:any)=>s.codec_type==='audio').length===1&&combined.streams.some((s:any)=>s.codec_type==='video'),'The union must have one narration track and video.');assert(Math.abs(Number(combined.format.duration)-narrated.narration.seconds)<.05,'The montage does not preserve all narration.');const timeline=joined.combined.timeline;assert(Array.isArray(timeline)&&timeline.length===result.matches.length,'The handoff does not contain each verified block.');for(const [i,block] of timeline.entries()){const match=result.matches[i];assert(block.unitId===match.unitId&&block.source.start>=match.start&&block.source.end<=match.end&&block.source.start<block.source.end,'The timeline leaves the verified source range.');assert(Math.abs(block.output.start-block.narration.start)<=1/30&&Math.abs(block.output.end-block.narration.end)<=1/30,'A cut does not follow its own narration block.');const [actual,expected]=await Promise.all([pixels(final,(block.output.start+block.output.end)/2),pixels(movie,(block.source.start+block.source.end)/2)]);assert(actual.length===expected.length&&actual.length===64*36*3,'Unexpected aligned frame shape');assert(actual.reduce((sum,n,index)=>sum+(n-expected[index])**2,0)/actual.length<100,'A narrated block shows the wrong scene.');}report.timeline=timeline;report.combinedVerified=true;report.combinedSha256=createHash('sha256').update(finalBytes).digest('hex');
 await api(editing+'/script',{text:units.map(u=>u.text).join('\n\n'),units});const changed=await api(editing);assert(changed.stale&&!changed.combined&&!changed.narration,'The old output remained current after changing the script revision.');report.staleScriptRejected=true;
 report.phase='missing-retrieval-model';
 const textModel=path.join(values.data!,'models','script-retrieval','text_model_quantized.onnx'),held=textModel+'.preflight-test';
 await rename(textModel,held);
 try{
  const search=await fetch(base+editing+'/search',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision:changed.script.revision,model,start:4,end:Math.min(12,p.duration)}),signal});
  const rejection=await search.json() as {error?:string};
  assert(search.status===409&&rejection.error?.includes('Preparar búsqueda inteligente local'),'The missing retrieval file must direct the user to repair before search starts.');
  const preserved=await api(editing);
  assert(preserved.script.revision===changed.script.revision&&preserved.job.status!=='running','A missing model must preserve the script and leave no orphaned search.');
  report.missingRetrievalModelRejected=true;
  await verifyDialogueMontage(project,editing,voice);
 }finally{await rename(held,textModel);}
 report.success=true;report.phase='completed';
}catch(e){report.error=(e as Error).message;process.exitCode=1;}finally{await save();await rm(folder,{recursive:true,force:true});}console.log(JSON.stringify({success:report.success,phase:report.phase,error:report.error}));
