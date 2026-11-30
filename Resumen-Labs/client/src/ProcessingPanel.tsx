import {useCallback,useEffect,useRef,useState} from 'react';
import {CheckCircle2,Layers3,LoaderCircle,Play,RefreshCw,Square} from 'lucide-react';
import type {AnalysisOptions,MediaProject} from '../../shared/src/types';
import type {ProcessingState} from '../../shared/src/processing';

type Capabilities={models:string[];message:string;transcriptionReady:boolean;transcriptionMessage:string};
const time=(seconds:number)=>`${String(Math.floor(seconds/3600)).padStart(2,'0')}:${String(Math.floor(seconds/60)%60).padStart(2,'0')}:${String(Math.floor(seconds%60)).padStart(2,'0')}`;
async function api(url:string,init?:RequestInit){
 const response=await fetch(url,{...init,signal:AbortSignal.timeout(40000)});
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('No se pudo conectar con el motor local.');
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'No se pudo completar la operación.');
 return data;
}

export function ProcessingPanel({project}:{project:MediaProject}){
 const base=`/api/projects/${project.id}/processing`;
 const [state,setState]=useState<ProcessingState|null>(null),[error,setError]=useState(''),[connection,setConnection]=useState(''),[pending,setPending]=useState(false);
 const [capabilities,setCapabilities]=useState<Capabilities|null>(null),[checking,setChecking]=useState(false),[model,setModel]=useState('');
 const [options,setOptions]=useState<AnalysisOptions>({dialogue:!!project.audioTracks.length,audioIndex:project.audioTracks[0]?.index??null,language:'auto',threshold:0.3});
 const [includeHighlights,setIncludeHighlights]=useState(false),[highlightCount,setHighlightCount]=useState<4|5>(5),[minSeconds,setMinSeconds]=useState(10),[maxSeconds,setMaxSeconds]=useState(60);
 const [replaceExisting,setReplaceExisting]=useState(false);
 const live=useRef(true),hydrated=useRef(false),reading=useRef(false);
 const running=state?.job.status==='running';
 const resumable=!!state&&['interrupted','cancelled','failed'].includes(state.job.status);
 const blockCount=state?.job.totalBlocks||Math.ceil(project.duration/600);

 const reload=useCallback(async()=>{
  if(reading.current)return;
  reading.current=true;
  try{
   const data:ProcessingState=await api(base);
   if(!live.current)return;
   setState(data);setConnection('');
   if(!hydrated.current){
    hydrated.current=true;
    if(data.options){
     setOptions(data.options.analysis);setModel(data.options.model);
     if(data.options.highlights){setIncludeHighlights(true);setHighlightCount(data.options.highlights.count);setMinSeconds(data.options.highlights.minSeconds);setMaxSeconds(data.options.highlights.maxSeconds);}
     if(['interrupted','cancelled','failed','running'].includes(data.job.status))setReplaceExisting(data.options.replaceExisting);
    }
   }
  }catch(e){if(live.current)setConnection((e as Error).message+' Los avances guardados no se borran.');}
  finally{reading.current=false;}
 },[base]);

 const checkCapabilities=useCallback(async()=>{
  setChecking(true);
  try{
   const [story,transcription]=await Promise.all([api('/api/story/capabilities'),api('/api/analysis/capabilities')]);
   if(!live.current)return;
   setCapabilities({models:story.models,message:story.message,transcriptionReady:transcription.ready,transcriptionMessage:transcription.message});
   setModel(current=>current||story.models[0]||'');
  }catch(e){if(live.current)setError((e as Error).message);}
  finally{if(live.current)setChecking(false);}
 },[]);

 useEffect(()=>{live.current=true;void reload();void checkCapabilities();return()=>{live.current=false;};},[reload,checkCapabilities]);
 useEffect(()=>{
  if(!running)return;
  const timer=setInterval(()=>void reload(),2500);
  return()=>clearInterval(timer);
 },[running,reload]);
 useEffect(()=>{if(state?.job.status==='completed')setReplaceExisting(false);},[state?.job.status]);

 async function start(){
  setPending(true);setError('');
  try{
   // La comprobación se repite: un paso individual puede haber creado resultados
   // después de que se abriera este panel.
   const current:ProcessingState=await api(base);
   if(!live.current)return;
   setState(current);
   if(current.hasExistingResults&&!replaceExisting)throw Error('Hay resultados anteriores. Confirma abajo si quieres reemplazar el análisis y el mapa al terminar.');
   await api(base,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({analysis:options,model,replaceExisting,...(includeHighlights?{highlights:{count:highlightCount,minSeconds,maxSeconds}}:{})})});
   await reload();
  }catch(e){if(live.current)setError((e as Error).message);}
  finally{if(live.current)setPending(false);}
 }

 async function cancel(){
  setPending(true);setError('');
  try{await api(base+'/cancel',{method:'POST'});await reload();}
  catch(e){if(live.current)setError((e as Error).message);}
  finally{if(live.current)setPending(false);}
 }

 const modelReady=!!model&&!!capabilities?.models.includes(model);
 const transcriberMissing=options.dialogue&&!!project.audioTracks.length&&capabilities&&!capabilities.transcriptionReady;
 const invalidHighlightRange=includeHighlights&&(!Number.isInteger(minSeconds)||!Number.isInteger(maxSeconds)||minSeconds<5||minSeconds>60||maxSeconds<15||maxSeconds>90||minSeconds>maxSeconds);
 const disabled=pending||running||!state||checking||!modelReady||!!transcriberMissing||invalidHighlightRange||(!!state?.hasExistingResults&&!replaceExisting);
 const phase=state?.job.phase;
 const phaseName=phase?({preparing:'Comprobando archivo y recursos',analysis:'Planos y diálogos',shots:'Cambios de plano',audio:'Preparando audio del bloque',dialogue:'Transcribiendo diálogos',understanding:'Comprendiendo evidencias',story:'Comprendiendo evidencias',continuity:'Actualizando continuidad',highlights:'Buscando momentos con contexto',integrating:'Integrando la historia completa',publishing:'Guardando resultados finales',saving:'Guardando resultados finales',done:'Trabajo guardado'} as Record<string,string>)[phase]||'Procesamiento en curso':'';

 return <section className="processing-panel" aria-labelledby={'processing-title-'+project.id}>
  <div className="section-heading"><div><div className="eyebrow">PROCESAMIENTO AUTOMÁTICO · AVANCES GUARDADOS</div><h2 id={'processing-title-'+project.id}>Una película, bloques de trabajo pequeños</h2></div><Layers3 size={26} aria-hidden="true"/></div>
  <p>Confirma las opciones una vez. El motor recorre automáticamente {blockCount} {blockCount===1?'bloque':'bloques'} de hasta diez minutos y conserva los resultados terminados para poder retomar. Estos bloques son unidades de procesamiento; no son escenas narrativas.</p>
  <p className="muted">Se leen intervalos del original con un contexto breve compartido. No necesitas dividir ni volver a cargar la película. El archivo original conserva su tamaño y este método no garantiza que el proceso completo sea más rápido.</p>
  <fieldset disabled={!!running||pending}><legend>Configuración inicial de la película</legend>
   <div className="analysis-options">
    <label className="checkbox"><input type="checkbox" checked={options.dialogue} disabled={!project.audioTracks.length} onChange={e=>setOptions({...options,dialogue:e.target.checked})}/>Transcribir los diálogos</label>
    <label>Pista de audio<select value={options.audioIndex??''} disabled={!options.dialogue} onChange={e=>setOptions({...options,audioIndex:Number(e.target.value)})}>{!project.audioTracks.length&&<option value="">Sin audio</option>}{project.audioTracks.map((track,i)=><option key={track.index} value={track.index}>Pista {i+1} · {track.language} · {track.codec}</option>)}</select></label>
    <label>Idioma hablado<select value={options.language} disabled={!options.dialogue} onChange={e=>setOptions({...options,language:e.target.value as AnalysisOptions['language']})}>{[['auto','Detectar idioma'],['es','Español'],['en','Inglés'],['pt','Portugués'],['fr','Francés'],['de','Alemán'],['it','Italiano']].map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
    <label>Sensibilidad de cortes<select value={options.threshold} onChange={e=>setOptions({...options,threshold:Number(e.target.value)})}><option value={0.2}>Alta · más cortes</option><option value={0.3}>Equilibrada</option><option value={0.5}>Baja · cortes marcados</option></select></label>
    <label className="processing-model">Modelo local para comprender la historia<select value={model} onChange={e=>setModel(e.target.value)} disabled={!capabilities?.models.length}><option value="">Selecciona un modelo</option>{model&&!capabilities?.models.includes(model)&&<option value={model}>{model} · No disponible</option>}{capabilities?.models.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
   </div>
   <label className="checkbox"><input type="checkbox" checked={includeHighlights} onChange={e=>setIncludeHighlights(e.target.checked)}/>Buscar también momentos destacados</label>
   {includeHighlights&&<><div className="analysis-options"><label>Momentos solicitados<select value={highlightCount} onChange={e=>setHighlightCount(Number(e.target.value) as 4|5)}><option value={4}>4 momentos</option><option value={5}>5 momentos</option></select></label><label>Duración mínima (segundos)<input type="number" min={5} max={60} step={1} value={minSeconds} onChange={e=>setMinSeconds(Number(e.target.value))}/></label><label>Duración máxima (segundos)<input type="number" min={15} max={90} step={1} value={maxSeconds} onChange={e=>setMaxSeconds(Number(e.target.value))}/></label></div><p className="muted">Se buscan candidatos a medida que avanza el análisis y se comparan al terminar toda la película. Pueden seleccionarse menos de los solicitados si falta evidencia suficiente. Sus valoraciones son juicios editoriales, sin predicción de visitas. Revisa los límites antes de exportar con audio original.</p>{invalidHighlightRange&&<p className="hint">Indica una mínima de 5 a 60 segundos y una máxima de 15 a 90 segundos, igual o mayor que la mínima.</p>}</>}
   {state?.hasExistingResults&&<label className="checkbox processing-replace"><input type="checkbox" checked={replaceExisting} onChange={e=>setReplaceExisting(e.target.checked)}/><span>Autorizo reemplazar el análisis, sus correcciones y el mapa de la historia{includeHighlights?', además de la selección anterior de momentos destacados':''}, cuando termine el nuevo procesamiento. Los guiones, audios y ajustes de montaje anteriores se conservan y pueden quedar desactualizados.</span></label>}
  </fieldset>
  <div className="analysis-actions"><button className="primary" disabled={disabled} onClick={()=>void start()}><Play size={15}/>{resumable?'Retomar procesamiento':state?.job.status==='completed'?'Procesar de nuevo':'Confirmar y procesar película'}</button><button className="secondary" disabled={checking||pending||running} onClick={()=>void checkCapabilities()}><RefreshCw size={14} className={checking?'spin':''}/>{checking?'Comprobando modelos…':'Comprobar modelos locales'}</button>{running&&<button className="secondary" disabled={pending} onClick={()=>void cancel()}><Square size={13}/>Cancelar y conservar avances</button>}</div>
  {capabilities&&!capabilities.models.length&&<p className="hint">No hay un modelo local de comprensión disponible. El procesamiento no se iniciará con resultados simulados. La preparación guiada de los componentes sigue pendiente; no necesitas instalar esta versión de desarrollo en tu equipo.</p>}
  {transcriberMissing&&<p className="hint">Falta preparar el transcriptor o su modelo local. Puedes comprobar los componentes del estudio, pero aún no es posible procesar los diálogos con esta configuración.</p>}
  {!options.dialogue&&<p className="hint">Sin transcripción, este proceso puede detectar planos, pero no comprender sus acciones por sí solo. Los tramos sin evidencia suficiente quedarán señalados para revisión.</p>}
  {resumable&&<p className="hint">Retomar reutiliza únicamente los avances compatibles con el archivo, las opciones y el modelo actuales. Si cambias la configuración, el motor deberá volver a analizar las partes que ya no sean válidas.</p>}
  {(error||connection)&&<p className="error" role="alert">{error||connection}</p>}
  {state&&state.job.status!=='idle'&&<div className="analysis-status processing-status" role="status" aria-live="polite">
   <div>{running?<LoaderCircle size={18} className="spin"/>:state.job.status==='completed'?<CheckCircle2 size={18}/>:null}<strong>{state.job.message}</strong></div>
   <p>{state.job.blockIndex>0&&<>Bloque {state.job.blockIndex} de {state.job.totalBlocks} · </>}{phaseName}</p>
   <progress value={state.job.progress} max={100} aria-label="Progreso del procesamiento por bloques"/>
   <small>{state.job.completedBlocks} de {state.job.totalBlocks} bloques terminados · {state.job.reusedBlocks} reutilizados en este intento. El porcentaje describe las etapas, no el tiempo que falta.</small>
   {running&&<small>Puedes cerrar esta vista. El trabajo continúa mientras el motor siga abierto. Los pasos individuales quedan bloqueados durante este proceso.</small>}
   {state.job.status==='completed'&&<p>El análisis y el mapa global están disponibles en las secciones de abajo.{state.options?.highlights&&' La selección de momentos destacados queda pendiente de tu revisión antes de exportarla.'} El guion, su revisión editorial, la voz y el montaje deben revisarse antes de exportar.</p>}
  </div>}
  {!!state?.blocks.length&&<details className="processing-blocks"><summary>Ver los {state.blocks.length} bloques y sus avances</summary><ol>{state.blocks.map(block=><li key={block.id}><span>{time(block.start)} — {time(block.end)}</span><strong>{block.status==='completed'?'Guardado':block.status==='analyzed'?'Análisis guardado · comprensión pendiente':'Pendiente'}</strong></li>)}</ol></details>}
  <p className="muted">La comprensión se apoya en las evidencias disponibles y no reconoce de forma fiable y continua a todos los personajes ni las acciones sin diálogo. Un mapa terminado no demuestra calidad narrativa: todavía requiere revisar las fuentes y validar modelos reales con una película completa.</p>
 </section>;
}
