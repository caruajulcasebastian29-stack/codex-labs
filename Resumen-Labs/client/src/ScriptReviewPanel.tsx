import {requestLocalJson,localErrorMessage,LOCAL_CONNECTION_HELP} from './local-connection';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ScriptExchangePanel} from './ScriptExchangePanel';
import {NARRATOR_NAMES} from '../../shared/src/duo';
import {PRESENTER_PROFILE_VERSION} from '../../shared/src/presenter-profiles';
import type {ScriptState,ScriptResult} from '../../server/src/script';

type Editing={segment:string;turn?:string;text:string;revision:string};
export function ScriptReviewPanel({projectId,active,onDirtyChange,onSeek,onGoTo,onChanged}:{projectId:string;active:boolean;onDirtyChange:(dirty:boolean)=>void;onSeek:(seconds:number)=>void;onGoTo:(step:3|4)=>void;onChanged:(result:ScriptResult)=>void}){
 const base='/api/projects/'+projectId+'/script';
 const [state,setState]=useState<ScriptState|null>(null),[error,setError]=useState(''),[connection,setConnection]=useState(''),[reconnecting,setReconnecting]=useState(false),[busy,setBusy]=useState(false),[editing,setEditing]=useState<Editing|null>(null),[draft,setDraft]=useState(false);
 const reading=useRef(false),generation=useRef(0),activeRef=useRef(active),baseRef=useRef(base),controllerRef=useRef<AbortController|null>(null);
 activeRef.current=active;baseRef.current=base;
 const reload=useCallback(async():Promise<void>=>{
  if(reading.current||!activeRef.current)return;reading.current=true;const version=generation.current,controller=new AbortController();controllerRef.current=controller;
  try{const data=await requestLocalJson<ScriptState>(base,AbortSignal.any([controller.signal,AbortSignal.timeout(15000)]));if(activeRef.current&&baseRef.current===base&&version===generation.current){setState(data);setConnection('');}}
  catch(e){if(activeRef.current&&baseRef.current===base&&version===generation.current&&!controller.signal.aborted)setConnection(localErrorMessage(e));}
  finally{reading.current=false;if(controllerRef.current===controller)controllerRef.current=null;if(activeRef.current&&baseRef.current===base&&version!==generation.current)queueMicrotask(()=>void reload());else if(activeRef.current&&baseRef.current===base)setReconnecting(false);}
 },[base]);
 function retryConnection(){setReconnecting(true);generation.current++;controllerRef.current?.abort();void reload();}
 const imported=useCallback((result:ScriptResult)=>{generation.current++;setState(old=>old?{...old,result,stale:false}:old);onChanged(result);void reload();},[onChanged,reload]);
 useEffect(()=>{if(!active){controllerRef.current?.abort();setReconnecting(false);return;}void reload();const timer=setInterval(()=>void reload(),3000);return()=>{clearInterval(timer);generation.current++;controllerRef.current?.abort();};},[active,reload]);
 useEffect(()=>{onDirtyChange(draft||!!editing);return()=>onDirtyChange(false);},[draft,editing,onDirtyChange]);
 async function action(suffix:string,body:unknown,method='POST'){
  setBusy(true);setError('');try{const r=await fetch(base+suffix,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});const d=await r.json();if(!r.ok)throw Error(d.error);setEditing(null);imported(d);await reload();}catch(e){setError(localErrorMessage(e));}finally{setBusy(false);}
 }
 const result=state?.result,running=state?.job.status==='running';
 return <section className="guided-script">
  <ScriptExchangePanel projectId={projectId} mode="import" disabled={busy||running||!!editing} onDraftChange={setDraft} onImported={imported} onGoTo={onGoTo}/>
  {connection?<div className="workflow-notice" role="alert"><p>{connection}</p><p>{LOCAL_CONNECTION_HELP}</p><button className="secondary" disabled={reconnecting} onClick={retryConnection}>{reconnecting?'Comprobando conexión…':'Reintentar conexión'}</button></div>:error?<p className="error" role="alert">{error}</p>:null}
  {running&&<p role="status">{state.job.message}</p>}
  {result&&state.stale&&<div className="workflow-notice"><strong>El guion guardado corresponde a diálogos anteriores.</strong><p>Vuelve al paso 3 para copiar las fuentes actuales y pega aquí el nuevo guion. El anterior sigue guardado en el historial.</p></div>}
  {result&&!state.stale&&<>
   {result.importedProfileVersion&&result.importedProfileVersion!==PRESENTER_PROFILE_VERSION&&<p className="workflow-notice">Este guion se creó con el estilo anterior. Para aplicar la nueva dinámica de Rex y Max, copia el bloque actualizado del paso 3 y trabaja una nueva versión con tu IA. El guion guardado se conserva.</p>}
   <div className="workflow-current"><span className={'workflow-pill '+(result.reviewedAt?'done':'')}>{result.reviewedAt?'Revisado':'Falta tu revisión'}</span><h3>Guion actual</h3><p>{result.segments.length} escenas. Las voces utilizarán únicamente esta versión del guion.</p><p className="hint">En el paso 6, la app estudiará el contenido de las imágenes y buscará el fragmento que acompaña cada frase. Conserva aquí los hechos y las réplicas que quieres narrar; no necesitas reconstruir el guion para sincronizarlo.</p></div>
   {result.segments.some(segment=>segment.section)&&<p className="hint"><strong>TRAILER → CONVERSACIÓN de Max y Rex.</strong> El TRAILER abre con imágenes ligadas a anclas visuales concretas, sin avatares. Después empieza la conversación, cuyas imágenes deben mostrar las acciones narradas. Estos nombres son encabezados de producción y no se pronuncian.</p>}
   {result.segments.map((s,index)=><article className="guided-scene" data-script-section={s.section} key={s.id}>
    <div className="guided-scene-title"><h3>{s.section==='trailer'?'TRAILER · Escena ':s.section==='dialogue'?'CONVERSACIÓN · Escena ':'Escena '}{index+1}</h3><button className="text-button" onClick={()=>onSeek(s.start)}>Ver este momento en la película</button></div>
    {(s.turns?.length?s.turns.map(t=>({id:t.id,text:t.text,stageDirection:t.stageDirection,visualQueries:t.visualBeats?.flatMap(beat=>beat.visualQuery?[beat.visualQuery]:[])??[],name:NARRATOR_NAMES[t.speaker],speaker:t.speaker})):[{id:undefined,text:s.text,stageDirection:undefined,visualQueries:[],name:'Narración',speaker:''}]).map((t,i)=><div className={'guided-turn '+t.speaker} key={t.id||i}><strong>{t.name}</strong>{t.id&&s.visualBindings?.[t.id]?<details><summary>{s.visualBindings[t.id].length} frases con imágenes vinculadas</summary>{s.visualBindings[t.id].map((b,j)=><div key={j}><p>{b.text}</p><small>Referencias: {b.cueIds.join(', ')}. {b.shotIds.length?'Planos: '+b.shotIds.join(', '):'Intervalo de diálogo; comprueba la imagen.'}</small><button className="text-button" onClick={()=>onSeek(b.sourceRanges[0].start)}>Ver imagen de esta frase</button></div>)}</details>:<small>Las imágenes se buscarán en el estudio del paso 6</small>}{t.stageDirection&&<p className="script-stage-direction">({t.stageDirection})</p>}
     {editing?.segment===s.id&&editing.turn===t.id?<><label>Texto de {t.name}<small>Al guardar cambios tendrás que volver a vincular las imágenes de esta intervención.</small><textarea rows={4} maxLength={4000} value={editing.text} onChange={e=>setEditing({...editing,text:e.target.value})}/></label><div className="story-controls"><button className="primary" disabled={busy||!editing.text.trim()} onClick={()=>void action('/segments/'+encodeURIComponent(s.id)+(t.id?'/turns/'+encodeURIComponent(t.id):''),{text:editing.text,revision:editing.revision},'PATCH')}>Guardar cambio</button><button className="secondary" disabled={busy} onClick={()=>setEditing(null)}>Descartar cambio</button></div></>:<><p>{t.text}</p>{t.visualQueries.length>0&&<ul className="hint">{t.visualQueries.map((query,j)=><li key={j}><strong>{s.section==='trailer'?'Imagen del TRAILER: ':'Imagen que debe acompañar la frase: '}</strong>{query}</li>)}</ul>}<button className="text-button" disabled={busy||running||!!editing||draft} onClick={()=>setEditing({segment:s.id,turn:t.id,text:t.text,revision:result.revision})}>Editar esta intervención</button></>}
    </div>)}
   </article>)}
   <div className="workflow-review"><h3>Antes de continuar</h3><ul><li>La historia se entiende y conserva el desenlace.</li><li>Las bromas tienen sentido y las réplicas suenan a Max y Rex.</li><li>No se inventan hechos que no estén en la película.</li></ul><button className="primary" disabled={busy||running||!!editing||draft||!!result.reviewedAt} onClick={()=>void action('/review',{revision:result.revision})}>{result.reviewedAt?'Guion revisado · puedes continuar':'He leído el guion y lo apruebo para las voces'}</button><a className="secondary" href={base+'/text'} download>Descargar guion actual</a></div>
  </>}
  {!result&&!running&&<p className="workflow-empty">Cuando insertes la respuesta de tu IA, aparecerá aquí para revisarla. En este recorrido no necesitas elegir ni descargar un modelo de escritura local.</p>}
 </section>;
}
