import {Download,RefreshCw} from 'lucide-react';
import {version as edition} from '../../package.json';
import type {Health} from '../../shared/src/types';

export const FULL_INSTALLER_URL='https://github.com/caruajulcasebastian29-stack/codex-labs/raw/refs/heads/instalador-resumen-labs/entregas/ResumenLabs-Instalar.exe';
export function UpdatesPanel({health,onCheck}:{health:Health|null;onCheck:()=>void}){
 const matching=health?.version===edition;
 return <section className="update-center"><span className="workflow-kicker">UNA SOLA ACTUALIZACIÓN</span><h1>Instala la edición completa</h1><p>El instalador completo reúne el recorrido nuevo, los cortes, los diálogos y el guion narrado separado. Puedes pasar directamente desde una edición anterior: no necesitas instalar los parches uno por uno.</p>
  <div className="edition-card"><div><span className="workflow-pill">En este equipo</span><strong>{health?'Resumen Labs '+health.version:'Motor sin conexión'}</strong><p>{matching?'El motor coincide con esta interfaz.':health?'Reinicia la app después de instalar para cargar la nueva edición.':'Abre Resumen Labs desde su acceso directo para comprobar la versión instalada.'}</p></div><div><span className="workflow-pill done">Esta interfaz</span><strong>Resumen Labs {edition}</strong><p>Pasos ordenados y una tarea por pantalla.</p></div></div>
  <ol className="update-instructions"><li><strong>Descarga el último instalador completo.</strong> Es un único archivo .exe. Si GitHub te lo pide, inicia sesión con tu cuenta.</li><li><strong>Cierra Resumen Labs e instala sobre la misma ubicación.</strong> No desinstales ni borres la carpeta de tus proyectos.</li><li><strong>Vuelve a abrir la app.</strong> Aquí podrás comprobar la versión del motor y continuar con tus películas.</li></ol>
  <div className="story-controls"><a className="primary" href={FULL_INSTALLER_URL+'?edition='+edition} target="_blank" rel="noreferrer"><Download size={17}/>Descargar último instalador completo</a><button className="secondary" onClick={onCheck}><RefreshCw size={16}/>Comprobar versión instalada</button></div>
  <p className="hint">La instalación conserva las películas, las voces y los avances guardados. Los archivos de actualización antiguos ya no forman parte de este recorrido.</p>
 </section>;
}
