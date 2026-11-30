import {useCallback,useEffect,useRef,useState} from 'react';
import {CheckCircle2,Download,LoaderCircle,RefreshCw,Square} from 'lucide-react';
import type {Health} from '../../shared/src/types';
import type {ComponentsState} from '../../shared/src/components';

// Retained for compatibility with the optional full local workflow.
export const primaryComponentsReady=(items:ComponentsState['items'])=>!!items.length&&items.filter(item=>item.id!=='vision-model'&&item.id!=='writer-model').every(item=>item.ready);
async function api(url:string,body?:unknown){const r=await fetch(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(60000)});const d=await r.json();if(!r.ok)throw Error(d.error||'No se pudo preparar el equipo.');return d;}
export function PreparationPanel({health,onPrepared}:{health:Health|null;onPrepared?:()=>void|Promise<void>}){
 const [state,setState]=useState<ComponentsState|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const mounted=useRef(true),reading=useRef(false),last=useRef(''),callback=useRef(onPrepared);callback.current=onPrepared;
 const reload=useCallback(async()=>{if(reading.current)return;reading.current=true;try{const d:ComponentsState=await api('/api/components');if(!mounted.current)return;setState(d);if(last.current==='running'&&d.job.status!=='running')void callback.current?.();last.current=d.job.status;}catch(e){if(mounted.current)setError((e as Error).message);}finally{reading.current=false;}},[]);
 useEffect(()=>{mounted.current=true;void reload();return()=>{mounted.current=false;};},[reload]);
 const running=state?.job.status==='running';
 useEffect(()=>{if(!running)return;const timer=setInterval(()=>void reload(),1800);return()=>clearInterval(timer);},[running,reload]);
 async function prepare(name='whisper'){setBusy(true);setError('');try{const d=await api('/api/components/prepare',{name});if(mounted.current){setState(s=>s?{...s,job:d.job}:s);await reload();}}catch(e){if(mounted.current)setError((e as Error).message);}finally{if(mounted.current)setBusy(false);}}
 async function cancel(){setBusy(true);try{await api('/api/components/cancel',{});await reload();}catch(e){setError((e as Error).message);}finally{setBusy(false);}}
 const ready=(id:string)=>!!state?.items.find(i=>i.id===id)?.ready;
 const cards=[
  {name:'Búsqueda visual para el guion',model:'SigLIP 2 + Qwen-VL local',ready:ready('script-matcher'),copy:'Primero busca candidatas con un índice ligero; después comprueba las imágenes. El primer resultado no se acepta automáticamente.'},
  {name:'Narración del guion',model:'Piper · voz española local',ready:ready('voice'),copy:'Genera la voz después de revisar los cortes. El audio de la película no se exporta.'},
  {name:'Diálogos de la película',model:state?.recommendations?.transcription||'Whisper small · multilingüe',ready:ready('whisper'),copy:'Convierte el audio en texto. También puedes usar un archivo SRT.'},
 ];
 return <section className="setup-studio"><div className="workflow-kicker">PREPARACIÓN · UNA SOLA VEZ</div><h2>La app te prepara lo necesario</h2><p>Para buscar escenas por el contenido del guion prepara la búsqueda visual. La transcripción es opcional si ya tienes el guion. Las voces se usan después de revisar los cortes.</p>
  <div className="recommended-grid">{cards.map(c=><article className="recommended-card" key={c.name}><span className={'workflow-pill '+(c.ready?'done':'')}>{c.ready?'Preparado':'Recomendado en esta edición'}</span><h3>{c.name}</h3><strong>{c.model}</strong><p>{c.copy}</p></article>)}</div>
  <div className="workflow-notice"><strong>Guion: ChatGPT u otra IA</strong><p>La app te dará los diálogos de los cortes seleccionados. Los pegas en tu IA y traes su respuesta. No se envía nada automáticamente ni se necesita una API de pago.</p></div>
  <div className="story-controls"><button className="primary" disabled={!state?.supported||busy||running||ready('script-matcher')} onClick={()=>void prepare('script-matcher')}>Preparar búsqueda inteligente local</button><button className="secondary" disabled={!state?.supported||busy||running||ready('voice')} onClick={()=>void prepare('voice')}>Preparar voz española</button><button className="secondary" disabled={!state?.supported||busy||running||ready('whisper')} onClick={()=>void prepare()}>{ready('whisper')?<><CheckCircle2 size={16}/>Transcriptor preparado</>:<><Download size={16}/>{busy?'Comprobando…':'Preparar transcriptor opcional'}</>}</button><button className="secondary" disabled={busy} onClick={()=>void reload()}><RefreshCw size={15}/>Comprobar componentes</button>{running&&<button className="secondary" disabled={busy} onClick={()=>void cancel()}><Square size={14}/>Cancelar preparación</button>}</div>
  {error&&<p role="alert" className="error">{error}</p>}
  {running&&<div className="workflow-notice" role="status"><LoaderCircle className="spin" size={18}/><strong>Preparando el equipo</strong><p>{state.job.message}</p><progress max={100} value={state.job.progress??undefined}/><small>Puede descargar varios GB la primera vez. Lo que ya esté preparado se conserva.</small></div>}
  {state&&['failed','cancelled','interrupted'].includes(state.job.status)&&<p className="error" role="alert">{state.job.message}</p>}
  {state&&!state.supported&&<p className="hint">La preparación con un botón se realiza en Windows. Las herramientas ya configuradas en este entorno pueden utilizarse sin volver a instalarlas.</p>}
  {health&&<p className="setup-resources">Tu equipo: {health.system.memoryGB} GB de RAM · {health.system.freeDiskGB??'—'} GB libres. Las películas se guardan en el equipo que ejecuta el motor.</p>}
  <details className="technical-drawer"><summary>Ver detalles de los componentes</summary>{state?.items.map(i=><p key={i.id}><strong>{i.label}: </strong>{i.ready?'Preparado':'No preparado'}{!['whisper','python','voice','script-matcher','vision-model','ollama'].includes(i.id)&&' · conservado para proyectos anteriores; no se necesita para los cortes'}</p>)}</details>
 </section>;
}
