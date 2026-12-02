import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {ProjectError} from './projects';
import {retrievalArtifactsPresent} from './retrieval-artifacts';
import {z} from 'zod';
export interface RetrievalModel{assertPrepared?():Promise<void>;start(signal:AbortSignal):Promise<void>;text(query:string,signal:AbortSignal):Promise<number[]>;images(rgb:string[],signal:AbortSignal):Promise<number[]>;close():void;}
export class InvalidRetrievalQueryError extends Error{}
const Vector=z.object({vector:z.array(z.number().finite()).length(768)}).strict();
/** One sequential job worker. No source text or images are sent over a network. */
export class LocalScriptRetrieval implements RetrievalModel{
 private child:ChildProcessWithoutNullStreams|null=null;private pending:{resolve:(value:any)=>void;reject:(error:Error)=>void}|null=null;private buffer='';private tail='';
 constructor(private python=process.env.RESUMEN_SYNTAX_PYTHON,private directory=process.env.RESUMEN_RETRIEVAL_MODEL_DIR){}
 async assertPrepared(){
  const directory=this.directory;
  const message='Abre «Preparar equipo» y pulsa «Preparar búsqueda inteligente local». Cuando termine, vuelve a «Buscar y revisar».';
  if(!this.python||!directory)throw new ProjectError(message,409);
  if(!await retrievalArtifactsPresent(directory))throw new ProjectError('Faltan archivos del buscador de escenas o la descarga quedó incompleta. '+message,409);
 }
 async start(signal:AbortSignal){if(this.child)throw Error('La búsqueda ya está iniciada.');await this.assertPrepared();signal.throwIfAborted();const child=spawn(this.python!,[fileURLToPath(new URL('../python/script_retrieval.py',import.meta.url)),'--model-dir',this.directory!],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',OMP_NUM_THREADS:'2'}});this.child=child;
  child.stdout.on('data',(chunk:Buffer)=>{this.buffer+=chunk.toString('utf8');if(this.buffer.length>1024*1024){this.fail(Error('El índice devolvió demasiados datos.'));return;}let at:number;while((at=this.buffer.indexOf('\n'))>=0){const line=this.buffer.slice(0,at);this.buffer=this.buffer.slice(at+1);try{const value=JSON.parse(line);if(value.fatal)this.fail(Error(value.fatal));else{const pending=this.pending;this.pending=null;pending?.resolve(value);}}catch{this.fail(Error('El índice no devolvió JSON válido.'));}}});
  child.stderr.on('data',(chunk:Buffer)=>{this.tail=(this.tail+chunk.toString()).slice(-1000);});child.once('error',e=>this.fail(e));child.once('close',()=>this.fail(Error('Se cerró el índice local. '+this.tail)));child.stdin.on('error',e=>this.fail(e));const ready=await this.receive(signal);if(ready.ready!==true||ready.dimension!==768)throw Error('El modelo no confirmó su identidad.');
 }
 private fail(error:Error){const pending=this.pending;this.pending=null;pending?.reject(error);this.child?.kill('SIGKILL');this.child=null;}
 private receive(signal:AbortSignal):Promise<any>{signal.throwIfAborted();if(this.pending)throw Error('Hay otra consulta de búsqueda en curso.');return new Promise((resolve,reject)=>{const abort=()=>this.fail(signal.reason instanceof Error?signal.reason:Error('Búsqueda cancelada.'));const timer=setTimeout(()=>this.fail(Error('El índice local excedió dos minutos en esta operación.')),120000);const clear=()=>{clearTimeout(timer);signal.removeEventListener('abort',abort);};this.pending={resolve:v=>{clear();v.error?reject(v.queryInvalid?new InvalidRetrievalQueryError(v.error):Error(v.error)):resolve(v);},reject:e=>{clear();reject(e);}};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();});}
 private async request(value:unknown,signal:AbortSignal){if(!this.child)throw Error('Inicia el índice local.');const child=this.child;const promise=this.receive(signal);try{child.stdin.write(JSON.stringify(value)+'\n');}catch(e){this.fail(e as Error);}return Vector.parse(await promise).vector;}
 text(query:string,signal:AbortSignal){return this.request({op:'text',query},signal);}
 images(rgb:string[],signal:AbortSignal){return this.request({op:'images',rgb},signal);}
 close(){this.fail(Error('Índice cerrado.'));}
}
export function rankVisualVectors(query:number[],rows:{id:string;vector:number[]}[]){if(query.length!==768||query.some(n=>!Number.isFinite(n)))throw Error('Consulta vectorial inválida.');return rows.map(row=>{if(row.vector.length!==768||row.vector.some(n=>!Number.isFinite(n)))throw Error('Índice vectorial inválido.');return {id:row.id,score:row.vector.reduce((sum,n,i)=>sum+n*query[i],0)};}).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));}
