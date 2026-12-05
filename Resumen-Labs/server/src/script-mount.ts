import type {RequiredMoment} from '../../shared/src/script-editing';
import {mkdir,readFile,rm,stat,statfs,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {replaceFile} from './atomic-files';
import {hashRenderFile} from './render-cache';
import {command} from './voices';
import {protectedEndFrames} from './cut-selection';

const fps = 30;
export type BlockTiming = {unitId:string;start:number;end:number};
export type MountedBlock = {
 unitId:string;
 text:string;
 source:{start:number;end:number};
 narration:{start:number;end:number};
 output:{start:number;end:number};
 speed:number;
 holdSeconds:number;
 transition:'cut'|'fade'|null;
 audio?:'original';
};

export function pcmSamples(wave: Buffer) {
 const invalid = () => Error('El archivo de voz del bloque no contiene PCM mono de 48 kHz válido.');
 if (wave.length < 44 || wave.toString('ascii',0,4) !== 'RIFF' || wave.toString('ascii',8,12) !== 'WAVE') throw invalid();
 let pcm = false;
 for (let offset=12; offset+8<=wave.length;) {
  const id=wave.toString('ascii',offset,offset+4);
  const size=wave.readUInt32LE(offset+4), start=offset+8;
  if (start+size>wave.length) throw invalid();
  if (id==='fmt ' && size>=16) {
   pcm=wave.readUInt16LE(start)===1 && wave.readUInt16LE(start+2)===1 &&
       wave.readUInt32LE(start+4)===48000 && wave.readUInt16LE(start+14)===16;
  }
  if (id==='data' && pcm && size>0 && size%2===0) return size/2;
  offset=start+size+(size%2);
 }
 throw invalid();
}

type MountClip={start:number;end:number;transition?:'cut'|'fade';sourceAudio?:number;required?:RequiredMoment};
type MountInputs={units:{id:string;text:string}[];clips:MountClip[];timing:BlockTiming[];expectedFrames:number[];keepFullCuts?:boolean};
type FramePlan={
 sourceFrame:number;usedFrames:number;frames:number;stretch:number;fades:string[];
 affected:{boundary:number;moving:number;held:number}[];issue?:string;timeline:MountedBlock;
};
export function planNarratedCuts({units,clips,timing,expectedFrames,keepFullCuts=false}:MountInputs){
 if(!units.length||units.length!==timing.length||clips.length!==units.length||expectedFrames.length!==units.length){
  throw Error('Los cortes y la narración no contienen los mismos bloques del guion.');
 }
 const plan:FramePlan[]=[];
 let sourceFrame=0,outputFrame=0,lastVoiceEnd=0;
 for(const [index,unit] of units.entries()){
  const voice=timing[index],clip=clips[index],decodedFrames=expectedFrames[index];
  if (voice.unitId!==unit.id || !Number.isFinite(voice.end) || voice.start!==lastVoiceEnd || voice.end<=voice.start ||
      !Number.isInteger(decodedFrames) || decodedFrames<=0) throw Error('La posición de un bloque de voz no coincide con el guion revisado.');
  lastVoiceEnd=voice.end;
  // Round absolute endpoints. Rounding every duration would accumulate drift.
  const final=index===units.length-1;
  const startSample=Math.round(voice.start*48000),endSample=Math.round(voice.end*48000);
  const targetEnd=keepFullCuts
   ?outputFrame+Math.max(decodedFrames,Math.ceil((endSample-startSample)/1600))
   :Math.max(outputFrame+1,final?Math.ceil(endSample/1600):Math.round(endSample/1600));
  if (!keepFullCuts&&Math.abs(targetEnd/fps-voice.end)>=1/fps+1e-6) throw Error('Hay bloques de voz demasiado breves para mantener la sincronización.');
  const frames=targetEnd-outputFrame;
  // Keep the center of verified footage when shortening it. Slow a short
  // shot by at most 20%, then hold its last verified frame for any remainder.
  const usedFrames=Math.min(decodedFrames,frames);
  const original=clip.sourceAudio!==undefined;
  let inset=original?0:Math.floor((decodedFrames-usedFrames)/2);
  let issue:string|undefined;
  if(clip.required&&original&&Math.min(clip.end,clip.start+usedFrames/fps)+1e-7<clip.required.end){
   issue='El último fotograma del momento imprescindible no cabe en el corte con audio original. Ajusta sus límites.';
  }
  if(clip.required&&!original){
   const first=Math.floor((clip.required.start-clip.start)*fps+1e-7);
   const end=protectedEndFrames(clip);
   const min=Math.max(0,end-usedFrames),max=Math.min(first,decodedFrames-usedFrames);
   if(min>max){
    const requiredSeconds=(end-first)/fps;
    const missing=Math.max(0,(end-first-frames)/fps);
    issue=`El momento imprescindible no cabe. La voz dura ${(voice.end-voice.start).toFixed(2)} s y la marca necesita ${requiredSeconds.toFixed(2)} s. Faltan ${missing.toFixed(2)} s.`;
   }
   else {
    const anchor=clip.required.anchor;
    const preferred=anchor==='start'?first:anchor==='end'?end-usedFrames:anchor==='middle'?Math.round((first+end-usedFrames)/2):inset;
    inset=Math.max(min,Math.min(max,preferred));
   }
  }
  const stretch=original||keepFullCuts?1:Math.min(1.25,frames/usedFrames);
  const holdSeconds=Math.max(0,(frames-usedFrames*stretch)/fps);
  const fades:string[]=[];
  const affected:{boundary:number;moving:number;held:number}[]=[];
  const fadeFrames=Math.min(6,Math.floor(frames/4));
  if(fadeFrames>=2){
   const addFade=(boundary:number,direction:'in'|'out',firstFrame:number)=>{
    fades.push(`fade=${direction}:s=${firstFrame}:n=${fadeFrames}`);
    if(!clip.required)return;
    let moving=0,held=0;
    const first=direction==='in'?firstFrame:firstFrame+1;
    for(let frame=first;frame<first+fadeFrames;frame++){
     const from=Math.min(usedFrames-1,Math.floor(frame/stretch)),to=Math.min(usedFrames-1,Math.ceil(frame/stretch));
     if(clip.start+(inset+to+1)/fps<=clip.required.start+1e-7||
        clip.start+(inset+from)/fps>=clip.required.end-1e-7)continue;
     if(frame>=Math.ceil(usedFrames*stretch))held++;
     else moving++;
    }
    if(moving||held)affected.push({boundary,moving,held});
   };
   if(index>0&&clip.transition==='fade')addFade(index,'in',0);
   if(clips[index+1]?.transition==='fade')addFade(index+1,'out',frames-fadeFrames-1);
  }
  plan.push({sourceFrame:sourceFrame+inset,usedFrames,frames,stretch,fades,affected,issue,
   timeline:{
   unitId:unit.id,text:unit.text,
   source:{start:Math.min(clip.end,clip.start+inset/fps),end:Math.min(clip.end,clip.start+(inset+usedFrames)/fps)},
   narration:{start:voice.start,end:voice.end},output:{start:outputFrame/fps,end:targetEnd/fps},
   speed:1/stretch,holdSeconds,transition:index?clip.transition??'cut':null,...(original?{audio:'original' as const}:{})
  }});
  sourceFrame+=decodedFrames;
  outputFrame=targetEnd;
 }
 return plan;
}

function blockFilter(block:FramePlan){
 const {usedFrames,stretch,timeline,fades}=block;
 return `trim=end_frame=${usedFrames},setpts=${stretch}*(PTS-STARTPTS),fps=${fps}:eof_action=pass,tpad=stop_mode=clone:stop_duration=${timeline.holdSeconds+0.1}${fades.length?','+fades.join(','):''}`;
}

export async function renderTransitionSample(ffmpeg:string,video:string,out:string,previous:FramePlan,next:FramePlan,signal:AbortSignal){
 const inputs=[previous,next].flatMap(block=>['-ss',String(block.sourceFrame/fps),'-t',String(block.usedFrames/fps),'-i',video]);
 const before=Math.max(0,previous.frames-fps),after=Math.min(next.frames,fps);
 const filters=`[0:v]${blockFilter(previous)},trim=start_frame=${before}:end_frame=${previous.frames},setpts=PTS-STARTPTS[a];`+
  `[1:v]${blockFilter(next)},trim=end_frame=${after},setpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=1:a=0[v]`;
 await command(ffmpeg,['-v','error','-nostdin','-y',...inputs,'-filter_complex',filters,'-map','[v]','-an',
  '-c:v','libx264','-preset','veryfast','-threads','2','-movflags','+faststart',out],signal);
}

export async function assembleNarratedCuts(input: MountInputs & {
 settings:{ffmpegPath:string;ffprobePath:string};video:string;audio:string;movie:string;out:string;folder:string;signal:AbortSignal;
 onProgress:(index:number,total:number)=>Promise<void>;
}):Promise<MountedBlock[]> {
 const {settings,video,audio,out,folder,signal,expectedFrames,onProgress}=input;
 const plan=planNarratedCuts(input);
 const failed=plan.findIndex(block=>block.issue);
 if(failed>=0)throw Error(`Bloque ${failed+1}: ${plan[failed].issue}`);
 const silent=JSON.parse(await command(settings.ffprobePath,[
  '-v','error','-show_entries','stream=codec_type,nb_frames','-of','json',video
 ],signal));
 if(silent.streams?.length!==1||silent.streams[0].codec_type!=='video'||
    Number(silent.streams[0].nb_frames)!==expectedFrames.reduce((sum,frames)=>sum+frames,0)) {
  throw Error('La exportación de cortes cambió. Vuelve a exportar los cortes sin audio antes de montar.');
 }
 const files:string[]=[];
 const outputFrame=plan.reduce((sum,block)=>sum+block.frames,0);
 const lastVoiceEnd=plan.at(-1)!.timeline.narration.end;
 const expectedAudioEnd=input.keepFullCuts?outputFrame/fps:lastVoiceEnd;
 let outputBytes=0;
 await mkdir(folder,{recursive:true});
 const disk=await statfs(folder);
 const audioScratch=input.keepFullCuts?Math.ceil(expectedAudioEnd*48000*2*2):0;
 const estimate=(await stat(video)).size + (await stat(audio)).size + audioScratch + 64*1024**2;
 if (disk.bavail*disk.bsize<estimate) throw Error('Libera espacio para montar el video. Se conservan los cortes y la narración.');

 for (const [index,block] of plan.entries()) {
  signal.throwIfAborted();
  const {sourceFrame,usedFrames,frames}=block;
  const name=`block-${index+1}.mp4`,part=path.join(folder,name),temporary=part+'.tmp.mp4';
  await onProgress(index,plan.length);
  let reusable=false;
  try{reusable=(await readFile(part+'.sha256','utf8'))===await hashRenderFile(part);}
  catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
  if (!reusable) {
   try {
    await command(settings.ffmpegPath,[
     '-v','error','-nostdin','-y','-ss',String(sourceFrame/fps),'-t',String(usedFrames/fps),'-i',video,
     '-map','0:v:0','-an','-vf',blockFilter(block),
     '-frames:v',String(frames),'-c:v','libx264','-preset','veryfast','-crf','21','-pix_fmt','yuv420p',
     '-threads','2','-video_track_timescale','90000',temporary
    ],signal);
    const probe=JSON.parse(await command(settings.ffprobePath,['-v','error','-select_streams','v:0','-show_entries','stream=nb_frames','-of','json',temporary],signal));
    if(Number(probe.streams?.[0]?.nb_frames)!==frames)throw Error(`El montaje perdió fotogramas en el bloque ${index+1}.`);
    signal.throwIfAborted();
    await replaceFile(temporary,part);
    await writeFile(part+'.sha256',await hashRenderFile(part));
   } finally {await rm(temporary,{force:true});}
  }
  files.push(name);
  outputBytes+=(await stat(part)).size;

 }

 const free=await statfs(folder);
 if(free.bavail*free.bsize<outputBytes+(await stat(audio)).size+audioScratch+64*1024**2)throw Error('Libera espacio para unir el montaje. Los bloques ya terminados se conservan.');
 await writeFile(path.join(folder,'join.txt'),files.map(name=>`file '${name}'`).join('\n'));
 const timeout=Math.min(6*60*60*1000,Math.max(30*60*1000,expectedAudioEnd*4000));
 const programAudio=await mixMontageAudio(input,plan,timeout);
 await command(settings.ffmpegPath,[
  '-v','error','-nostdin','-y','-f','concat','-safe','1','-i','join.txt','-i',programAudio,
  '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-movflags','+faststart',out
 ],signal,'',folder,timeout);
 const result=JSON.parse(await command(settings.ffprobePath,[
  '-v','error','-show_entries','stream=codec_type,duration,nb_frames','-of','json',out
 ],signal));
 const streams=result.streams??[];
 if(streams.length!==2 || streams[0].codec_type!=='video' || Number(streams[0].nb_frames)!==outputFrame ||
    streams[1].codec_type!=='audio' || !(Math.abs(Number(streams[1].duration)-expectedAudioEnd)<.05)) {
  throw Error('El montaje final no conserva todas las imágenes y la narración.');
 }
 return plan.map(block=>block.timeline);
}

/** The saved narration WAV is immutable. For full cuts each audio span is
 * padded to its video frames. In the compact mode, adjacent narrated blocks
 * share a span to keep the existing fast path. */
async function mixMontageAudio(input:Parameters<typeof assembleNarratedCuts>[0],plan:FramePlan[],timeout:number){
 const {audio,movie,settings,clips,timing,signal,folder}=input;
 if(!input.keepFullCuts&&clips.every(clip=>clip.sourceAudio===undefined))return audio;
 const spans:{file:string;start:number;samples:number;track:number;sourceSamples?:number}[]=[];
 let narrativeStart=0;
 const samples=(seconds:number)=>Math.round(seconds*48000);
 const narrativeSpan=(end:number)=>{
  if(end>narrativeStart)spans.push({file:audio,start:narrativeStart,samples:samples(end)-samples(narrativeStart),track:0});
 };
 for(const [index,clip] of clips.entries()){
  const interval=timing[index];
  if(input.keepFullCuts){
   const movieTrack=clip.sourceAudio;
   spans.push({file:movieTrack===undefined?audio:movie,start:movieTrack===undefined?interval.start:clip.start,
    samples:plan[index].frames*1600,track:movieTrack??0,
    sourceSamples:movieTrack===undefined?samples(interval.end)-samples(interval.start):samples(clip.end-clip.start)});
   continue;
  }
  if(clip.sourceAudio===undefined)continue;
  narrativeSpan(interval.start);
  spans.push({file:movie,start:clip.start,samples:samples(interval.end)-samples(interval.start),track:clip.sourceAudio,sourceSamples:samples(clip.end-clip.start)});
  narrativeStart=interval.end;
 }
 if(!input.keepFullCuts)narrativeSpan(timing[timing.length-1].end);
 const names:string[]=[];
 for(const [index,span] of spans.entries()){
  signal.throwIfAborted();
  const name=`audio-${index+1}.wav`;
  const trimSource=span.sourceSamples===undefined?'':`atrim=end_sample=${span.sourceSamples},`;
  await command(settings.ffmpegPath,[
   '-v','error','-nostdin','-y','-ss',String(span.start),'-i',span.file,'-map',`0:${span.track}`,'-vn',
   '-af',`aresample=48000:async=1:first_pts=0,${trimSource}apad,atrim=end_sample=${span.samples}`,'-ac','1','-c:a','pcm_s16le',path.join(folder,name)
  ],signal,'',undefined,timeout);
  names.push(name);
 }
 await writeFile(path.join(folder,'audio-join.txt'),names.map(name=>`file '${name}'`).join('\n'));
 const output=path.join(folder,'program-audio.wav');
 await command(settings.ffmpegPath,[
  '-v','error','-nostdin','-y','-f','concat','-safe','1','-i','audio-join.txt','-c:a','pcm_s16le',output
 ],signal,'',folder,timeout);
 await Promise.all(names.map(name=>rm(path.join(folder,name),{force:true})));
 return output;
}
