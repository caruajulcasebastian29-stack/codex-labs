import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,FileText,Scissors,Volume2,Download} from 'lucide-react';
import {MountPreview} from './MountPreview';
import {narrationPrompt,timedNarrationExample,timestamp as clock} from './narration-prompt';
import type {AnalysisState,MediaProject} from '../../shared/src/types';import {parseEditingText,type EditingUnit} from '../../shared/src/script-editing';
import type {ScriptEditing} from '../../server/src/script-editing';import type {Cuts} from '../../server/src/cuts';
import {requestLocalJson,localErrorMessage} from './local-connection';import {AnalysisPanel} from './AnalysisPanel';import './cuts.css';
type State=Awaited<ReturnType<ScriptEditing['state']>>;type CutState=Awaited<ReturnType<Cuts['state']>>;
const steps=['Insertar película','Extraer y copiar diálogos','Pegar diálogos con personajes','Pegar narración y cortes','Revisar cortes','Voz y montaje'];
type DialogueExchange=Awaited<ReturnType<ScriptEditing['dialogueExchange']>>;
function parsePastedJson(text:string){
 const fenced=text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
 return JSON.parse(fenced?.[1]??text);
}
const time=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
function downloadText(name:string,text:string){const url=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}));const link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
export function ScriptEditingWorkspace({project,active=true,onClose,onConfigure}:{project:MediaProject;active?:boolean;newlyImported?:boolean;onClose:()=>void;onConfigure:()=>void}){
 const base='/api/projects/'+project.id+'/script-editing',cutsBase='/api/projects/'+project.id+'/cuts';const [state,setState]=useState<State|null>(null),[cuts,setCuts]=useState<CutState|null>(null),[step,setStep]=useState(2),[chapterFrom,setChapterFrom]=useState('1'),[chapterTo,setChapterTo]=useState('1'),[now,setNow]=useState(Date.now()),[raw,setRaw]=useState(''),[organizedRaw,setOrganizedRaw]=useState(''),[units,setUnits]=useState<EditingUnit[]>([]),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[pollError,setPollError]=useState(''),[models,setModels]=useState<string[]>([]),[model,setModel]=useState('qwen2.5vl:3b'),[voices,setVoices]=useState<{id:string;name:string}[]>([]),[voice,setVoice]=useState('');const container=useRef<HTMLElement>(null),sourcePlayer=useRef<HTMLVideoElement>(null);const mounted=useRef(true),reading=useRef(false),hydrated=useRef<string|null>(null);
 const timedPlayer=useRef<HTMLVideoElement>(null);
 const [sourcePosition,setSourcePosition]=useState(0),[sourceSeek,setSourceSeek]=useState('');
 const [speedOverride,setSpeedOverride]=useState<number|null>(null);
 const [dialogueDraft,setDialogueDraft]=useState(''),[timedDraft,setTimedDraft]=useState('');
 const [analysis,setAnalysis]=useState<AnalysisState|null>(null),[visualMode,setVisualMode]=useState(false);
 const [clipboardStatus,setClipboardStatus]=useState(''),[copyFallback,setCopyFallback]=useState('');
 const timed=state?.result?.policy==='source-dialogue-timing-v1'&&state.result.scriptRevision===state.script?.revision;
 const load=useCallback(async()=>{if(reading.current)return;reading.current=true;try{const [s,c]=await Promise.all([requestLocalJson<State>(base,AbortSignal.timeout(20000)),requestLocalJson<CutState>(cutsBase,AbortSignal.timeout(20000))]);if(mounted.current){setState(s);setCuts(c);setPollError('');}}catch(e){if(mounted.current)setPollError(localErrorMessage(e));}finally{reading.current=false;}},[base,cutsBase]);
 const capabilities=useCallback(async(includeVisual:boolean)=>{try{const c=await requestLocalJson<{models:string[];voices:{id:string;name:string}[]}>('/api/script-editing/capabilities'+(includeVisual?'':'?dialogue=1'),AbortSignal.timeout(35000));if(mounted.current){setModels(c.models);setVoices(c.voices);setModel(m=>c.models.includes(m)?m:c.models[0]??'');}}catch(e){if(mounted.current)setError(localErrorMessage(e));}},[]);
 useEffect(()=>{mounted.current=active;if(!active)return;void load();const timer=setInterval(()=>void load(),2500);return()=>{mounted.current=false;clearInterval(timer);};},[active,load]);
 useEffect(()=>{if(active&&(step===6||step===5&&visualMode))void capabilities(visualMode);},[active,step,visualMode,capabilities]);
 useEffect(()=>{if(!dirty&&state?.script&&hydrated.current!==state.script.revision){hydrated.current=state.script.revision;setUnits(state.script.units);const content=state.script.text;setRaw(content);setOrganizedRaw(content);}},[state?.script?.revision,dirty]);
 useEffect(()=>{if(!dirty)return;const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue='';};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[dirty]);
 const options=state?.narration?.options;
 const savedVoice=options&&('voice' in options?options.voice:options.max===options.rex?options.max:undefined);
 const chosenVoice=voices.find(item=>item.id===(voice||savedVoice))?.id??voices[0]?.id??'';
 const isDaniela=chosenVoice.split('~')[0]==='es_AR-daniela-high';
 const voiceSpeed=speedOverride??(isDaniela ? 0.88 : 1);
 const running=state?.job.status==='running'||cuts?.job.status==='running',blocked=busy||running,script=state?.script,result=state?.result,reviewed=!!result?.reviewed&&!state?.stale&&!cuts?.stale&&cuts?.plan?.scriptRevision===script?.revision&&(!result.reviewedCutRevision||result.reviewedCutRevision===cuts?.plan?.revision);
 const count=analysis?.result?.transcript.length??0;
 const transcriptReady=count>0&&analysis?.job.status!=='running';
 const analysisReady=!!analysis?.result&&analysis.job.status!=='running';
 const changedUnits=state?.changedUnits??[];
 const availableSteps=[true,true,transcriptReady,analysisReady||!!timed,!!(timed||visualMode&&script),reviewed];
 function goStep(next:number){
  setStep(next);setClipboardStatus('');setCopyFallback('');
  requestAnimationFrame(()=>{
   const heading=container.current?.querySelector<HTMLElement>(`[data-editing-step="${next}"] h2`);
   heading?.focus();
  });
 }
 const chapter={from:Number(chapterFrom),to:Number(chapterTo)};
 const approvedChapter=reviewed?cuts?.plan?.chapter:undefined;
 const chapterSuffix=approvedChapter?`-bloques-${approvedChapter.from}-a-${approvedChapter.to}`:'';
 const chapterReady=Number.isInteger(chapter.from)&&Number.isInteger(chapter.to)&&chapter.from>=1&&chapter.to>=chapter.from&&chapter.to<=(script?.units.length??0)&&!!script?.units.slice(chapter.from-1,chapter.to).every(unit=>result?.matches.some(match=>match.unitId===unit.id&&!changedUnits.includes(unit.id)));
 useEffect(()=>{if(!running||!active)return;const timer=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(timer);},[running,active]);
 useEffect(()=>{container.current?.querySelectorAll<HTMLMediaElement>('audio,video').forEach(media=>{if(!active||Number(media.closest('[data-editing-step]')?.getAttribute('data-editing-step'))!==step)media.pause();});},[active,step]);
 function seek(seconds:number){goStep(2);requestAnimationFrame(()=>{if(sourcePlayer.current){const details=sourcePlayer.current.closest('details');if(details)details.open=true;sourcePlayer.current.currentTime=seconds;sourcePlayer.current.scrollIntoView({block:'center',behavior:'smooth'});}});}
 async function action(path:string,body:unknown,timeout=20000){setBusy(true);setError('');try{await requestLocalJson(path,AbortSignal.timeout(timeout),body);await load();return true;}catch(e){setError(localErrorMessage(e));return false;}finally{setBusy(false);}}
 async function exportDialogues(format:'copy'|'text'|'json'|'script'){
  setBusy(true);setError('');setClipboardStatus('');setCopyFallback('');
  try{
   const data=await requestLocalJson<DialogueExchange>(base+'/dialogues'+(format==='script'?'?includeEmpty=1':''),AbortSignal.timeout(format==='script'?180000:20000));
   const json=JSON.stringify(data,null,2);
   if(format==='json'){downloadText('dialogos-originales.json',json);return;}
   if(format==='text'){
    const lines=data.dialogues.map(row=>`[${row.id}] ${clock(row.start)}–${clock(row.end)} | ${row.speaker??'Personaje por confirmar'} | ${row.text}`).join('\n');
    downloadText('dialogos-con-tiempos.txt',lines);return;
   }
   if(format==='script'&&!data.movieFingerprint)throw Error('La app no pudo comprobar la película actual. Vuelve a preparar sus tiempos.');
   const text=format==='script'?narrationPrompt(project.name,project.duration,data.revision,data.dialogues,data.movieFingerprint!):
    `Película: ${project.name}
Identifica quién habla en cada diálogo. Devuelve el mismo objeto JSON con revision y dialogues. Conserva los IDs, tiempos, textos y el orden. Añade el personaje en speaker, o deja null si no se puede confirmar.

{"revision":"${data.revision}","dialogues":[\n${data.dialogues.map(row=>JSON.stringify(row)).join(',\n')}\n]}`;
   try{
    await navigator.clipboard.writeText(text);
    setClipboardStatus('Copiado. Pega el contenido en tu conversación con la IA.');
   }catch{
    setCopyFallback(text);
    setClipboardStatus('Selecciona y copia el texto que aparece abajo.');
   }
  }catch(error){setError(localErrorMessage(error));}finally{setBusy(false);}
 }
 async function importDialogues(){
  try{
   if(await action(base+'/dialogues',parsePastedJson(dialogueDraft))){setDialogueDraft('');goStep(4);}
  }catch{setError('Pega solo el JSON de los diálogos, sin explicaciones ni marcas de código.');}
 }
 async function importTimed(){
  try{
   const parsed=parsePastedJson(timedDraft);
   const body=Array.isArray(parsed)?{dialogueRevision:state?.dialogueRevision??undefined,blocks:parsed}:parsed;
   if(await action(base+'/timed-montage',body,180000)){
    setVisualMode(false);goStep(5);
   }
  }catch{setError('Pega el JSON final del guion con sus cortes.');}
 }
 function restoreTimedDraft(){
  if(!result?.timedMedia||!script)return;
  const blocks=script.units.flatMap(unit=>{
   const match=result.matches.find(item=>item.unitId===unit.id);
   if(!match)return [];
   return [{
    ...(match.verification==='dialogue'?{first:match.reference?.first,last:match.reference?.last}:
       {timeBasis:match.reference?'dialogue-estimate':'confirmed'}),
    sourceStart:match.start,sourceEnd:match.end,required:match.required,
    ...(match.sourceAudio===undefined?{text:unit.text}:{audio:'original'}),
    transition:match.transition??'cut'
   }];
  });
  setTimedDraft(JSON.stringify({dialogueRevision:result.dialogueRevision,movieFingerprint:result.timedMedia,blocks},null,2));
 }
 function downloadScript(){
  if(!script)return;
  const blocks=script.units.map(unit=>{
   const clip=result?.matches.find(match=>match.unitId===unit.id);
   return clip?.sourceAudio!==undefined?`[Audio original ${clip.start.toFixed(3)}–${clip.end.toFixed(3)} s] ${unit.text}`:unit.text;
  });
  downloadText('guion.txt',blocks.join('\n\n'));
 }
 function analyze(){setOrganizedRaw(raw);const parsed=parseEditingText(raw);setUnits(parsed);setDirty(true);setError('');}
 async function save(){if(await action(base+'/script',{text:units.map(u=>u.text).join('\n\n'),units})){setDirty(false);}}
 const valid=raw===organizedRaw&&units.length>0&&units.length<=480&&units.every(u=>u.text.trim()&&u.text.length<=4000&&u.visualQuery.trim()&&u.visualQuery.length<=400);
 return <article ref={container} className="cuts-workspace" onPlayCapture={event=>{const target=event.target;if(!(target instanceof HTMLMediaElement))return;if(!active){target.pause();return;}container.current?.querySelectorAll<HTMLMediaElement>('audio,video').forEach(media=>{if(media!==target)media.pause();});}}><header className="cuts-heading"><button className="text-button" disabled={dirty||blocked} onClick={onClose}><ArrowLeft size={16}/>Mis películas</button><span>MONTAJE A PARTIR DEL GUION</span><h1>{project.name}</h1><p>Confirma los momentos clave y pega tu narración con los cortes y el audio que elegiste.</p>{(timed||visualMode)&&<div className="cuts-stats"><span><strong>{script?.units.length??0}</strong>Bloques del guion</span><span><strong>{state?.stale?0:(result?.matches.length??0)-changedUnits.length}</strong>{timed?'Con corte asignado':'Con imagen comprobada'}</span><span><strong>{state?.stale?script?.units.length??0:(result?.pending.length??0)+changedUnits.length}</strong>Pendientes</span></div>}</header><nav className="cuts-steps" aria-label="Montaje por guion">{steps.map((label,i)=><button key={label} className={step===i+1?'selected':''} aria-current={step===i+1?'step':undefined} disabled={!availableSteps[i]} onClick={()=>goStep(i+1)}><span>{i+1}</span>{label}</button>)}</nav>
 {(error||pollError)&&<p className="error" role="alert">{error||pollError}</p>}{dirty&&<p className="workflow-notice">Guarda los cambios del guion antes de buscar o exportar.</p>}{state?.stale&&(visualMode||timed)&&step>=5&&<p className="error">Cambió el guion o la película: busca de nuevo. El índice compatible se conserva.</p>}{(running||(step>=5&&(timed||visualMode)&&state?.job.message&&(!state.stale||state.job.status!=='completed')))&&<div className="workflow-notice" role="status"><p>{state?.job.status==='running'?state.job.message:cuts?.job.status==='running'?cuts.job.message:state?.job.message}</p>{running&&<progress max={100} value={state?.job.status==='running'?state.job.progress:cuts?.job.progress??0}/>} {state?.job.status==='running'&&state.job.operationStartedAt&&<p>Tiempo en esta operación: {Math.max(0,Math.floor((now-Date.parse(state.job.operationStartedAt))/1000))} s. El modelo no informa un porcentaje dentro de cada lectura.</p>} {state?.job.current&&<p>{state.job.status==='running'?'Buscando':'Última búsqueda'}: {state.job.current.query}</p>}{running&&<button className="secondary" disabled={busy} onClick={()=>void action(state?.job.status==='running'?base+'/cancel':cutsBase+'/cancel',{})}>Cancelar tarea</button>}</div>}
 <section className="cuts-card" data-editing-step="1" hidden={step!==1}><h2 tabIndex={-1}>Película cargada</h2><p>{project.originalName}</p><div className="story-controls"><button className="secondary" disabled={blocked||dirty} onClick={onClose}>Insertar otra película</button><button className="primary" onClick={()=>goStep(2)}>Extraer y copiar diálogos</button></div><details className="technical-drawer" open={dirty||undefined}><summary>Modo anterior · guion libre con búsqueda visual</summary><div className="cuts-section-title"><FileText/><div><h2>Pega el guion que quieres narrar</h2><p>Separa sus bloques con una línea en blanco. Todo el texto lo narra un solo personaje.</p></div></div><label>Guion completo<textarea rows={12} disabled={blocked} value={raw} placeholder={'El protagonista abre la puerta y encuentra una habitación vacía.\n\nEn la mesa queda una fotografía. Es la única pista que tiene.'} onChange={e=>{setRaw(e.target.value);setDirty(true);}}/></label><button className="secondary" disabled={blocked||!raw.trim()} onClick={analyze}>Organizar frases y revisar búsquedas</button><p className="hint">Al organizar se conservan las palabras narradas y se respetan las oraciones completas. Para un bloque largo, escribe una búsqueda visual breve y concreta. Revisa qué imagen se buscará en cada bloque. Las búsquedas breves y concretas funcionan mejor; no se inventa una imagen para un chiste abstracto.</p><div className="cuts-list">{units.map((u,i)=><details key={u.id}><summary><strong>Bloque {i+1}</strong><span>{u.text.slice(0,80)}</span></summary><p>{u.text}</p><label>Imagen que debe verse<input maxLength={400} disabled={blocked} value={u.visualQuery} onChange={e=>{setUnits(old=>old.map(row=>row.id===u.id?{...row,visualQuery:e.target.value}:row));setDirty(true);}}/></label><p className="hint">Ejemplo: «un hombre abre una puerta». Esta indicación solo define la imagen; no cambia lo que se narrará.</p></details>)}</div><div className="story-controls"><button className="primary" disabled={blocked||!dirty||!valid} onClick={()=>void save()}>Guardar guion y búsquedas</button><button className="secondary" disabled={!script||dirty} onClick={()=>{setVisualMode(true);goStep(5);}}>Abrir búsqueda visual anterior</button></div></details></section>
 <section className="cuts-card" data-editing-step="2" hidden={step!==2}>
  <h2 tabIndex={-1}>Extraer y copiar diálogos</h2>
  <p>Elige la pista hablada de la película. Cuando termine la extracción, copia los diálogos con sus tiempos para pegarlos en la IA que usas.</p>
  <button className="secondary" disabled={blocked} onClick={onConfigure}>Preparar el transcriptor</button>
  {transcriptReady&&<div className="dialogue-handoff">
   <p role="status"><strong>{count} diálogos con tiempos listos.</strong></p>
   <div className="story-controls">
    <button className="primary" disabled={blocked} onClick={()=>void exportDialogues('copy')}>Copiar los diálogos para la IA</button>
    <button className="secondary" disabled={blocked} onClick={()=>void exportDialogues('text')}>Descargar texto con horas</button>
    <button className="secondary" disabled={blocked} onClick={()=>void exportDialogues('json')}>Descargar JSON</button>
   </div>
   <button className="secondary" onClick={()=>goStep(3)}>Continuar a pegar diálogos con personajes</button>
  </div>}
  {analysisReady&&<button className="secondary" disabled={blocked} onClick={()=>goStep(4)}>{transcriptReady?'Ir a los momentos y la narración':'Continuar con cortes por tiempo'}</button>}
  {step===2&&clipboardStatus&&<p role="status">{clipboardStatus}</p>}
  {step===2&&copyFallback&&<label>Texto para la IA<textarea rows={8} readOnly value={copyFallback} onFocus={event=>event.target.select()}/></label>}
  <AnalysisPanel project={project} active={active&&step===2} showExchange={false} dialogueFirst onStateChange={setAnalysis} onSeek={seek} onConfigure={onConfigure}/>
  <details><summary>Ver película para confirmar quién habla</summary>
   <video ref={sourcePlayer} controls preload="metadata" src={'/api/projects/'+project.id+'/media'}/>
  </details>
 </section>
 <section className="cuts-card" data-editing-step="3" hidden={step!==3}>
  <h2 tabIndex={-1}>Pegar diálogos con personajes</h2>
  <p>Pega la respuesta de la IA. La app comprueba que se conservaron los diálogos originales, sus IDs y sus tiempos.</p>
  <label>Diálogos con personajes (JSON)<textarea rows={8} disabled={blocked} value={dialogueDraft} onChange={event=>setDialogueDraft(event.target.value)}/></label>
  <button className="primary" disabled={blocked||!dialogueDraft.trim()} onClick={()=>void importDialogues()}>Guardar personajes y continuar</button>
  {state?.dialogueRevision&&<button className="secondary" onClick={()=>goStep(4)}>Usar los personajes guardados</button>}
 </section>
 <section className="cuts-card" data-editing-step="4" hidden={step!==4}>
  <h2 tabIndex={-1}>Pegar narración y cortes</h2>
  <p>Pide primero los momentos importantes. Usa el reproductor para confirmar sus segundos y dáselos a tu IA. Después pega aquí el guion final con la huella de esta copia y las instrucciones de cada corte.</p>
  <button className="secondary" disabled={blocked} onClick={()=>void exportDialogues('script')}>Copiar instrucciones y tiempos para mi IA</button>
  {step===4&&clipboardStatus&&<p role="status">{clipboardStatus}</p>}
  {step===4&&copyFallback&&<label>Texto para la IA<textarea rows={8} readOnly value={copyFallback} onFocus={event=>event.target.select()}/></label>}
  <details><summary>Ver la película para confirmar los tiempos</summary>
   <video ref={timedPlayer} controls preload="metadata" src={'/api/projects/'+project.id+'/media'}
    onTimeUpdate={event=>setSourcePosition(event.currentTarget.currentTime)}/>
   <output aria-label="Tiempo exacto en la película">{clock(sourcePosition)}</output>
   <div className="story-controls">
    <label>Ir a un tiempo de la película<input value={sourceSeek} placeholder="00:16:29.000" onChange={event=>setSourceSeek(event.target.value)}/></label>
    <button className="secondary" onClick={()=>{
     const value=sourceSeek.trim().replace(',','.');
     if(!/^(?:\d+:)?(?:\d+:)?\d+(?:\.\d+)?$/.test(value)){
      setError('Escribe un tiempo como 00:16:29.000 o un número de segundos.');return;
     }
     const seconds=value.split(':').reduce((total,part)=>total*60+Number(part),0);
     if(seconds>project.duration){setError('Ese tiempo queda después del final de la película.');return;}
     if(timedPlayer.current){timedPlayer.current.currentTime=seconds;setSourcePosition(seconds);setError('');}
    }}>Ir al tiempo</button>
   </div>
  </details>
  {result?.timedMedia&&!timedDraft&&<button className="secondary" disabled={blocked} onClick={restoreTimedDraft}>Cargar el guion con sus cortes guardados</button>}
  {changedUnits.length>0&&<p className="workflow-notice">Cambió el diálogo de los bloques {changedUnits.map(id=>id.replace('unit-','')).join(', ')}. Copia las instrucciones actuales y comprueba esos cortes antes de pegar el guion actualizado.</p>}
  <label>Narración y cortes (JSON)<textarea rows={8} disabled={blocked} value={timedDraft} onChange={event=>setTimedDraft(event.target.value)}/></label>
  <details><summary>Ejemplo de corte con un momento imprescindible y otro con audio original</summary>
   <pre>{JSON.stringify(timedNarrationExample,null,2)}</pre>
  </details>
  <button className="primary" disabled={blocked||dirty||!timedDraft.trim()} onClick={()=>void importTimed()}>Preparar cortes del guion</button>

 </section>
 <section className="cuts-card" data-editing-step="5" hidden={step!==5}><div className="cuts-section-title"><Scissors/><div><h2 tabIndex={-1}>{timed?'Cortes del guion':'Análisis del guion completo'}</h2><p>{timed?'Revisa los intervalos elegidos por diálogo o por tiempo. Después de generar la voz podrás comprobar los segundos que entran en el montaje.':'Revisa en orden el resultado de la búsqueda visual.'}</p></div></div>{!timed&&<><fieldset className="cuts-options" disabled={blocked||dirty}><label>Verificador visual<select value={model} onChange={e=>setModel(e.target.value)}><option value="">Prepara el modelo local</option>{models.map(m=><option key={m}>{m}</option>)}</select></label></fieldset><button className="primary" disabled={blocked||dirty||!script||!model} onClick={()=>void action(base+'/search',{revision:script!.revision,model})}>{result?'Retomar / actualizar búsqueda':'Analizar el guion completo'}</button><button className="secondary" disabled={blocked} onClick={onConfigure}>Preparar o reparar la búsqueda</button><p className="hint">{result&&!state?.stale?'Intervalo analizado: '+time(result.start)+'–'+time(result.end)+' de la película. ':'La app determina el intervalo a partir de la película preparada. '}La búsqueda amplía automáticamente la comprobación hasta 64 escenas candidatas por bloque. El avance queda guardado para que puedas retomar si cierras la app. Al final, revisa las imágenes junto con el guion.</p></>}{script?.units.map((u,i)=>{const m=result?.matches.find(m=>m.unitId===u.id),pending=result?.pending.find(p=>p.unitId===u.id);
 const previous=i>0?result?.matches.find(match=>match.unitId===script.units[i-1].id):undefined;
 const backwards=m&&previous&&m.start<previous.start;
 const overlaps=m&&previous&&m.start<previous.end&&m.end>previous.start;
return <details className="cuts-card" key={u.id}><summary>{i+1}. {u.text.slice(0,90)} · {m?(timed?'Corte asignado':'Imagen comprobada'):'Pendiente'}</summary><p><strong>{m?.sourceAudio===undefined?'Narración:':'Escena con audio original:'}</strong> {u.text}</p>{!timed&&<p><strong>Buscar:</strong> {u.visualQuery}</p>}{m?<>{!timed&&<div className="editing-frames">{[0,1,2].map(frame=><img key={frame} loading="lazy" src={base+'/frame/'+u.id+'/'+frame} alt={'Fotograma '+(frame+1)+' del corte '+(i+1)}/>)}</div>}<video controls muted={m.sourceAudio===undefined} preload="none" src={`/api/projects/${project.id}/media#t=${m.start},${m.end}`} onTimeUpdate={e=>{if(e.currentTarget.currentTime>=m.end)e.currentTarget.pause();}}/><p>{clock(m.start)}–{clock(m.end)} · {m.reason}</p>
 {m.required&&<p>Momento imprescindible {clock(m.required.start)}–{clock(m.required.end)}</p>}
 {changedUnits.includes(u.id)&&<p className="workflow-notice">Cambió el diálogo de este bloque. Actualiza su referencia en el guion.</p>}
 {(backwards||overlaps)&&<p className="hint">{backwards?'Este corte vuelve atrás en la película. ':''}{overlaps?'Comparte parte del metraje del corte anterior.':''}</p>}</>:<p>{pending?.reason??'Todavía no se ha comprobado una imagen para este bloque.'}</p>}<button className="secondary" disabled={blocked} onClick={()=>goStep(timed?4:1)}>{timed?'Volver a diálogos y tiempos':'Revisar la búsqueda en el guion'}</button></details>;})}<div className="story-controls"><button className="secondary" disabled={blocked||dirty||state?.stale||!result||result.pending.length>0||changedUnits.length>0||result.matches.length!==script?.units.length||reviewed&&!cuts?.plan?.chapter} onClick={()=>void action(base+'/review',{revision:result!.revision})}>{timed?'He revisado los cortes del guion':'He revisado las imágenes y su relación con el guion'}</button><details className="technical-drawer"><summary>Exportar solo un capítulo</summary><p>Elige un intervalo de bloques con escenas comprobadas. El resto del guion queda disponible para continuar después.</p><fieldset className="cuts-options" disabled={blocked||dirty}><label>Desde el bloque<input type="number" min="1" max={script?.units.length} value={chapterFrom} onChange={e=>setChapterFrom(e.target.value)}/></label><label>Hasta el bloque<input type="number" min="1" max={script?.units.length} value={chapterTo} onChange={e=>setChapterTo(e.target.value)}/></label></fieldset><button className="secondary" disabled={blocked||dirty||state?.stale||!result||!chapterReady} onClick={()=>void action(base+'/review',{revision:result!.revision,chapter})}>He revisado las escenas de este capítulo</button></details>{approvedChapter&&<p>Capítulo revisado: bloques {approvedChapter.from} a {approvedChapter.to}.</p>}<button className="primary" disabled={blocked||!reviewed||dirty} onClick={()=>void action(cutsBase+'/render',{revision:cuts!.plan!.revision})}>Exportar cortes SIN audio original</button></div>{cuts?.result&&!cuts.resultStale&&cuts.plan?.scriptRevision===script?.revision&&<a className="primary" href={cutsBase+'/video/'+cuts.result.runId} download={`cortes-sin-audio${chapterSuffix}.mp4`}><Download size={16}/>Descargar cortes sin audio</a>}<button className="secondary" disabled={!reviewed||dirty} onClick={()=>goStep(6)}>Continuar a la voz</button></section>
 <section className="cuts-card" data-editing-step="6" hidden={step!==6}><div className="cuts-section-title"><Volume2/><div><h2 tabIndex={-1}>Ahora, la narración</h2><p>{cuts?.plan?.chapter?`Se narrarán los bloques ${cuts.plan.chapter.from} a ${cuts.plan.chapter.to}.`:'Se utiliza el guion guardado.'} El montaje final conserva el sonido de la película solo en los bloques marcados con audio original.</p></div></div><fieldset className="cuts-options" disabled={blocked}><label>Voz provisional<select value={chosenVoice} onChange={e=>{setVoice(e.target.value);setSpeedOverride(null);}}><option value="">Preparar voz</option>{voices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label><label>Velocidad de la voz · {Math.round(voiceSpeed*100)} %
 <input type="range" min=".75" max="1.3" step=".01" value={voiceSpeed} onChange={e=>setSpeedOverride(Number(e.target.value))}/>
 </label></fieldset>{isDaniela&&<p className="hint">Para Daniela, el ajuste inicial es 88 % para que hable más pausado. La velocidad nueva se aplica al generar otra narración.</p>}
 <div className="story-controls"><button className="primary" disabled={blocked||dirty||!reviewed||!chosenVoice} onClick={()=>void action(base+'/voice',{revision:script!.revision,voice:chosenVoice,speed:voiceSpeed})}>{state?.narration?'Generar otra narración con esta velocidad':'Generar narración provisional'}</button></div>{step===6&&script&&reviewed&&state?.narration?.timing&&
 <MountPreview key={`${project.id}/${cuts?.plan?.revision}/${state.narration.revision}`} base={base} revision={script.revision}
  chapterStart={approvedChapter?.from??1} projectId={project.id} blocked={blocked||dirty}
  cutsReady={!!cuts?.result&&!cuts.resultStale} defaultFull={!!timed}
  cutsStatus={cuts?.job.status==='failed'||cuts?.job.status==='interrupted'?cuts.job.message:undefined}
  prepareCuts={()=>action(cutsBase+'/render',{revision:cuts!.plan!.revision})} onAdjust={timed?()=>goStep(4):undefined} combine={body=>action(base+'/combine',body)}/>}
 {state?.narration&&<><p>{!state.narration.timing&&'Genera de nuevo la narración para obtener los tiempos de cada bloque. '}{savedVoice?'Narración guardada: '+(voices.find(v=>v.id===savedVoice)?.name??savedVoice)+(options&&'speed' in options?' · '+Math.round(options.speed*100)+' %':''):'Narración anterior. Genera los tiempos de la voz para crear un montaje nuevo.'}</p><audio key={state.narration.revision} controls src={base+'/media/voice'}/><a href={base+'/media/voice'} download={`narracion${chapterSuffix}.wav`}>Descargar narración</a></>}{script&&<div className="story-controls"><button className="secondary" onClick={downloadScript}>Descargar guion</button><button className="secondary" disabled={!state?.combined?.timeline||dirty||blocked} onClick={()=>downloadText('mapa-guion-cortes.json',JSON.stringify({version:3,units:'seconds',source:result?.source,scriptRevision:script.revision,reviewedChapter:approvedChapter,timeline:state?.combined?.timeline},null,2))}>Descargar mapa para la segunda app</button></div>}<p className="hint">El montaje alinea cada bloque con la narración provisional. Si un plano es demasiado corto, puede mantener su último fotograma dentro de ese bloque. En los bloques de audio original, la pista de narración deja una pausa.</p>{state?.combined&&<><video key={state.combined.revision} controls src={base+'/media/combined'}/><a className="primary" href={base+'/media/combined'} download={`montaje-con-narracion${chapterSuffix}.mp4`}><Download size={16}/>Descargar montaje con narración</a></>}</section>
 </article>;
}
