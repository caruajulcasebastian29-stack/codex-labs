import {presenterDelivery} from '../../shared/src/presenter-profiles';
import {useEffect,useRef,useState} from 'react';
import type {VoiceState,VoiceParagraph} from '../../server/src/voices';
import type {ComponentsState} from '../../shared/src/components';
import {NARRATION_STYLES,NARRATION_PREVIEW_TEXT,narrationStyle,type NarrationStyle} from '../../shared/src/narration';
import {NARRATOR_NAMES,type NarratorSpeaker} from '../../shared/src/duo';
import {VOICE_CATALOG,recommendedVoiceCast} from '../../shared/src/voice-catalog';

type Choice={id:string;name:string;language:string};
type Preview={previewId:string;duration:number;voice:string;delivery:NarrationStyle;text:string};
const time=(s:number)=>`${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
async function api(url:string,body?:unknown,timeout=45000){
 const response=await fetch(url,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
 if(!response.headers.get('content-type')?.includes('application/json'))throw Error('No se pudo conectar con el motor de narración. Abre Resumen Labs y vuelve a comprobar.');
 const result=await response.json();if(!response.ok)throw Error(result.error||'No se pudo completar la operación.');return result;
}
export function VoicePanel({projectId,active=true,onConfigure}:{projectId:string;active?:boolean;onConfigure?:()=>void}){
 const activeRef=useRef(active);activeRef.current=active;
 const base=`/api/projects/${projectId}/voice`,player=useRef<HTMLAudioElement>(null),hydrated=useRef(false),mounted=useRef(true),lastPreparation=useRef('');
 const [state,setState]=useState<VoiceState|null>(null),[voices,setVoices]=useState<Choice[]>([]),[ready,setReady]=useState(false);
 const [characterDirection,setCharacterDirection]=useState(true);
 const [cast,setCast]=useState<Record<NarratorSpeaker,string>>({gato:'',burro:''});
 const [voice,setVoice]=useState(''),[speed,setSpeed]=useState(.95),[delivery,setDelivery]=useState<NarrationStyle>('storyteller'),[overrides,setOverrides]=useState<Record<string,string>>({});
 const [message,setMessage]=useState('Comprobando voces locales…'),[error,setError]=useState(''),[connection,setConnection]=useState(''),[busy,setBusy]=useState(false),[page,setPage]=useState(0);
 const [previewVoice,setPreviewVoice]=useState('');
 const [previewText,setPreviewText]=useState(NARRATION_PREVIEW_TEXT.storyteller),[preview,setPreview]=useState<Preview|null>(null),[previewBusy,setPreviewBusy]=useState(false),[previewMessage,setPreviewMessage]=useState('');
 const [components,setComponents]=useState<ComponentsState|null>(null),[preparingRequest,setPreparingRequest]=useState(false);
 const previewCancelled=useRef(false),activeProject=useRef(projectId);activeProject.current=projectId;
 async function capabilities(){
  try{const data=await api('/api/voices/capabilities');if(!mounted.current)return;setVoices(data.voices);setReady(data.ready);setVoice(old=>data.voices.some((v:Choice)=>v.id===old)?old:recommendedVoiceCast(data.voices).gato);const recommended=recommendedVoiceCast(data.voices);setCast(old=>({gato:old.gato||recommended.gato,burro:old.burro||recommended.burro}));setMessage(data.message);}
  catch{if(mounted.current){setMessage('No se pudo comprobar el motor de voz.');setReady(false);}}
 }
 useEffect(()=>{
  mounted.current=true;hydrated.current=false;lastPreparation.current='';setPreviewVoice('');setPreview(null);setPreviewMessage('');setPreviewBusy(false);setError('');setPage(0);setState(null);setOverrides({});setCast({gato:'',burro:''});
  let alive=true,timer:ReturnType<typeof setTimeout>;
  async function poll(){
   if(!activeRef.current){if(alive)timer=setTimeout(()=>void poll(),3000);return;}
   const results=await Promise.allSettled([api(base),api('/api/components')]);
   if(!alive)return;
   const voiceResult=results[0],componentResult=results[1];
   if(voiceResult.status==='fulfilled'){
    const data=voiceResult.value;setState(data);setConnection('');
    if(data.result&&!hydrated.current){hydrated.current=true;setVoice(data.result.options.voice);setSpeed(data.result.options.speed);setDelivery(data.result.options.delivery||'storyteller');setCharacterDirection(data.result.options.characterDirection??false);setCast({gato:data.result.options.cast?.gato||'',burro:data.result.options.cast?.burro||''});const savedOverrides=new Map<string,string>(data.result.options.overrides.map((o:{segmentId:string;voice:string})=>[o.segmentId,o.voice]));setOverrides(Object.fromEntries(data.paragraphs.flatMap((p:VoiceParagraph)=>{const assigned=savedOverrides.get(p.id)||(p.parentId?savedOverrides.get(p.parentId):undefined);return assigned?[[p.id,assigned]]:[];})));}
   }else setConnection('No se pudo actualizar el audio. Comprueba la conexión con el motor.');
   if(componentResult.status==='fulfilled'){
    const data:ComponentsState=componentResult.value;setComponents(data);
    if(lastPreparation.current==='running'&&data.job.status!=='running')void capabilities();
    lastPreparation.current=data.job.status;
   }
   timer=setTimeout(()=>void poll(),3000);
  }
  void poll();return()=>{alive=false;mounted.current=false;clearTimeout(timer);};
 },[base]);
 useEffect(()=>{if(active){setState(null);void capabilities();}},[active,base]);
 const running=state?.job.status==='running',paragraphs=state?.paragraphs||[],pages=Math.max(1,Math.ceil(paragraphs.length/12)),current=Math.min(page,pages-1),result=state?.result;
 const preparing=components?.job.status==='running',locked=busy||running||previewBusy||preparing||preparingRequest;
 const installed=voices.some(v=>v.id===voice),usedSpeakers=(['gato','burro'] as const).filter(speaker=>paragraphs.some(p=>p.speaker===speaker));
 const sampleVoice=previewVoice||voice,sampleInstalled=voices.some(v=>v.id===sampleVoice);
 const missingCast=usedSpeakers.filter(speaker=>!voices.some(v=>v.id===cast[speaker])),duplicateCast=usedSpeakers.length===2&&!!cast.gato&&cast.gato===cast.burro;
 const castReady=!missingCast.length&&!duplicateCast,generalReady=!paragraphs.some(p=>!p.speaker)||installed;
 const castOptions=usedSpeakers.length?Object.fromEntries(usedSpeakers.filter(speaker=>cast[speaker]).map(speaker=>[speaker,cast[speaker]])):undefined;
 const activeOverrides=paragraphs.filter(p=>overrides[p.id]).map(p=>({segmentId:p.id,voice:overrides[p.id]}));
 const overridesReady=activeOverrides.every(item=>voices.some(v=>v.id===item.voice));
 const savedOverrides=result?Object.fromEntries(result.options.overrides.map(item=>[item.segmentId,item.voice])):{};
 const overridesChanged=!!result&&paragraphs.some(p=>(overrides[p.id]||'')!==(savedOverrides[p.id]||(p.parentId?savedOverrides[p.parentId]:'')||''));
 const changedSettings=!!result&&((result.options.characterDirection??false)!==characterDirection||result.options.voice!==voice||result.options.speed!==speed||(result.options.delivery||'storyteller')!==delivery||usedSpeakers.some(speaker=>(result.options.cast?.[speaker]||'')!==cast[speaker])||overridesChanged);
 function changeDelivery(value:NarrationStyle){setDelivery(value);setPreview(null);setPreviewText(old=>Object.values(NARRATION_PREVIEW_TEXT).includes(old)?NARRATION_PREVIEW_TEXT[value]:old);}
 async function action(cancel=false){
  setBusy(true);setError('');try{await api(base+(cancel?'/cancel':''),cancel?{}:{revision:state?.scriptRevision,voice:voice||cast[usedSpeakers[0]]||'',cast:castOptions,speed,delivery,characterDirection,overrides:activeOverrides});setState(await api(base));}
  catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function prepareVoice(model:string){
  setPreparingRequest(true);setError('');try{await api('/api/voices/prepare',{voice:model});setComponents(await api('/api/components'));lastPreparation.current='running';}
  catch(e){setError((e as Error).message);}finally{setPreparingRequest(false);}
 }
 async function makePreview(){
  const sampleProject=projectId;previewCancelled.current=false;setPreviewBusy(true);setError('');setPreview(null);setPreviewMessage('Preparando una muestra corta con la voz seleccionada…');
  try{const paragraph=paragraphs.find(p=>p.speaker&&cast[p.speaker]===sampleVoice),directed=presenterDelivery(paragraph?.speaker,paragraph?.intent,speed,delivery,characterDirection);const sample=await api(base+'/preview',{voice:sampleVoice,speed:directed.speed,delivery:directed.delivery,text:previewText.trim()},120000);if(mounted.current&&activeProject.current===sampleProject){setPreview(sample);setPreviewMessage('Muestra preparada. Escúchala y compara la claridad, las pausas y la pronunciación.');}}
  catch(e){if(mounted.current&&activeProject.current===sampleProject){if(!previewCancelled.current)setError((e as Error).message);setPreviewMessage(previewCancelled.current?'Muestra cancelada. Tu narración guardada se conserva.':'No se pudo preparar esta muestra. Tu narración guardada se conserva.');}}
  finally{if(mounted.current&&activeProject.current===sampleProject){setPreviewBusy(false);try{setState(await api(base));}catch{}}}
 }
 async function cancelPreview(){previewCancelled.current=true;try{await api(base+'/preview/cancel',{});}catch(e){setError((e as Error).message);}}
 function useParagraph(){const text=paragraphs[0]?.text||'';const short=text.slice(0,600);setPreviewText(text.length<=600?text:short.slice(0,Math.max(short.lastIndexOf('. ')+1,short.lastIndexOf(' '))));setPreview(null);}
 function useCastPreview(speaker:NarratorSpeaker){setPreviewVoice(cast[speaker]);const text=paragraphs.find(p=>p.speaker===speaker)?.text;if(text)setPreviewText(text.slice(0,600));setPreview(null);setPreviewMessage('Voz de '+NARRATOR_NAMES[speaker]+' seleccionada para la muestra.');}
 function seek(seconds:number){if(player.current){player.current.currentTime=seconds;void player.current.play().catch(()=>setError('Pulsa reproducir en el control de audio.'));}}
 const recommended=recommendedVoiceCast(voices);
 const voiceLabel=(v:Choice)=>{const known=VOICE_CATALOG.find(c=>v.id===c.id||v.id.startsWith(c.id+'~'));return known?known.name+' · '+known.language:v.name+' · '+v.language;};
 return <section className="story-panel voice-panel">
  <div className="eyebrow">ETAPA 06 · NARRACIÓN LOCAL</div><h2>Escucha cómo cuenta tu historia</h2>
  {!state&&<p role="status">Cargando el guion y las voces actuales…</p>}<p>Prueba una voz y un ritmo con un fragmento corto. Cuando te convenza, genera la narración completa; su duración se mide a partir del audio real.</p>
  <div className="workflow-current"><h3>Voces locales básicas</h3><p>Motor actual: Piper. Sus ajustes cambian ritmo y pausas; escucha una muestra para decidir si la interpretación te sirve.</p><p>Max: <strong>{voices.find(v=>v.id===recommended.gato)?voiceLabel(voices.find(v=>v.id===recommended.gato)!):'Davefx · falta preparar'}</strong><br/>Rex: <strong>{voices.find(v=>v.id===recommended.burro)?voiceLabel(voices.find(v=>v.id===recommended.burro)!):'Claude · español de México · falta preparar'}</strong></p>{(!recommended.gato||!recommended.burro)&&onConfigure&&<button className="primary" onClick={onConfigure}>Preparar las voces recomendadas</button>}<button className="secondary" disabled={locked||!recommended.gato||!recommended.burro} onClick={()=>{setCast(recommended);setPreview(null);}}>Usar las voces sugeridas</button><p className="muted">Las elecciones guardadas se conservan. No se cambia tu audio hasta que generes la narración.</p></div>{usedSpeakers.length>0&&<label><input type="checkbox" checked={characterDirection} disabled={locked} onChange={e=>setCharacterDirection(e.target.checked)}/>Ritmo de personajes: Rex más activo, Max más medido, pausas según la intención</label>}<p className="hint">La personalidad se conserva en el guion. Estos ajustes cambian ritmo y pausas; el timbre y la capacidad de actuar dependen de la voz elegida. Puedes preparar y comparar otras voces sin cambiar el texto ni los cortes.</p>
  <details className="voice-library"><summary>Añadir voces en español</summary>
   <p>Descarga solo las voces que quieras comparar. Permanecen en tu computadora; cada voz conserva su acento y su timbre.</p>
   <div className="voice-catalog">{VOICE_CATALOG.map(item=>{const available=voices.some(v=>v.id.startsWith(item.id+'~'));return <article key={item.id} className="voice-catalog-item"><strong>{item.name}</strong><span>{item.language}</span><p>{item.description}</p><button className="secondary" disabled={locked||!components?.supported} onClick={()=>void prepareVoice(item.id)}>{available?'Comprobar esta voz':'Preparar esta voz'}</button>{available&&<small>Disponible para escuchar</small>}</article>;})}</div>
   {components&&!components.supported&&<p className="muted">La preparación guiada de voces está disponible en Windows 10/11 de 64 bits. Las voces locales ya preparadas pueden utilizarse aquí.</p>}
   {preparing&&<div role="status"><p>{components.job.message}</p>{components.job.progress!==null&&<progress max={100} value={components.job.progress}/>}<button className="secondary" onClick={()=>void api('/api/components/cancel',{}).catch(e=>setError(e.message))}>Cancelar preparación</button></div>}
   {components?.job.component==='voice'&&!preparing&&<p role="status">{components.job.message}</p>}
  </details>
  <fieldset className="script-settings" disabled={locked}><legend>Voz y forma de contar</legend>
   {!usedSpeakers.length&&<label>Voz general<select value={voice} onChange={e=>{setVoice(e.target.value);setPreview(null);}}><option value="">Selecciona una voz instalada</option>{voices.map(v=><option value={v.id} key={v.id}>{voiceLabel(v)}{v.id===recommended.gato?' · sugerida para Max':v.id===recommended.burro?' · sugerida para Rex':''}</option>)}</select></label>}
   <label>Ritmo y pausas<select value={delivery} onChange={e=>changeDelivery(e.target.value as NarrationStyle)}>{NARRATION_STYLES.map(style=><option key={style.id} value={style.id}>{style.label}</option>)}</select></label>
   <label>Velocidad de narración<select value={speed} onChange={e=>{setSpeed(Number(e.target.value));setPreview(null);}}>{!([.85,.95,1,1.15,1.3].includes(speed))&&<option value={speed}>Guardada · {speed}×</option>}<option value={.85}>Pausada · 0.85×</option><option value={.95}>Conversación clara · 0.95×</option><option value={1}>Normal · 1×</option><option value={1.15}>Ágil · 1.15×</option><option value={1.3}>Rápida · 1.3×</option></select></label>
  </fieldset>
  {usedSpeakers.length>0&&<fieldset className="script-settings voice-cast" disabled={locked}><legend>Reparto de voces del guion</legend>{usedSpeakers.map(speaker=><label key={speaker}>Voz de {NARRATOR_NAMES[speaker]}<select value={cast[speaker]} onChange={e=>setCast({...cast,[speaker]:e.target.value})}><option value="">Asigna una voz instalada</option>{cast[speaker]&&!voices.some(v=>v.id===cast[speaker])&&<option value={cast[speaker]}>Voz guardada · no instalada</option>}{voices.map(v=><option value={v.id} key={v.id}>{voiceLabel(v)}{v.id===recommended.gato?' · sugerida para Max':v.id===recommended.burro?' · sugerida para Rex':''}</option>)}</select></label>)}<p className="cast-description">Asigna una voz local a cada personaje.{usedSpeakers.length===2?' El dúo necesita dos voces distintas.':''} Los nombres identifican los turnos del guion; las voces son las que elijas de tu biblioteca.</p></fieldset>}
  <p className="muted">Los perfiles de Piper ajustan el ritmo por frases y las pausas. No son controles de actuación emocional ni copian la voz del canal de referencia. Escucha la muestra antes de elegir.</p>
  <details className="voice-preview" open><summary>Probar antes de generar todo</summary>
   <label>Voz de la muestra<select value={previewVoice} disabled={locked} onChange={e=>{setPreviewVoice(e.target.value);setPreview(null);}}><option value="">Usar la voz general</option>{voices.map(v=><option value={v.id} key={v.id}>{voiceLabel(v)}{v.id===recommended.gato?' · sugerida para Max':v.id===recommended.burro?' · sugerida para Rex':''}</option>)}</select></label>
   <label>Texto de prueba (no se añade al guion)<textarea maxLength={600} rows={4} value={previewText} disabled={locked} onChange={e=>{setPreviewText(e.target.value);setPreview(null);}}/></label>
   <small>{previewText.length} / 600 caracteres. El ejemplo inicial es una historia ficticia para comparar voces.</small>
   {usedSpeakers.length>0&&<div className="story-controls">{usedSpeakers.map(speaker=><button className="secondary" key={speaker} disabled={locked||!voices.some(v=>v.id===cast[speaker])} onClick={()=>useCastPreview(speaker)}>Preparar muestra de {speaker==='gato'?'Max':'Rex'}</button>)}</div>}
   <div className="story-controls"><button className="primary" disabled={locked||!ready||!sampleInstalled||!previewText.trim()} onClick={()=>void makePreview()}>Escuchar muestra con esta voz</button><button className="secondary" disabled={locked||!paragraphs.length} onClick={useParagraph}>Probar con mi primer párrafo</button><button className="secondary" disabled={locked} onClick={()=>{setPreviewText(NARRATION_PREVIEW_TEXT[delivery]);setPreview(null);}}>Usar texto de ejemplo</button>{previewBusy&&<button className="secondary" onClick={()=>void cancelPreview()}>Cancelar muestra</button>}</div>
   {previewMessage&&<p role="status">{previewMessage}</p>}{preview&&<><p>{voices.find(v=>v.id===preview.voice)?.name||preview.voice} · {narrationStyle(preview.delivery).label} · {time(preview.duration)}</p><audio controls preload="metadata" key={preview.previewId} src={base+'/preview/'+preview.previewId} onError={()=>setError('No se pudo reproducir la muestra. Prepara otra muestra para escuchar.')}/></>}
  </details>
  {!state?.scriptReady&&<p className="hint">Para generar la narración completa, primero revisa el guion actualizado en la etapa anterior. Puedes comparar voces con las muestras mientras tanto.</p>}
  {paragraphs.length>0&&<details className="voice-overrides"><summary>Ajustar voz por fragmento ({paragraphs.length})</summary><p>Cada turno usa la voz asignada a su personaje; el texto manual usa la voz general. Puedes cambiar un fragmento concreto aquí.</p>{paragraphs.slice(current*12,current*12+12).map((p,i)=><div className="voice-paragraph" key={p.id}><p><strong>{current*12+i+1}. {p.speaker?NARRATOR_NAMES[p.speaker]+' · ':''}</strong>{p.kind==='comment'?'Comentario: ':p.kind==='sketch'?'Escena cómica: ':''}{p.text}</p><label>Voz de este fragmento<select disabled={locked} value={overrides[p.id]||''} onChange={e=>setOverrides({...overrides,[p.id]:e.target.value})}><option value="">{p.speaker?'Usar voz de '+NARRATOR_NAMES[p.speaker]:'Usar voz general'}</option>{voices.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label></div>)}<div className="story-controls"><button className="secondary" disabled={current===0} onClick={()=>setPage(current-1)}>Anteriores</button><span>{current+1} / {pages}</span><button className="secondary" disabled={current+1>=pages} onClick={()=>setPage(current+1)}>Siguientes</button></div></details>}
  {!!missingCast.length&&<p className="hint" role="status">Antes de generar todo, asigna una voz instalada a {missingCast.map(speaker=>NARRATOR_NAMES[speaker]).join(' y ')} en Reparto de voces. Puedes preparar más voces en «Añadir voces en español».</p>}
  {duplicateCast&&<p className="hint" role="status">Max y Rex necesitan voces distintas. Cambia una de las dos asignaciones para distinguir sus intervenciones.</p>}
  {!overridesReady&&<p className="hint">Hay un fragmento con una voz que ya no está instalada. Elige una disponible o vuelve a usar la voz de su personaje.</p>}
  <div className="story-controls"><button className="primary" disabled={locked||!ready||!generalReady||!castReady||!overridesReady||!state?.scriptReady} onClick={()=>void action()}>{result?'Actualizar narración completa':'Generar narración completa'}</button><button className="secondary" disabled={locked} onClick={()=>void capabilities()}>Comprobar voces</button>{running&&!previewBusy&&<button className="secondary" disabled={busy} onClick={()=>void action(true)}>Cancelar narración</button>}</div>
  {(error||connection)&&<p className="error" role="alert">{error||connection}</p>}{state&&['running','failed','cancelled','interrupted'].includes(state.job.status)&&<div role="status"><p>{state.job.message}</p>{running&&<progress value={state.job.progress} max={100}/>}</div>}
  {result&&state?.stale&&<p className="workflow-notice">El audio guardado pertenece a un guion anterior. Genera la narración actual para continuar.</p>}
  {result&&!state?.stale&&<>{changedSettings&&<p className="hint">Los ajustes elegidos todavía no están aplicados al audio guardado. Escucha una muestra o pulsa Actualizar narración completa para generar esa versión.</p>}<div className="script-summary"><strong>{state.stale?'Audio de una versión anterior':changedSettings?'Audio guardado con ajustes anteriores':'Narración generada'}</strong><span>Duración real: {time(result.duration)} · {result.segments.length} fragmentos</span><small>{result.reused} fragmentos reutilizados. Las pausas están incluidas.</small></div>{state.stale&&<p role="alert" className="error">El guion cambió. Actualiza este audio antes de montar el video.</p>}<audio ref={player} controls preload="metadata" key={result.runId} src={base+'/audio/'+result.runId} onError={()=>setError('No se pudo reproducir esta narración. Actualiza la vista.')}/><div className="story-controls"><a className="secondary" href={base+'/audio/'+result.runId} download="narracion.wav">Descargar audio WAV</a>{!state.stale&&<a className="secondary" href={base+'/subtitles'} download>Descargar tiempos SRT</a>}</div><p className="muted">El SRT marca cada turno o párrafo completo, no palabras individuales. Revisa después la correspondencia con las imágenes.</p><details><summary>Escuchar un turno o párrafo concreto</summary>{result.segments.map((s,i)=><button className="secondary voice-seek" key={s.id} onClick={()=>seek(s.start)}>{s.speaker?NARRATOR_NAMES[s.speaker]+' · turno '+(i+1):'Párrafo '+(i+1)} · {time(s.start)}–{time(s.end)}</button>)}</details></>}
 </section>;
}
