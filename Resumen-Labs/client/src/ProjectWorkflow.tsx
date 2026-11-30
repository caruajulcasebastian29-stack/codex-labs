import {requestLocalJson,localErrorMessage,isLocalConnectionError,LOCAL_CONNECTION_HELP} from './local-connection';
import {VisionPanel} from './VisionPanel';
import type {ScriptResult} from '../../server/src/script';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Check,Film,Lock,LoaderCircle,Settings2} from 'lucide-react';
import type {MediaProject} from '../../shared/src/types';
import {WORKFLOW_STEPS,workflowAccess,type WorkflowProgress,type WorkflowStep} from '../../shared/src/workflow';
import {AnalysisPanel} from './AnalysisPanel';
import {ScriptExchangePanel} from './ScriptExchangePanel';
import {ScriptReviewPanel} from './ScriptReviewPanel';
import {VoicePanel} from './VoicePanel';
import {MontagePanel} from './MontagePanel';

const time=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
export function ProjectWorkflow({project,newlyImported=false,active=true,onClose,onConfigure}:{project:MediaProject;newlyImported?:boolean;active?:boolean;onClose:()=>void;onConfigure:()=>void}){
 const [step,setStep]=useState<WorkflowStep>(1),[visited,setVisited]=useState<WorkflowStep[]>([1]),[progress,setProgress]=useState<WorkflowProgress|null>(null),[error,setError]=useState(''),[connectionLost,setConnectionLost]=useState(false),[reconnecting,setReconnecting]=useState(false),[notice,setNotice]=useState(''),[dirty,setDirty]=useState(false),[playError,setPlayError]=useState(false);
 const [showVision,setShowVision]=useState(false),[visualDirty,setVisualDirty]=useState(false),[visualRevision,setVisualRevision]=useState(0);
 const visualReviewed=useCallback(()=>setVisualRevision(v=>v+1),[]);
 const pending=dirty||visualDirty;
 const player=useRef<HTMLVideoElement>(null),panel=useRef<HTMLFieldSetElement>(null),rail=useRef<HTMLElement>(null),initial=useRef(false),reading=useRef(false),generation=useRef(0),live=useRef(true),readController=useRef<AbortController|null>(null);
 useEffect(()=>{panel.current?.querySelectorAll<HTMLMediaElement>('audio,video').forEach(media=>{if(connectionLost||!active||media.closest('[id^="workflow-step-"]')?.id!=='workflow-step-'+step)media.pause();});},[active,step,connectionLost]);
 useEffect(()=>{const nav=rail.current,current=nav?.querySelector<HTMLElement>('[aria-current="step"]');if(nav&&current){const left=current.offsetLeft-nav.offsetLeft;nav.scrollTo({left:Math.max(0,left-(nav.clientWidth-current.offsetWidth)/2),behavior:'smooth'});}},[step]);
 useEffect(()=>{if(!pending)return;const protect=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue='';};window.addEventListener('beforeunload',protect);return()=>window.removeEventListener('beforeunload',protect);},[pending]);
 const reload=useCallback(async():Promise<void>=>{
  if(reading.current)return;reading.current=true;const version=generation.current,controller=new AbortController();readController.current=controller;
  try{
   const p=await requestLocalJson<WorkflowProgress>('/api/projects/'+project.id+'/workflow',AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]));
   if(live.current&&version===generation.current){setProgress(p);setError('');setConnectionLost(false);if(!initial.current){initial.current=true;const n=newlyImported?1:p.jobs[0]?.step??workflowAccess(p).nextStep;setStep(n);setVisited(old=>[...new Set([...old,n])]);}}
  }catch(e){if(live.current&&version===generation.current&&!controller.signal.aborted){setError(localErrorMessage(e));setConnectionLost(isLocalConnectionError(e));}}
  finally{reading.current=false;if(readController.current===controller)readController.current=null;if(live.current&&version!==generation.current)queueMicrotask(()=>void reload());else if(live.current)setReconnecting(false);}
 },[project.id,newlyImported]);
 useEffect(()=>{live.current=active;if(!active){readController.current?.abort();setReconnecting(false);return()=>{live.current=false;};}void reload();const timer=setInterval(()=>void reload(),3000);return()=>{live.current=false;clearInterval(timer);readController.current?.abort();};},[active,reload]);
 function retryConnection(){setReconnecting(true);generation.current++;readController.current?.abort();void reload();}
 const scriptChanged=useCallback((result:ScriptResult)=>{generation.current++;setProgress(p=>p?{...p,script:{exists:true,reviewed:!!result.reviewedAt,stale:false,revision:result.revision},audio:{...p.audio,ready:false,stale:!!p.audio.exists},montage:{...p.montage,ready:false,stale:!!p.montage.exists,download:null},avatars:{...p.avatars,ready:false,stale:!!p.avatars.exists,download:null}}:p);void reload();},[reload]);
 const access=progress?workflowAccess(progress):null,running=!!progress?.jobs.length;
 function go(n:WorkflowStep){
  if(connectionLost){setNotice('Reintenta la conexión antes de cambiar de paso. La última vista se conserva.');return;}
  if(n!==1&&!access?.available[n-1]){setNotice('Completa el paso anterior para continuar.');return;}
  if(running&&!progress?.jobs.some(j=>j.step===n)){setNotice('Espera o cancela la tarea en curso antes de cambiar de paso.');return;}
  if(dirty&&n>4){setNotice('Inserta el texto pegado o guarda los cambios del guion antes de pasar a las voces.');return;}
  setNotice('');setVisited(old=>old.includes(n)?old:[...old,n]);setStep(n);requestAnimationFrame(()=>panel.current?.scrollIntoView({block:'start',behavior:'smooth'}));void reload();
 }
 async function cancel(path:string){
  if(connectionLost)return;
  try{await requestLocalJson(path,AbortSignal.timeout(15000),{});await reload();}
  catch(e){if(isLocalConnectionError(e)){setError(localErrorMessage(e));setConnectionLost(true);}else setNotice(localErrorMessage(e));}
 }
 function seek(seconds:number){if(connectionLost)return;go(1);requestAnimationFrame(()=>{if(player.current){try{player.current.currentTime=seconds;}catch{}player.current.scrollIntoView({block:'center',behavior:'smooth'});}});}

 const title=WORKFLOW_STEPS[step-1],nextTitle=WORKFLOW_STEPS.find(s=>s.id===step+1)?.title||'';
 const nextReady=!!access&&!running&&!error&&(step===1||step===3?access.available[step]:access.complete[step-1])&&!(step===4&&dirty);
 const missing=step===2?'Obtén o importa los diálogos antes de continuar.':step===4?dirty?'Inserta o limpia el texto pendiente y guarda cualquier edición.':'Inserta el guion y aprueba su revisión.':step===5?'Genera la narración actualizada.':step===6?'Genera el montaje actual antes de descargar el video.':'';
 return <article className="project-workflow" onClickCapture={event=>{if(connectionLost&&event.target instanceof Element&&event.target.closest('.workflow-panel')&&event.target.closest('a,button,input,select,textarea')){event.preventDefault();event.stopPropagation();}}} onPlayCapture={event=>{const media=event.target;if(!(media instanceof HTMLMediaElement))return;if(connectionLost){media.pause();return;}const group=media.closest('[data-preview-group]')?.getAttribute('data-preview-group');document.dispatchEvent(new CustomEvent('resumen:preview-play',{detail:group??project.id+':'+media.tagName+':'+media.currentSrc}));event.currentTarget.querySelectorAll<HTMLMediaElement>('audio,video').forEach(other=>{if(other!==media&&(!group||other.closest('[data-preview-group]')?.getAttribute('data-preview-group')!==group))other.pause();});}}>
  <div className="workflow-project-heading"><div><span className="workflow-kicker">TU PROYECTO</span><h2><Film size={23}/>{project.name}</h2><p>{time(project.duration)} · {project.resolution.width} × {project.resolution.height} · Tus avances se guardan en este proyecto.</p></div><div className="story-controls"><button className="secondary" disabled={connectionLost} onClick={onConfigure}><Settings2 size={15}/>Preparar equipo</button><button className="text-button" disabled={connectionLost||pending||running} onClick={onClose}>Volver a mis películas</button></div></div>
  <nav ref={rail} className="workflow-steps" aria-label="Pasos de la película">{WORKFLOW_STEPS.map(s=>{const done=!!access?.complete[s.id-1],enabled=s.id===1||!!access?.available[s.id-1],busy=progress?.jobs.some(j=>j.step===s.id);return <button key={s.id} aria-current={step===s.id?'step':undefined} aria-controls={'workflow-step-'+s.id} className={(step===s.id?'selected ':'')+(done?'complete':'')} disabled={connectionLost||!enabled||(running&&!busy)} onClick={()=>go(s.id)}><span className="step-number">{busy?<LoaderCircle className="spin" size={16}/>:done?<Check size={17}/>:!enabled?<Lock size={14}/>:s.id}</span><strong>{s.title}</strong><small>{busy?'En curso':!enabled?'Completa el anterior':done?'Listo':'Pendiente'}</small></button>;})}</nav>
  {error&&<div className={connectionLost?'workflow-notice workflow-connection':'error'} role="alert"><strong>{connectionLost?'Se interrumpió la conexión con el motor local':'No se pudo comprobar el avance'}</strong><p>{error}</p>{connectionLost&&<><p>{LOCAL_CONNECTION_HELP}</p><p>La última vista, el guion y la narración siguen aquí. Las acciones se habilitarán cuando podamos comprobar el estado guardado; no se reiniciará el estudio automáticamente.</p></>}<button className="secondary" disabled={reconnecting} onClick={retryConnection}>{reconnecting?'Comprobando conexión…':connectionLost?'Reintentar conexión':'Volver a comprobar'}</button></div>}
  {progress?.jobs.map(j=><div key={j.cancelPath} className="workflow-task" role="status"><LoaderCircle size={18} className="spin"/><div><strong>{j.label}</strong><p>{localErrorMessage(j.message)}</p></div><button className="secondary" disabled={connectionLost} onClick={()=>void cancel(j.cancelPath)}>Cancelar esta tarea</button></div>)}
  {notice&&<p className="workflow-notice" role="alert">{notice}</p>}
  {visualDirty&&<p className="workflow-notice">Hay una descripción visual pendiente: confírmala o cierra su revisión antes de salir del proyecto.</p>}
  {dirty&&<p className="workflow-notice">Hay texto del guion pendiente de guardar. Se conserva al cambiar de paso; guárdalo o limpia el campo antes de cerrar el proyecto.</p>}
  <fieldset ref={panel} className="workflow-panel" disabled={connectionLost} aria-labelledby={'workflow-heading-'+project.id}><div className="workflow-panel-heading"><span className="workflow-kicker">PASO {step} DE 7</span><h2 id={'workflow-heading-'+project.id}>{title.title}</h2><p>{title.description}</p></div>
   <div id="workflow-step-1" hidden={step!==1}>
    <div className="film-review"><video ref={player} controls preload="metadata" src={'/api/projects/'+project.id+'/media'} onError={()=>setPlayError(true)}/><div><h3>Tu película está guardada</h3><dl><div><dt>Duración</dt><dd>{time(project.duration)}</dd></div><div><dt>Resolución</dt><dd>{project.resolution.width} × {project.resolution.height}</dd></div><div><dt>Audio</dt><dd>{project.audioTracks.length?project.audioTracks.map((a,i)=>`Pista ${i+1} · ${a.language}`).join(' / '):'Sin audio · puedes importar subtítulos'}</dd></div></dl><p>Confirma que es el archivo correcto. Después obtendremos los diálogos.</p></div></div>{playError&&<p className="hint">El navegador no reproduce este formato original. El archivo sigue guardado y puede procesarse.</p>}
   </div>
   {visited.includes(2)&&<div id="workflow-step-2" hidden={step!==2}><AnalysisPanel project={project} onSeek={seek} showExchange={false} active={active&&!connectionLost&&step===2} onConfigure={onConfigure}/></div>}
   {visited.includes(3)&&<div id="workflow-step-3" hidden={step!==3}><ScriptExchangePanel projectId={project.id} mode="export" revision={progress?.analysis.revision+':'+progress?.script.revision+':'+visualRevision} dialogueCount={progress?.analysis.count||0} disabled={!progress?.analysis.ready} onGoTo={go}/><details onToggle={e=>{if(e.currentTarget.open)setShowVision(true);}}><summary>Ayuda opcional: revisar las imágenes antes de vincularlas</summary><p>El modelo visual local describe muestras de los planos. Revisa el original y confirma las descripciones correctas. Después copia otra vez el bloque de arriba: incluirá las descripciones aprobadas junto con sus IDs.</p>{showVision&&<VisionPanel projectId={project.id} onSeek={seek} active={active&&!connectionLost&&step===3} guided onReviewed={visualReviewed} onDirtyChange={setVisualDirty}/>}</details></div>}
   {visited.includes(4)&&<div id="workflow-step-4" hidden={step!==4}><ScriptReviewPanel projectId={project.id} active={active&&!connectionLost&&step===4} onChanged={scriptChanged} onDirtyChange={setDirty} onSeek={seek} onGoTo={go}/></div>}
   {visited.includes(5)&&<div id="workflow-step-5" hidden={step!==5}><VoicePanel onConfigure={onConfigure} projectId={project.id} active={active&&!connectionLost&&step===5}/></div>}
   {visited.includes(6)&&<div id="workflow-step-6" hidden={step!==6}><MontagePanel projectId={project.id} active={active&&!connectionLost&&step===6}/></div>}
   {visited.includes(7)&&<div id="workflow-step-7" hidden={step!==7}>{progress?.montage.download&&<div className="workflow-download"><h3>Descarga tu video</h3><a className="primary" href={progress.montage.download} download="resumen.mp4">Descargar video final</a><p>Se muestra únicamente el resultado actual de este proyecto.</p></div>}</div>}
   <footer className="workflow-footer"><button className="secondary" disabled={step===1||running} onClick={()=>go((step-1) as WorkflowStep)}><ArrowLeft size={15}/>Anterior</button><div>{!nextReady&&step<7&&!running&&<small>{missing}</small>}{step<7&&<button className="primary" disabled={!nextReady} onClick={()=>go((step+1) as WorkflowStep)}>{step===3?'Ya tengo el guion de mi IA':step===1?'Continuar con los diálogos':'Continuar: '+nextTitle}<ArrowRight size={16}/></button>}</div></footer>
  </fieldset>
 </article>;
}
