import {useEffect,useRef,useState} from 'react';
import type {DuoStageState} from '../../server/src/duo-stage';
import {NARRATOR_NAMES,type NarratorSpeaker} from '../../shared/src/duo';

async function api(url:string,body?:unknown){
 const response=await fetch(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('No se pudo conectar con el motor de presentadores.');
 const data=await response.json();if(!response.ok)throw Error(data.error||'No se pudo completar la operación.');return data;
}
const time=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
export function DuoStagePanel({projectId,active=true}:{projectId:string;active?:boolean}){
 const activeRef=useRef(active);activeRef.current=active;
 const base=`/api/projects/${projectId}/duo-stage`;
 const [state,setState]=useState<(DuoStageState&{assetAvailability?:{gato:boolean;burro:boolean}})|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[connection,setConnection]=useState(''),[assetVersion,setAssetVersion]=useState(0);
 useEffect(()=>{let alive=true,timer:ReturnType<typeof setTimeout>;setState(null);setError('');setConnection('');async function poll(){if(!activeRef.current){if(alive)timer=setTimeout(()=>void poll(),3000);return;}try{const data=await api(base);if(alive){setState(data);setConnection('');}}catch{if(alive)setConnection('No se pudo actualizar la escena. Comprueba el motor.');}finally{if(alive)timer=setTimeout(()=>void poll(),3000);}}void poll();return()=>{alive=false;clearTimeout(timer);};},[base]);
 useEffect(()=>{if(active)setState(null);},[active]);
 const running=state?.job.status==='running',result=state?.result;
 async function action(cancel=false){setBusy(true);setError('');try{await api(base+(cancel?'/cancel':''),{});setState(await api(base));}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 async function importAsset(speaker:NarratorSpeaker,file?:File){
  if(!file||busy||running)return;
  if(!file.size||file.size>8*1024**2){setError('Elige un PNG con contenido de hasta 8 MB.');return;}
  setBusy(true);setError('');try{const response=await fetch(base+'/assets/'+speaker,{method:'POST',headers:{'Content-Type':'image/png'},body:file,signal:AbortSignal.timeout(45000)});if(!response.headers.get('content-type')?.includes('application/json'))throw Error('No se pudo importar el PNG. Comprueba el motor.');const data=await response.json();if(!response.ok)throw Error(data.error||'No se pudo guardar el PNG.');setState(data);setAssetVersion(Date.now());}catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <section className="story-panel duo-stage-panel"><div className="eyebrow">ETAPA 08 · AVATARES</div><h2>Presentadores 2D</h2><p>Añade a Max y Rex en las esquinas del montaje terminado. Se incluyen dos diseños propios: gato elegante y burro expresivo. Sus poses siguen la intención y el movimiento de cada réplica; los acercamientos se reservan para el teatro. El video no añade nombres de presentador ni rótulos de Resumen Labs.</p><p className="muted">{state?.limitations||'Movimiento sencillo de recortes 2D. Sin sincronía labial ni articulación de manos o cabeza.'}</p>
 {state&&!state.assetsReady&&<div className="hint"><strong>Añade los PNG de los personajes</strong><p>Importa un PNG transparente de cada personaje que habla: ambos para el dúo, uno para un episodio individual. Puedes usar los diseños incluidos o sustituirlos por tus PNG. El montaje puede exportarse desde la etapa anterior.</p></div>}
 <div className="presenter-preview">{(['gato','burro'] as const).map(speaker=><article key={speaker}><img src={base+'/assets/'+speaker+'?v='+assetVersion} alt={NARRATOR_NAMES[speaker]}/><h3>{NARRATOR_NAMES[speaker]}</h3><p>{speaker==='gato'?'Calma, elegancia y réplicas medidas.':'Energía, curiosidad y respuestas inesperadas.'}</p></article>)}</div>
 <details className="duo-assets" open={!state?.assetsReady}><summary>Imágenes de los presentadores</summary><p>Elige cada personaje recortado sobre fondo transparente, hasta 8 MB por PNG. Estas imágenes se guardan en este proyecto y sustituyen al avatar con poses por un recorte único; el diseño anterior se conserva.</p><div className="duo-asset-grid">{(['gato','burro'] as const).map(speaker=><div className="duo-asset" key={speaker}>{(state?.assetAvailability?state.assetAvailability[speaker]:state?.assetsReady)&&<img src={base+'/assets/'+speaker+'?v='+assetVersion} alt={'PNG de '+NARRATOR_NAMES[speaker]}/>}<label>PNG de {NARRATOR_NAMES[speaker]}<input type="file" accept="image/png,.png" disabled={busy||running} onChange={event=>{void importAsset(speaker,event.target.files?.[0]);event.target.value='';}}/></label></div>)}</div></details>
 {state?.unavailableReason&&<p className="hint" role="status">{state.unavailableReason}</p>}
 <div className="story-controls"><button className="primary" disabled={busy||running||!state?.ready||!state.assetsReady} onClick={()=>void action()}>{result?'Actualizar MP4 con presentadores':'Generar MP4 con presentadores 2D'}</button>{running&&<button className="secondary" disabled={busy} onClick={()=>void action(true)}>Cancelar escena</button>}</div>
 {(error||connection)&&<p className="error" role="alert">{error||connection}</p>}{state&&['running','failed','cancelled','interrupted'].includes(state.job.status)&&<div role="status"><p>{state.job.message}</p>{running&&<progress value={state.job.progress} max={100}/>}</div>}
 {result&&state?.stale&&<p className="workflow-notice">El video con avatares es de una versión anterior. Genera el actual para descargarlo aquí.</p>}
 {result&&!state?.stale&&<div className="montage-result"><strong>{state?.stale?'Escena de una versión anterior':'Video con presentadores 2D'}</strong><span>{time(result.duration)} · {result.width} × {result.height} · Sin sincronía labial</span>{state?.stale&&<p className="hint">La narración, el montaje o los recursos cambiaron. Genera la escena de nuevo para aplicar la versión actual.</p>}<video controls preload="metadata" key={result.runId} src={base+'/media/'+result.runId} onError={()=>setError('No se pudo reproducir la escena guardada. Actualiza la vista.')}/><a className="secondary" href={base+'/media/'+result.runId} download="resumen-presentadores-2d.mp4">Descargar MP4 con presentadores 2D{state?.stale?' · versión anterior':''}</a></div>}
 </section>;
}
