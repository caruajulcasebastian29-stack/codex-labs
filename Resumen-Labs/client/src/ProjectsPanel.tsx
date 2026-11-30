import {requestLocalJson,localErrorMessage,isLocalConnectionError,LOCAL_CONNECTION_HELP} from './local-connection';
import {useEffect,useRef,useState} from 'react';
import {Upload,Film,FolderOpen,LoaderCircle,AlertCircle} from 'lucide-react';
import {ScriptEditingWorkspace as ProjectWorkflow} from './ScriptEditingWorkspace';
import type {MediaProject} from '../../shared/src/types';
const duration=(seconds:number)=>{const n=Math.round(seconds);return `${Math.floor(n/3600)?Math.floor(n/3600)+':':''}${String(Math.floor(n/60)%60).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;};
const bytes=(n:number)=>n>=1024**3?`${(n/1024**3).toFixed(2)} GB`:`${(n/1024**2).toFixed(1)} MB`;
export function ProjectsPanel({enabled,active=true,onConfigure=()=>{},onProjectOpenChange}:{enabled:boolean;active?:boolean;onConfigure?:()=>void;onProjectOpenChange?:(open:boolean)=>void}){
 const [projects,setProjects]=useState<MediaProject[]>([]),[selected,setSelected]=useState<MediaProject|null>(null),[error,setError]=useState(''),[connectionLost,setConnectionLost]=useState(false),[loading,setLoading]=useState(false),[phase,setPhase]=useState<'idle'|'upload'|'verify'>('idle'),[progress,setProgress]=useState(0),[filename,setFilename]=useState(''),[playError,setPlayError]=useState(false),[warning,setWarning]=useState('');
 const [newlyImported,setNewlyImported]=useState(false);
 useEffect(()=>{onProjectOpenChange?.(!!selected);},[selected?.id,onProjectOpenChange]);
 const input=useRef<HTMLInputElement>(null),xhr=useRef<XMLHttpRequest|null>(null);
 async function refresh(){
  setLoading(true);setError('');
  try{const data=await requestLocalJson<{projects:MediaProject[];skipped?:number}>('/api/projects',AbortSignal.timeout(10000));setProjects(data.projects);setConnectionLost(false);setWarning(data.skipped?'Hay proyectos dañados que no pudieron abrirse. Sus archivos se conservan en la carpeta de trabajo.':'');}
  catch(e){setError(localErrorMessage(e));setConnectionLost(isLocalConnectionError(e));}
  finally{setLoading(false);}
 }
 useEffect(()=>{void refresh();return()=>{xhr.current?.abort();};},[]);
 async function open(id:string){
  if(connectionLost)return;setError('');
  try{const project=await requestLocalJson<MediaProject>('/api/projects/'+encodeURIComponent(id),AbortSignal.timeout(10000));setSelected(project);setConnectionLost(false);setNewlyImported(false);setPlayError(false);}
  catch(e){setError(localErrorMessage(e));setConnectionLost(isLocalConnectionError(e));}
 }

 function upload(file?:File){
  if(!file||phase!=='idle')return;if(!file.size||file.size>32*1024**3){setError('Elige un video con contenido de hasta 32 GB.');return;}
  setError('');setFilename(file.name);setProgress(0);setPhase('upload');setSelected(null);
  const req=new XMLHttpRequest();xhr.current=req;req.open('POST','/api/projects/import');req.setRequestHeader('Content-Type','application/octet-stream');req.setRequestHeader('X-File-Name',encodeURIComponent(file.name));req.setRequestHeader('X-File-Size',String(file.size));req.timeout=2*60*60*1000;
  req.upload.onprogress=e=>{if(e.lengthComputable)setProgress(Math.min(100,Math.round(e.loaded/e.total*100)));};
  req.upload.onload=()=>{setProgress(100);setPhase('verify');};
  req.onload=()=>{setPhase('idle');xhr.current=null;try{const data=JSON.parse(req.responseText);if(req.status!==201)throw new Error(data.error||'No se pudo guardar la película.');setSelected(data);setNewlyImported(true);setPlayError(false);void refresh();}catch(e){setError((e as Error).message);}};
  req.onerror=()=>{setPhase('idle');xhr.current=null;setError('La conexión se interrumpió. Actualiza los proyectos antes de volver a intentarlo.');};
  req.ontimeout=()=>{setPhase('idle');xhr.current=null;setError('Se agotó el tiempo de transferencia. Actualiza los proyectos y vuelve a intentarlo.');};
  req.onabort=()=>{setPhase('idle');xhr.current=null;setError('Importación cancelada. El archivo original no se ha modificado.');};req.send(file);
 }
 return <section id="proyectos" className="projects-section">{!selected&&<><div className="section-heading"><div><div className="eyebrow">PASO 1 · TU PELÍCULA</div><h2>Películas y proyectos</h2></div><button className="secondary" disabled={loading||phase!=='idle'} onClick={()=>void refresh()}>{loading?'Actualizando…':connectionLost?'Reintentar conexión':'Actualizar proyectos'}</button></div><div className="upload-box"><div className="tool-icon"><Upload/></div><div><h3>Empieza con tu película</h3><p>Selecciona un archivo de tu equipo. Se copiará a la carpeta del motor y se comprobarán sus pistas.</p><span>MP4 · MKV · MOV · WebM y otros formatos · Hasta 32 GB</span></div><input ref={input} type="file" aria-label="Archivo de película" accept=".mp4,.m4v,.mov,.mkv,.webm,.avi,.ts,.ogg,.wmv,.mpg,.mpeg" hidden onChange={e=>{upload(e.target.files?.[0]);e.target.value='';}}/><button className="primary" disabled={connectionLost||!enabled||phase!=='idle'} onClick={()=>input.current?.click()}><Upload size={16}/>Seleccionar película</button></div>{!enabled&&<p className="hint">Conecta el motor y prepara sus herramientas para importar una película.</p>}{phase!=='idle'&&<div className="import-progress" role="status"><div><LoaderCircle className="spin" size={18}/><strong>{phase==='upload'?`Copiando película · ${progress}%`:'Comprobando video y pistas de audio…'}</strong></div><p>{filename}</p>{phase==='upload'?<progress max={100} value={progress}/>:<p>La copia terminó. La comprobación puede tardar hasta dos minutos.</p>}{phase==='upload'&&<button className="secondary" onClick={()=>xhr.current?.abort()}>Cancelar importación</button>}</div>}{error&&<div role="alert" className={connectionLost?'workflow-notice projects-connection':'error'}><AlertCircle size={18}/><div><p>{error}</p>{connectionLost&&<><p>{LOCAL_CONNECTION_HELP}</p><p>La lista actual se conserva. Usa «Reintentar conexión» y vuelve a abrir la película; esta comprobación no vuelve a importar el archivo.</p></>}</div></div>}{warning&&<p className="hint">{warning}</p>}
 </>}
 {selected&&<ProjectWorkflow key={selected.id} project={selected} newlyImported={newlyImported} active={active} onClose={()=>setSelected(null)} onConfigure={onConfigure}/>}
 {!selected&&<>
 <div className="project-list">{projects.map(p=><button className="project-row" key={p.id} disabled={connectionLost} onClick={()=>void open(p.id)}><span className="tool-icon"><Film/></span><span><strong>{p.name}</strong><small>{duration(p.duration)} · {p.resolution.width} × {p.resolution.height} · {bytes(p.sizeBytes)}</small></span><span className="project-date">{new Date(p.createdAt).toLocaleDateString('es')}</span><FolderOpen size={19}/></button>)}</div>{!error&&!loading&&!projects.length&&phase==='idle'&&<p className="empty-projects">Todavía no tienes proyectos. Tu primera película aparecerá aquí.</p>}</>}</section>;
}
