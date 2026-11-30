import type {ScriptResult} from '../../server/src/script';
import {useEffect,useId,useRef,useState} from 'react';

export function ScriptExchangePanel({projectId,mode,disabled=false,revision,dialogueCount=0,onImported,onDraftChange,onGoTo}:{projectId:string;mode:'export'|'import';disabled?:boolean;revision?:string|null;dialogueCount?:number;onImported?:(result:ScriptResult)=>void|Promise<void>;onDraftChange?:(dirty:boolean)=>void;onGoTo?:(step:3|4)=>void}){
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[loading,setLoading]=useState(false),[selectOnReady,setSelectOnReady]=useState(false);
 useEffect(()=>{if(mode==='import')onDraftChange?.(!!text.trim());},[mode,text,onDraftChange]);
 const fieldId=useId();
 const block=useRef<HTMLTextAreaElement>(null);
 const base=`/api/projects/${projectId}/script`;
 useEffect(()=>{
  if(mode!=='export')return;
  setText('');setMessage('');setError('');
  if(!revision||disabled){setLoading(false);return;}
  const controller=new AbortController();let active=true;setLoading(true);
  void (async()=>{
   try{
    const response=await fetch(base+'/exchange',{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)])});
    if(!response.ok)throw Error((await response.json()).error||'No se pudieron preparar los diálogos.');
    const full=await response.text();if(active)setText(full);
   }catch(e){if(active)setError((e as Error).message);}finally{if(active)setLoading(false);}
  })();
  return()=>{active=false;controller.abort();};
 },[base,mode,revision,disabled]);
 useEffect(()=>{if(selectOnReady&&!busy&&!loading&&!disabled){block.current?.focus();block.current?.select();setSelectOnReady(false);}},[selectOnReady,busy,loading,disabled]);
 function selectAll(){block.current?.focus();block.current?.select();setMessage('Todo el bloque está seleccionado. Pulsa Ctrl+C o ⌘C para copiarlo.');}
 async function copy(){
  setBusy(true);setError('');setMessage('');
  try{
   const response=await fetch(base+'/exchange',{signal:AbortSignal.timeout(35000)});if(!response.ok)throw Error((await response.json()).error||'No se pudieron preparar los diálogos.');
   const full=await response.text();setText(full);
   try{await navigator.clipboard.writeText(full);setMessage(`Copiado completo: ${full.length.toLocaleString()} caracteres. Incluye todos los diálogos, tiempos y personalidades.`);}
   catch{setSelectOnReady(true);setMessage('El navegador bloqueó la copia automática. El bloque completo está seleccionado: pulsa Ctrl+C o ⌘C, o descarga el TXT.');}
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 async function fileSelected(file?:File){
  if(!file)return;setError('');setMessage('');
  if(file.size>32*1024*1024){setError('El archivo supera 32 MB. No se ha recortado ni sustituido el texto.');return;}
  setBusy(true);try{setText(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()));}catch{setError('No se pudo leer el archivo como texto UTF-8.');}finally{setBusy(false);}
 }
 async function insert(){
  setBusy(true);setError('');setMessage('');
  try{
   if(new TextEncoder().encode(text).length>32*1024*1024)throw Error('El guion supera 32 MB. No se guardará parcialmente.');
   const response=await fetch(base+'/import',{method:'POST',headers:{'Content-Type':'text/plain; charset=utf-8'},body:text});const data=await response.json();
   if(!response.ok)throw Error(data.error||'No se pudo insertar el guion.');
   setText('');void onImported?.(data);
   setMessage(`Guion insertado completo: ${data.segments.length} escenas. El anterior queda en Historial. Revisa el texto y continúa con las voces.`);
  }catch(e){setError((e as Error).message);}finally{setBusy(false);}
 }
 return <fieldset id={(mode==='import'?'insertar-guion-':'dialogos-completos-')+projectId} className={'script-exchange '+(mode==='export'?'dialogue-export':'')} disabled={disabled||busy||loading} aria-busy={busy||loading}>
  <legend>{mode==='export'?'Todos los diálogos en un solo bloque':'Insertar el guion que trabajamos juntos'}</legend>
  {mode==='export'?<>
   <ol className="exchange-steps"><li><strong>1. Copia todo</strong>Diálogos, tiempos y guía de Max y Rex.</li><li><strong>2. Pégalo en tu IA</strong>Trabaja el guion en ChatGPT u otra IA.</li><li><strong>3. Trae el guion</strong>Pega la respuesta en «Insertar guion aquí».</li></ol>
   <p>Este bloque reúne todos los diálogos disponibles en el análisis y las instrucciones para que la IA cree el guion. En el paso 6, la app estudiará las imágenes de la película y buscará escenas para cada frase. Si ya tienes un guion insertado con estas fuentes, también se incluye para conservar tus réplicas. Puedes copiarlo de una vez, sin recorrer las páginas.</p>
   <div className="story-controls"><button className="primary" onClick={()=>void copy()}>{busy||loading?'Preparando el bloque completo…':'Copiar todos los diálogos y la guía'}</button><button className="secondary" disabled={!text} onClick={selectAll}>Seleccionar todo el bloque</button><a className="secondary" href={base+'/exchange'} download="dialogos-para-guion.txt" aria-disabled={disabled||loading||busy} onClick={e=>{if(disabled||loading||busy)e.preventDefault();}}>Descargar todo en TXT</a></div>
   <label htmlFor={fieldId}>Bloque completo para copiar y pegar en la IA</label><textarea ref={block} id={fieldId} rows={14} readOnly spellCheck={false} value={text} placeholder={disabled?'Analiza los diálogos de la película o importa sus subtítulos SRT para preparar el bloque completo.':loading?'Cargando todos los diálogos y la guía…':'Pulsa «Copiar todos los diálogos y la guía» para preparar el bloque completo.'}/>
   <p className="exchange-count" role="status">{text?`${dialogueCount.toLocaleString()} diálogos · ${text.length.toLocaleString()} caracteres · bloque completo sin paginación`:disabled?'Disponible cuando haya diálogos analizados o subtítulos importados.':loading?'Preparando todos los diálogos…':'El bloque todavía no se ha cargado.'}</p>
   <p className="hint">Se incluyen todos los diálogos del análisis, también los corregidos o importados. Si tu IA no acepta un mensaje tan largo, adjunta el TXT completo. No necesitas preparar el redactor local para este recorrido.</p>
   <a className="text-button" href={'#insertar-guion-'+projectId} onClick={onGoTo?e=>{e.preventDefault();onGoTo(4);}:undefined}>Ir a «Insertar guion aquí» →</a>
  </>:<>
   <p>¿Todavía necesitas el texto de la película? <a className="text-button" href={'#dialogos-completos-'+projectId} onClick={onGoTo?e=>{e.preventDefault();onGoTo(3);}:undefined}>Copiar todos los diálogos en un bloque →</a></p>
   <p>Pega aquí la respuesta completa del asistente o carga su archivo. Se recuperan los personajes, las réplicas, sus movimientos y las imágenes vinculadas a cada frase. Este camino no necesita generar el mapa ni usar el redactor local.</p>
   <label htmlFor={fieldId}>Insertar guion aquí</label><textarea id={fieldId} rows={12} value={text} onChange={e=>{setText(e.target.value);setMessage('');}} placeholder="Pega el guion completo que te devolvió el asistente"/>
   <label>Cargar guion desde un archivo<input type="file" accept=".txt,.json,text/plain,application/json" onChange={e=>{void fileSelected(e.target.files?.[0]);e.target.value='';}}/></label>
   <div className="story-controls"><button className="primary" disabled={!text.trim()} onClick={()=>void insert()}>{busy?'Comprobando el guion completo…':'Insertar guion completo'}</button><button type="button" className="text-button" disabled={!text||busy} onClick={()=>{setText('');setError('');setMessage('Campo limpio. El guion guardado no se ha borrado.');}}>Limpiar el campo</button><span>{text.length.toLocaleString()} caracteres</span></div>
   <p className="hint">El cuadro no recorta caracteres. Los archivos admiten hasta 32 MB; un exceso o una respuesta incompleta se rechaza sin perder el guion anterior. No se envía nada automáticamente a un servicio externo.</p>
  </>}
  {message&&<p role="status">{message}</p>}{error&&<p className="error" role="alert">{error}</p>}
 </fieldset>;
}
