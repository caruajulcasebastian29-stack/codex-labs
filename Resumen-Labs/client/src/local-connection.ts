/** Errors shown by the local app must remain useful when its engine is offline. */
export const LOCAL_CONNECTION_HELP='Si el motor no responde, abre el acceso directo de Resumen Labs en Windows y pulsa «Reintentar conexión». La última información guardada se conserva.';
const networkMessage=/failed to fetch|fetch failed|network(?:error| error| request failed)|error\s*connection|connection (?:refused|reset|closed|failed)|econn(?:refused|reset|aborted)|err_(?:connection|network)|load failed|socket hang up/i;
const timeoutMessage=/timeout|timed?\s*out|tiempo de espera|abort.*timeout/i;
export class LocalConnectionError extends Error{
 constructor(readonly kind:'connection'|'timeout'|'response'){
  super(kind==='timeout'?'El motor local tardó demasiado en responder. Comprueba la conexión antes de iniciar otra tarea.':kind==='response'?'El motor local devolvió una respuesta incompleta. Reintenta la conexión para comprobar el estado guardado.':'Se perdió la conexión con el motor local de Resumen Labs.');
  this.name='LocalConnectionError';
 }
}
export class LocalRequestError extends Error{
 constructor(message:string,readonly status:number){super(message);this.name='LocalRequestError';}
}
export function localErrorMessage(error:unknown):string{
 if(error instanceof LocalConnectionError)return error.message;
 const message=error instanceof Error?error.message:typeof error==='string'?error:'';
 if(timeoutMessage.test(message)||error instanceof DOMException&&error.name==='TimeoutError')return new LocalConnectionError('timeout').message;
 if(networkMessage.test(message))return new LocalConnectionError('connection').message;
 return message.trim().slice(0,700)||'No se pudo completar la operación. Vuelve a comprobar el estado del proyecto.';
}
export function isLocalConnectionError(error:unknown):error is LocalConnectionError{return error instanceof LocalConnectionError;}

/** GET retries belong to callers. This function sends every POST exactly once. */
export async function requestLocalJson<T>(url:string,signal:AbortSignal,body?:unknown,method?:'POST'|'PATCH'|'DELETE'):Promise<T>{
 try{
  signal.throwIfAborted();
  const response=await fetch(url,{method:method??(body===undefined?'GET':'POST'),headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),signal});
  let data:any;
  try{data=await response.json();}catch(error){if(signal.aborted)throw error;throw new LocalConnectionError('response');}
  if(data===null||typeof data!=='object')throw new LocalConnectionError('response');
  if(!response.ok)throw new LocalRequestError(localErrorMessage(typeof data?.error==='string'?data.error:'El motor local no pudo completar la operación solicitada.'),response.status);
  return data as T;
 }catch(error){
  if(error instanceof LocalConnectionError||error instanceof LocalRequestError)throw error;
  if(signal.aborted){if(signal.reason?.name==='TimeoutError')throw new LocalConnectionError('timeout');throw signal.reason??error;}
  if(error instanceof DOMException&&error.name==='TimeoutError'||error instanceof Error&&timeoutMessage.test(error.message))throw new LocalConnectionError('timeout');
  // The only remaining asynchronous operation is fetch itself. Its transport
  // error is browser-specific (Chrome TypeError, Firefox NetworkError, etc.).
  throw new LocalConnectionError('connection');
 }
}
