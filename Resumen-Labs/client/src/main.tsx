import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Clapperboard,Folder,HelpCircle,RefreshCw,Settings2,Download,CheckCircle2,LoaderCircle} from 'lucide-react';
import {version as edition} from '../../package.json';
import {useEngine} from './store';
import {ProjectsPanel} from './ProjectsPanel';
import {PreparationPanel} from './PreparationPanel';
import {UpdatesPanel} from './UpdatesPanel';
import {DiagnosticsPanel} from './DiagnosticsPanel';
import {WebEmbedBridge} from './WebEmbedBridge';
import type {EngineSettings} from '../../shared/src/types';
import './style.css';
import './studio.css';

type View='projects'|'setup'|'updates'|'help';
const views:{id:View;label:string;icon:React.ReactNode}[]=[{id:'projects',label:'Mis películas',icon:<Folder size={17}/>},{id:'setup',label:'Preparar equipo',icon:<Settings2 size={17}/>},{id:'updates',label:'Actualizar app',icon:<Download size={17}/>},{id:'help',label:'Cómo funciona',icon:<HelpCircle size={17}/>}];
function App(){
 const {health,busy,error,saving,check,save}=useEngine();
 const [projectOpen,setProjectOpen]=useState(false),[view,setView]=useState<View>('projects'),[visited,setVisited]=useState<View[]>(['projects']),[form,setForm]=useState<EngineSettings>({ffmpegPath:'ffmpeg',ffprobePath:'ffprobe'}),[dirty,setDirty]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{void check();},[check]);
 useEffect(()=>{if(health&&!dirty)setForm(health.settings);},[health,dirty]);
 function go(next:View){setVisited(old=>old.includes(next)?old:[...old,next]);setView(next);window.scrollTo({top:0,behavior:'smooth'});}
 async function submit(e:React.FormEvent){e.preventDefault();if(await save(form)){setDirty(false);setNotice('Configuración guardada.');}}
 return <div className="studio-shell"><WebEmbedBridge health={health}/>
  <header className="studio-header"><button className="studio-brand" onClick={()=>go('projects')} aria-label="Resumen Labs · mis películas"><span><Clapperboard size={23}/></span><strong>resumen<span>labs</span></strong></button><nav className="studio-nav" aria-label="Secciones de Resumen Labs">{views.map(v=><button key={v.id} aria-current={view===v.id?'page':undefined} onClick={()=>go(v.id)}>{v.icon}<span>{v.label}</span></button>)}</nav><div className="studio-engine"><span className={'engine-dot '+(health?'online':'')}/><span>{busy?'Comprobando…':health?'Motor conectado':'Sin conexión'}<small>{health?'v'+health.version:'Edición '+edition}</small></span><button className="icon-button" aria-label="Comprobar conexión del motor" disabled={busy} onClick={()=>void check()}><RefreshCw size={16} className={busy?'spin':''}/></button></div></header>
  <main className="studio-main">
   {error&&<div className="workflow-notice" role="alert"><strong>No se pudo conectar con el motor</strong><p>{error}</p><button className="secondary" onClick={()=>void check()}>Volver a comprobar</button></div>}
   {health&&health.version!==edition&&<div className="workflow-notice" role="alert"><strong>La interfaz y el motor tienen versiones distintas</strong><p>Esta interfaz es {edition} y el motor sigue en {health.version}. Cierra la app y vuelve a abrirla después de instalar la edición completa.</p><button className="secondary" onClick={()=>go('updates')}>Ver actualización completa</button></div>}
   <div hidden={view!=='projects'}>
    <section className="studio-welcome" hidden={projectOpen}><div><span className="workflow-kicker">TU ESTUDIO DE EDICIÓN LOCAL</span><h1>Empieza con tu película</h1><p>Extrae los diálogos con sus tiempos. Cuando tengas los personajes y la narración, prepara el montaje.</p></div><div className="welcome-sequence"><span>Película</span><span>Diálogos con tiempos</span><span>Narración y montaje</span></div></section>
    {!health?.ready&&<div className="workflow-notice"><strong>{busy?'Comprobando el equipo…':'Prepara el equipo para empezar'}</strong><p>La importación necesita el motor conectado y las herramientas de video disponibles.</p><button className="primary" onClick={()=>go('setup')}>Preparar equipo</button></div>}
    <ProjectsPanel onProjectOpenChange={setProjectOpen} enabled={!!health?.ready} active={view==='projects'} onConfigure={()=>go('setup')}/>
   </div>
   {visited.includes('setup')&&<div hidden={view!=='setup'}><section className="page-intro"><span className="workflow-kicker">ANTES DE EMPEZAR</span><h1>Prepara tu estudio</h1><p>La app indica qué necesitas y qué ya está disponible. Después solo tendrás que elegir tu película.</p></section><PreparationPanel health={health} onPrepared={check}/><div className="story-controls"><button className="primary" onClick={()=>go('projects')}>Volver a mis películas</button></div><details className="technical-drawer"><summary>Configuración técnica y diagnóstico</summary><p>Las rutas se preparan con el instalador. Cámbialas solo si utilizas una instalación propia.</p><form className="studio-paths" onSubmit={e=>void submit(e)}><label>Ruta de FFmpeg<input required value={form.ffmpegPath} onChange={e=>{setDirty(true);setForm({...form,ffmpegPath:e.target.value});}}/></label><label>Ruta de FFprobe<input required value={form.ffprobePath} onChange={e=>{setDirty(true);setForm({...form,ffprobePath:e.target.value});}}/></label><button className="secondary" disabled={!health||saving||busy}>{saving?'Guardando…':'Guardar rutas y comprobar'}</button></form>{notice&&<p role="status">{notice}</p>}<p>Carpeta de trabajo: <code>{health?.system.dataDirectory||'Conecta el motor para ver la carpeta.'}</code></p><DiagnosticsPanel/></details></div>}
   {visited.includes('updates')&&<div hidden={view!=='updates'}><UpdatesPanel health={health} onCheck={()=>void check()}/></div>}
   {visited.includes('help')&&<section className="help-page" hidden={view!=='help'}><span className="workflow-kicker">EL RECORRIDO COMPLETO</span><h1>Una tarea en cada pantalla</h1><p>Los pasos se desbloquean cuando el anterior está preparado. Puedes volver atrás para revisar; la app conserva tus avances.</p><ol className="help-steps">{[
   ['Insertar película','Selecciona el video o abre un proyecto que ya guardaste.'],
   ['Extraer y copiar diálogos','Copia el texto con horas e IDs para enviarlo a la IA.'],
   ['Pegar diálogos con personajes','Guarda los personajes conservando el texto y los tiempos originales.'],
   ['Pegar narración y cortes','Confirma los momentos con sus tiempos y pega la narración con los cortes. Puedes indicar qué debe verse y cuándo se oye el audio original.'],
   ['Revisar cortes','Reproduce los intervalos y exporta los cortes.'],
   ['Voz y montaje','Genera la voz y guarda el MP4, la narración y el mapa de tiempos.']
  ].map(([label,description],index)=><li key={label}><span>{index+1}</span><div><h2>{label}</h2><p>{description}</p></div></li>)}</ol><div className="workflow-notice"><CheckCircle2 size={20}/><strong>Una sola instalación completa</strong><p>No necesitas instalar 0.8.9, después 0.8.10 y luego otra actualización. El último instalador completo incluye las mejoras anteriores.</p></div><button className="primary" onClick={()=>go('projects')}>Empezar con mi película</button></section>}
  </main><footer className="studio-footer"><span>Resumen Labs {edition}</span><span>Películas y avances guardados en el equipo del motor</span></footer>
 </div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>);
