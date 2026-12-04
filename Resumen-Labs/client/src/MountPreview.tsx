import {useEffect,useState} from 'react';
import type {ScriptEditing} from '../../server/src/script-editing';
import {localErrorMessage,requestLocalJson} from './local-connection';
import {timestamp} from './narration-prompt';

type Preview=Awaited<ReturnType<ScriptEditing['previewMount']>>;
type Choice='cut'|'accept';
type Approval={revision:string;planToken:string;transitions:{boundary:number;choice:Choice}[]};
type Props={
 base:string;revision:string;projectId:string;chapterStart:number;blocked:boolean;cutsReady:boolean;
 combine:(approval:Approval)=>Promise<boolean>;onAdjust?:()=>void;
};

function FadeReview({url,label,disabled,choice,onChoose}:{url:string;label:string;disabled:boolean;choice?:Choice;onChoose:(choice:Choice)=>void}){
 const [sample,setSample]=useState(''),[played,setPlayed]=useState(false),[requested,setRequested]=useState(0),[error,setError]=useState('');
 useEffect(()=>{
  if(!requested)return;
  setError('');
  const controller=new AbortController();
  let objectUrl='';
  const load=async()=>{
   try{
    const response=await fetch(url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(65000)])});
    if(!response.ok)throw Error((await response.json()).error);
    const video=await response.blob();
    if(controller.signal.aborted)return;
    objectUrl=URL.createObjectURL(video);
    setSample(objectUrl);
   }catch(error){if(!controller.signal.aborted)setError(localErrorMessage(error));}
  };
  void load();
  return ()=>{controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[requested,url]);
 return <div className="technical-drawer">
  <p><strong>{label}</strong></p>
  <div className="story-controls">
   <button className="secondary" disabled={disabled} aria-pressed={choice==='cut'} onClick={()=>onChoose('cut')}>Usar corte directo</button>
   <button className="secondary" disabled={disabled||requested>0&&!error} onClick={()=>setRequested(count=>count+1)}>{error?'Volver a cargar el fundido':'Ver este fundido'}</button>
  </div>
  {requested>0&&!sample&&!error&&<p role="status">Preparando el empalme…</p>}
  {error&&<p className="error" role="alert">{error}</p>}
  {sample&&<>
   <video controls src={sample} onEnded={()=>setPlayed(true)}/>
   <button className="secondary" disabled={disabled||!played} aria-pressed={choice==='accept'} onClick={()=>onChoose('accept')}>Conservar este fundido</button>
  </>}
  {choice&&<p role="status">{choice==='cut'?'Se usará un corte directo.':'Fundido revisado y aceptado.'}</p>}
 </div>;
}

export function MountPreview({base,revision,projectId,chapterStart,blocked,cutsReady,combine,onAdjust}:Props){
 const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[loading,setLoading]=useState(false);
 const [choices,setChoices]=useState<Record<number,Choice>>({});
 async function load(){
  setLoading(true);setError('');
  try{
   const next=await requestLocalJson<Preview>(base+'/preview',AbortSignal.timeout(30000),{revision});
   if(next.token!==preview?.token)setChoices({});
   setPreview(next);
  }catch(error){setError(localErrorMessage(error));setPreview(null);}
  finally{setLoading(false);}
 }
 const blocks=preview?.blocks??[];
 const conflicts=[...new Set(blocks.flatMap(block=>block.affected.map(item=>item.boundary)))].sort((a,b)=>a-b);
 const hasIssues=blocks.some(block=>block.issue);
 const range=(value:{start:number;end:number})=>timestamp(value.start)+'–'+timestamp(value.end);
 const trimmed=(block:Preview['blocks'][number])=>Math.max(0,block.requested.end-block.requested.start-(block.source.end-block.source.start));
 return <div className="dialogue-handoff">
  <h3>Revisar el montaje con la voz</h3>
  <button className="secondary" disabled={blocked||loading} onClick={()=>void load()}>{preview?'Actualizar vista previa':'Ver los segundos que saldrán'}</button>
  {loading&&<p role="status">Calculando los cortes con la duración real de la voz…</p>}
  {error&&<p className="error" role="alert">{error}</p>}
  {preview&&<>
   {hasIssues&&<>
    <p className="error" role="alert">Hay momentos imprescindibles que no caben. Corrige esos bloques antes de unir el video.</p>
    {onAdjust&&<button className="secondary" disabled={blocked} onClick={onAdjust}>Volver al guion y ajustar los cortes</button>}
   </>}
   <div className="cuts-list">{blocks.map((block,i)=><details key={block.unitId}>
    <summary>Bloque {chapterStart+i} · {block.issue?'Requiere ajuste':range(block.source)}</summary>
    <p>{block.text}</p>
    <p>Pedido {range(block.requested)}. {block.issue?'No se exportará este bloque.':`Se verá ${range(block.source)}. En el montaje ${range(block.output)}.`}</p>
    {block.required&&<p>Imprescindible {range(block.required)}.</p>}
    {block.issue?<p className="error">{block.issue}</p>:<>
     <p>{trimmed(block).toFixed(2)} s del tramo pedido quedan fuera. {block.speed!==1&&`Velocidad ${block.speed.toFixed(2)}×. `}{block.holdSeconds>0.01&&`Último fotograma detenido ${block.holdSeconds.toFixed(2)} s.`}</p>
     <video controls muted={block.audio!=='original'} preload="none" src={`/api/projects/${projectId}/media#t=${block.source.start},${block.source.end}`}
      aria-label={`Tramo original del bloque ${chapterStart+i}`} onTimeUpdate={e=>{if(e.currentTarget.currentTime>=block.source.end)e.currentTarget.pause();}}/>
    </>}
   </details>)}</div>
   {blocks.some(block=>!block.issue&&trimmed(block)>0.04)&&<details>
    <summary>Ver los tramos que quedan fuera</summary>
    <ul>{blocks.map((block,i)=>({block,i})).filter(({block})=>!block.issue&&trimmed(block)>0.04)
     .sort((a,b)=>trimmed(b.block)-trimmed(a.block)).map(({block,i})=><li key={block.unitId}>
      Bloque {chapterStart+i} · {trimmed(block).toFixed(2)} s · {[
       block.source.start-block.requested.start>0.001?range({start:block.requested.start,end:block.source.start}):'',
       block.requested.end-block.source.end>0.001?range({start:block.source.end,end:block.requested.end}):''
      ].filter(Boolean).join(' y ')}
     </li>)}</ul>
   </details>}
   {conflicts.map(boundary=>{
    const impacted=blocks.flatMap((block,index)=>block.affected.filter(item=>item.boundary===boundary).map(item=>
     `bloque ${chapterStart+index}, ${item.moving} fotogramas en movimiento y ${item.held} detenidos`));
    const query=new URLSearchParams({revision,token:preview.token,boundary:String(boundary)});
    return <FadeReview key={preview.token+':'+boundary} url={base+'/transition-sample?'+query}
     label={`Fundido entre los bloques ${chapterStart+boundary-1} y ${chapterStart+boundary} · ${impacted.join(' · ')}`}
     disabled={blocked||!cutsReady} choice={choices[boundary]} onChoose={choice=>setChoices(old=>({...old,[boundary]:choice}))}/>;
   })}
   {!cutsReady&&<p className="hint">Exporta los cortes sin audio en el paso anterior para montar y reproducir empalmes.</p>}
   <button className="primary" disabled={blocked||loading||!cutsReady||hasIssues||conflicts.some(boundary=>!choices[boundary])}
    onClick={()=>void combine({revision,planToken:preview.token,transitions:conflicts.map(boundary=>({boundary,choice:choices[boundary]}))})}>
    Unir cortes y narración
   </button>
  </>}
 </div>;
}
