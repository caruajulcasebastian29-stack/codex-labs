import {request,type ClientRequest,type IncomingMessage} from 'node:http';

const ENDPOINTS=new Set(['tags','show','generate','chat','version','ps']);
const MAX_REQUEST_BYTES=16*1024*1024;
const MAX_RESPONSE_BYTES=2*1024*1024;
const DEFAULT_TIMEOUT_MS=10*60*1000;
const MAX_TIMEOUT_MS=20*60*1000;

/** Safe diagnostics contain neither prompts, image bytes nor model responses. */
export class OllamaHttpError extends Error {
 readonly code:string;
 constructor(message:string,code:string,causeCode=code){
  super(message,{cause:Object.assign(new Error('Falló la comunicación con el motor de IA local.'),{code:causeCode})});
  this.name='OllamaHttpError';this.code=code;
 }
}

function cancellation(signal:AbortSignal){
 return signal.reason?.name==='TimeoutError'
  ?new OllamaHttpError('El modelo local tardó más del tiempo permitido. Comprueba la memoria disponible y vuelve a intentarlo. Los avances terminados se conservan.','OLLAMA_TIMEOUT','ETIMEDOUT')
  :new OllamaHttpError('Se canceló la consulta al modelo local. Los avances terminados se conservan.','OLLAMA_CANCELLED','ABORT_ERR');
}
function connectionError(error:unknown){
 const raw=(error as NodeJS.ErrnoException)?.code;
 const code=typeof raw==='string'&&/^[A-Z0-9_]{1,60}$/.test(raw)?raw:'OLLAMA_CONNECTION_FAILED';
 return new OllamaHttpError(code==='ECONNREFUSED'
  ?'El motor de IA local no está abierto. Comprueba los componentes y vuelve a intentarlo.'
  :'Se interrumpió la conexión con el motor de IA local. Comprueba sus componentes y la memoria disponible antes de retomar.',code,code);
}

/** Short, sanitized engine diagnostic from Ollama's JSON error field only. */
export function engineDiagnostic(body:Buffer):string{
 let raw:unknown;try{raw=JSON.parse(body.toString('utf8'))?.error;}catch{return '';}
 if(typeof raw!=='string')return '';
 const text=raw.replace(/[^\x20-\x7EÀ-ÿ]/gu,' ').replace(/\s+/gu,' ').trim().slice(0,160);if(!text)return '';
 const hint=/runner process|exit status|0xc0000|terminated|exited/iu.test(text)?'el proceso del modelo visual se cerró'
  :/memory|cudaMalloc|failed to allocate|vram|oom/iu.test(text)?'faltó memoria para el modelo visual'
  :/eof|connection (?:reset|refused)|broken pipe|forcibly closed/iu.test(text)?'se cortó la comunicación interna del modelo':'';
 return hint?`${hint}; detalle técnico: ${text}`:`detalle técnico: ${text}`;
}

function createClient(port:number){
 if(!Number.isInteger(port)||port<1024||port>65535)throw new TypeError('Puerto local de Ollama no válido.');
 // Inference returns untrusted JSON. Existing adapters validate its schema.
 return async function json(endpoint:string,body?:unknown,signal?:AbortSignal,timeoutMs=signal?DEFAULT_TIMEOUT_MS:5000):Promise<any>{
  if(!ENDPOINTS.has(endpoint))throw new OllamaHttpError('La consulta solicitada no pertenece al motor de IA local.','OLLAMA_INVALID_ENDPOINT');
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>MAX_TIMEOUT_MS)throw new OllamaHttpError('El tiempo límite del motor local no es válido.','OLLAMA_INVALID_TIMEOUT');
  if(signal?.aborted)throw cancellation(signal);
  let payload:Buffer|undefined;
  if(body!==undefined){
   try{const encoded=JSON.stringify(body);if(encoded===undefined)throw new TypeError();payload=Buffer.from(encoded,'utf8');}
   catch{throw new OllamaHttpError('No se pudo preparar la consulta al modelo local.','OLLAMA_INVALID_REQUEST');}
   if(payload.length>MAX_REQUEST_BYTES)throw new OllamaHttpError('Las muestras enviadas al modelo local superan el tamaño permitido. Reduce la cantidad o resolución de las imágenes.','OLLAMA_REQUEST_TOO_LARGE');
  }
  return new Promise((resolve,reject)=>{
   let outgoing:ClientRequest|undefined,incoming:IncomingMessage|undefined,timer:ReturnType<typeof setTimeout>|undefined,settled=false;
   const clean=()=>{if(timer)clearTimeout(timer);signal?.removeEventListener('abort',abort);};
   const fail=(error:OllamaHttpError)=>{if(settled)return;settled=true;clean();incoming?.destroy();outgoing?.destroy();reject(error);};
   const abort=()=>{if(signal)fail(cancellation(signal));};
   signal?.addEventListener('abort',abort,{once:true});
   if(signal?.aborted){abort();return;}
   timer=setTimeout(()=>fail(new OllamaHttpError('El modelo local tardó más del tiempo permitido. Comprueba la memoria disponible y vuelve a intentarlo. Los avances terminados se conservan.','OLLAMA_TIMEOUT','ETIMEDOUT')),timeoutMs);
   timer.unref();
   try{
    // Native HTTP has no hidden fetch/Undici headers deadline. This one bounded
    // deadline covers headers and body. No proxy, redirect or remote host is used.
    outgoing=request({hostname:'127.0.0.1',port,path:'/api/'+endpoint,method:payload?'POST':'GET',agent:false,headers:{Accept:'application/json',Connection:'close',...(payload?{'Content-Type':'application/json','Content-Length':payload.length}:{})}},response=>{
     incoming=response;
     response.once('error',error=>fail(connectionError(error)));
     response.once('aborted',()=>fail(new OllamaHttpError('El motor local cortó su respuesta antes de terminar. Comprueba la memoria disponible antes de retomar.','OLLAMA_TRUNCATED_RESPONSE')));
     if(settled){response.destroy();return;}
     const status=response.statusCode??0;
     if(status>=300&&status<400){fail(new OllamaHttpError('El motor local intentó redirigir la consulta. No se contactó otra dirección.','OLLAMA_REDIRECT_REJECTED'));return;}
     if(status<200||status>=300){
      // Ollama explains runner crashes and memory failures in a short JSON
      // {"error":"..."}. Read at most 4 KiB for two seconds and keep only that
      // field; raw bodies (prompts or model output) never enter the message.
      const errorChunks:Buffer[]=[];let errorBytes=0;
      const reportFailure=()=>{
       clearTimeout(bodyTimer);
       const detail=engineDiagnostic(Buffer.concat(errorChunks,errorBytes));
       if(status===500&&/prediction aborted, token repeat limit reached/i.test(detail)){
        fail(new OllamaHttpError('El modelo local detuvo una respuesta que repetía texto.', 'OLLAMA_TOKEN_REPEAT'));
        return;
       }
       fail(new OllamaHttpError(`El motor local no pudo responder (HTTP ${status}${detail?': '+detail:''}). Comprueba sus componentes y la memoria disponible.`,`OLLAMA_HTTP_${status}`));
      };
      const bodyTimer=setTimeout(reportFailure,2000);bodyTimer.unref();
      response.on('data',(chunk:Buffer)=>{if(settled||errorBytes>=4096)return;const part=chunk.subarray(0,4096-errorBytes);errorChunks.push(part);errorBytes+=part.length;});
      response.once('end',reportFailure);
      response.once('close',reportFailure);
      return;
     }
     const length=response.headers['content-length'];
     if(length!==undefined&&Number(length)>MAX_RESPONSE_BYTES){fail(new OllamaHttpError('La respuesta del modelo local supera el tamaño permitido.','OLLAMA_RESPONSE_TOO_LARGE'));return;}
     const chunks:Buffer[]=[];let bytes=0;
     response.on('data',(chunk:Buffer)=>{
      if(settled)return;bytes+=chunk.length;
      if(bytes>MAX_RESPONSE_BYTES){fail(new OllamaHttpError('La respuesta del modelo local supera el tamaño permitido.','OLLAMA_RESPONSE_TOO_LARGE'));return;}
      chunks.push(chunk);
     });
     response.once('end',()=>{
      if(settled)return;
      if(!response.complete){fail(new OllamaHttpError('El motor local cortó su respuesta antes de terminar.','OLLAMA_TRUNCATED_RESPONSE'));return;}
      let result:unknown;
      try{result=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));}
      catch{fail(new OllamaHttpError('El modelo local devolvió una respuesta incompleta o con un formato no válido. No se aceptó su contenido.','OLLAMA_INVALID_JSON'));return;}
      settled=true;clean();resolve(result);
     });
     response.once('close',()=>{if(!settled&&!response.complete)fail(new OllamaHttpError('El motor local cortó su respuesta antes de terminar.','OLLAMA_TRUNCATED_RESPONSE'));});
    });
    outgoing.once('error',error=>fail(connectionError(error)));
    outgoing.end(payload);
   }catch(error){fail(connectionError(error));}
  });
 };
}

export const ollamaJson=createClient(11434);

/** Code-level injection for real HTTP tests; callers still cannot select a host. */
export function createOllamaClientForTests(port:number){return createClient(port);}
