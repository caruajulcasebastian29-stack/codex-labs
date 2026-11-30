import {useEffect,useId,useRef,useState} from 'react';
import type {MontageClip} from '../../server/src/montage';

function seek(media:HTMLMediaElement,seconds:number){
 return new Promise<void>((resolve,reject)=>{
  const done=(error?:Error)=>{clearTimeout(timer);media.removeEventListener('loadedmetadata',ready);media.removeEventListener('seeked',finish);media.removeEventListener('error',failed);error?reject(error):resolve();};
  const finish=()=>done(),failed=()=>done(Error('No se pudo cargar la vista previa.'));
  const ready=()=>{if(Math.abs(media.currentTime-seconds)<.01&&!media.seeking){done();return;}media.currentTime=seconds;};
  const timer=setTimeout(()=>done(Error('El original tardó demasiado en cargar. Prueba con un archivo compatible con tu navegador.')),15000);
  media.addEventListener('loadedmetadata',ready,{once:true});media.addEventListener('seeked',finish,{once:true});media.addEventListener('error',failed,{once:true});
  if(media.readyState>=1)ready();
 });
}

/** Narration is the clock. Never start both players before their seeks finish. */
export function SynchronizedClipPreview({projectId,runId,clip,active=true}:{projectId:string;runId:string;clip?:MontageClip;active?:boolean}){
 const owner=useId();
 const video=useRef<HTMLVideoElement>(null),audio=useRef<HTMLAudioElement>(null),generation=useRef(0),frame=useRef(0);
 const [playing,setPlaying]=useState(false),[loading,setLoading]=useState(false),[error,setError]=useState('');
 function stop(){cancelAnimationFrame(frame.current);video.current?.pause();audio.current?.pause();setPlaying(false);}
 useEffect(()=>{const pauseOther=(event:Event)=>{if((event as CustomEvent<string>).detail!==owner){generation.current++;stop();setLoading(false);}};document.addEventListener('resumen:preview-play',pauseOther);return()=>document.removeEventListener('resumen:preview-play',pauseOther);},[owner]);
 useEffect(()=>{generation.current++;stop();setLoading(false);setError('');if(active&&clip&&video.current&&audio.current){video.current.currentTime=clip.sourceStart;audio.current.currentTime=clip.frameStart/30;}return()=>{generation.current++;cancelAnimationFrame(frame.current);video.current?.pause();audio.current?.pause();};},[clip?.id,clip?.sourceStart,clip?.frameStart,clip?.frames,runId,active]);
 function unavailable(message:string){generation.current++;stop();setLoading(false);setError(message);}
 async function play(){
  if(!active||!clip||!video.current||!audio.current)return;
  if(playing){generation.current++;stop();return;}
  const version=++generation.current,v=video.current,a=audio.current,start=clip.frameStart/30,end=(clip.frameStart+clip.frames)/30;
  document.dispatchEvent(new CustomEvent('resumen:preview-play',{detail:owner}));
  stop();setLoading(true);setError('');
  try{
   await Promise.all([seek(v,clip.sourceStart),seek(a,start)]);if(version!==generation.current)return;
   await Promise.all(clip.freeze?[a.play()]:[v.play(),a.play()]);if(version!==generation.current){v.pause();a.pause();return;}
   setPlaying(true);
   const tick=()=>{if(version!==generation.current)return;if(a.currentTime>=end||a.ended){stop();return;}if(!clip.freeze&&!v.seeking){const expected=clip.sourceStart+Math.max(0,a.currentTime-start);if(Math.abs(v.currentTime-expected)>.10)v.currentTime=expected;}frame.current=requestAnimationFrame(tick);};
   frame.current=requestAnimationFrame(tick);
  }catch(e){if(version===generation.current){stop();setError((e as Error).message);}}finally{if(version===generation.current)setLoading(false);}
 }
 return <div className="montage-preview" data-preview-group={owner}>
  <video ref={video} muted playsInline preload="metadata" src={`/api/projects/${projectId}/media`} onWaiting={()=>{if(playing)unavailable('La imagen está cargando. Vuelve a reproducir el corte cuando esté disponible.');}} onError={()=>unavailable('El navegador no puede cargar este original. Prueba con un formato compatible para revisar imagen y voz.')}/>
  <audio ref={audio} onPause={()=>{if(playing){generation.current++;stop();setLoading(false);}}} preload="metadata" src={`/api/projects/${projectId}/voice/audio/${runId}`} onWaiting={()=>{if(playing)unavailable('La narración está cargando. Vuelve a reproducir el corte cuando esté disponible.');}} onError={()=>unavailable('No se pudo cargar la narración de esta propuesta. Actualiza el montaje.')}/>
  {clip?<><p><strong>Lo que se escucha:</strong> {clip.text}</p><p>{clip.freeze?'La imagen se mantiene en pausa durante esta intervención.':'La vista previa reproduce este corte con la narración correspondiente.'} El encuadre final se verá en el MP4.</p></>:<p>Selecciona «Ver y escuchar corte» para revisar una frase con sus imágenes.</p>}
  <button className="secondary" disabled={!active||!clip||loading} onClick={()=>void play()}>{loading?'Cargando imagen y voz…':playing?'Detener prueba':'Escuchar narración con este corte'}</button>
  {error&&<p className="error" role="alert">{error}</p>}
 </div>;
}
