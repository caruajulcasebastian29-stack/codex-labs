import {afterEach,expect,it,vi} from 'vitest';
import {isLocalConnectionError,LocalConnectionError,LocalRequestError,localErrorMessage,requestLocalJson} from '../client/src/local-connection';
afterEach(()=>vi.unstubAllGlobals());
it.each(['Failed to fetch','fetch failed','NetworkError when attempting to fetch resource.','Error connection: ECONNREFUSED','Load failed'])('explica %s en español sin reenviar la petición',async message=>{
 const fetch=vi.fn().mockRejectedValue(new TypeError(message));vi.stubGlobal('fetch',fetch);
 const error=await requestLocalJson('/api/project',new AbortController().signal,{start:true}).catch(error=>error);
 expect(isLocalConnectionError(error)).toBe(true);if(!(error instanceof LocalConnectionError))throw Error('Se esperaba un error de conexión.');expect(error.message).toContain('Se perdió la conexión');expect(error.message).not.toContain(message);expect(fetch).toHaveBeenCalledTimes(1);expect(fetch.mock.calls[0][1].method).toBe('POST');
});
it('distingue un timeout de la cancelación voluntaria',async()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await expect(requestLocalJson('/api/project',AbortSignal.abort(new DOMException('Timeout','TimeoutError')))).rejects.toMatchObject({name:'LocalConnectionError',kind:'timeout'});
 const reason=new DOMException('Cancelado','AbortError');await expect(requestLocalJson('/api/project',AbortSignal.abort(reason))).rejects.toBe(reason);expect(fetch).not.toHaveBeenCalled();
});
it('mantiene el mensaje de rechazo del motor sin fingir desconexión ni repetir el POST',async()=>{
 const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({error:'El guion cambió. Actualiza su revisión.'}),{status:409}));vi.stubGlobal('fetch',fetch);
 const error=await requestLocalJson('/api/review',new AbortController().signal,{revision:'anterior'}).catch(error=>error);
 expect(error).toBeInstanceOf(LocalRequestError);if(!(error instanceof LocalRequestError))throw Error('Se esperaba un rechazo HTTP.');expect(error.status).toBe(409);expect(localErrorMessage(error)).toBe('El guion cambió. Actualiza su revisión.');expect(isLocalConnectionError(error)).toBe(false);expect(fetch).toHaveBeenCalledTimes(1);
});
it('una respuesta cortada permite reintentar sólo la lectura del estado',async()=>{
 const fetch=vi.fn().mockResolvedValueOnce(new Response('<html>error',{status:502})).mockResolvedValueOnce(new Response(JSON.stringify({saved:12,job:'interrupted'})));vi.stubGlobal('fetch',fetch);
 await expect(requestLocalJson('/api/study',new AbortController().signal)).rejects.toMatchObject({name:'LocalConnectionError',kind:'response'});
 expect(fetch).toHaveBeenCalledTimes(1);expect(await requestLocalJson('/api/study',new AbortController().signal)).toEqual({saved:12,job:'interrupted'});expect(fetch.mock.calls.every(call=>call[1].method==='GET')).toBe(true);
});
it('conserva mensajes útiles y traduce errores de red expuestos por el motor',()=>{
 expect(localErrorMessage(new Error('Falta preparar el modelo visual.'))).toBe('Falta preparar el modelo visual.');
 expect(localErrorMessage(new Error('Failed to fetch'))).toBe(new LocalConnectionError('connection').message);
 expect(localErrorMessage(new Error('Request timed out'))).toBe(new LocalConnectionError('timeout').message);
});
it.each([null,'motor no disponible'])('rechaza datos de estado incompletos sin entregarlos a la vista: %s',async data=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response(JSON.stringify(data))));
 await expect(requestLocalJson('/api/state',new AbortController().signal)).rejects.toMatchObject({name:'LocalConnectionError',kind:'response'});
});
