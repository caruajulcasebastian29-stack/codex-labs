import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {replaceFile} from '../server/src/atomic-files';

let directory:string,source:string,destination:string;
beforeEach(async()=>{
 directory=await mkdtemp(path.join(os.tmpdir(),'atomic-files-'));
 source=path.join(directory,'next.tmp');destination=path.join(directory,'saved.json');
 await writeFile(source,'next');await writeFile(destination,'previous');
});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
const failure=(code:string)=>Object.assign(new Error('locked'),{code});

it.each(['EPERM','EACCES','EBUSY'])('reintenta %s de Windows manteniendo el archivo anterior hasta reemplazarlo',async(code)=>{
 let attempts=0;
 await replaceFile(source,destination,{platform:'win32',rename:async(from,to)=>{
  expect(await readFile(to,'utf8')).toBe('previous');
  if(++attempts===1)throw failure(code);
  await rename(from,to);
 },sleep:async()=>{expect(await readFile(destination,'utf8')).toBe('previous');}});
 expect(attempts).toBe(2);
 expect(await readFile(destination,'utf8')).toBe('next');
 await expect(readFile(source)).rejects.toMatchObject({code:'ENOENT'});
});

it('abandona un bloqueo persistente en tiempo acotado sin borrar ningún archivo',async()=>{
 const error=failure('EPERM');let attempts=0,totalDelay=0;
 await expect(replaceFile(source,destination,{platform:'win32',rename:async()=>{attempts++;throw error;},sleep:async(ms)=>{totalDelay+=ms;}})).rejects.toBe(error);
 expect(attempts).toBeGreaterThan(1);expect(attempts).toBeLessThanOrEqual(20);
 expect(totalDelay).toBeGreaterThan(0);expect(totalDelay).toBeLessThanOrEqual(2000);
 expect(await readFile(destination,'utf8')).toBe('previous');
 expect(await readFile(source,'utf8')).toBe('next');
});

it.each(['ENOENT','ENOSPC','EINVAL'])('propaga %s inmediatamente conservando el archivo anterior',async(code)=>{
 const error=failure(code);let attempts=0;
 await expect(replaceFile(source,destination,{platform:'win32',rename:async()=>{attempts++;throw error;},sleep:async()=>{throw Error('No debe esperar');}})).rejects.toBe(error);
 expect(attempts).toBe(1);expect(await readFile(destination,'utf8')).toBe('previous');
});

it('no convierte un permiso denegado de otra plataforma en un bloqueo temporal de Windows',async()=>{
 const error=failure('EACCES');let attempts=0;
 await expect(replaceFile(source,destination,{platform:'linux',rename:async()=>{attempts++;throw error;}})).rejects.toBe(error);
 expect(attempts).toBe(1);expect(await readFile(destination,'utf8')).toBe('previous');
});

it('cancela la espera sin realizar otro reemplazo ni perder el archivo anterior',async()=>{
 const controller=new AbortController();let attempts=0;
 const result=replaceFile(source,destination,{platform:'win32',signal:controller.signal,rename:async()=>{attempts++;queueMicrotask(()=>controller.abort());throw failure('EBUSY');}});
 await expect(result).rejects.toMatchObject({name:'AbortError'});
 expect(attempts).toBe(1);expect(await readFile(destination,'utf8')).toBe('previous');expect(await readFile(source,'utf8')).toBe('next');
});

it('no publica un archivo cuando la cancelación ya estaba solicitada',async()=>{
 const controller=new AbortController();controller.abort();let attempts=0;
 await expect(replaceFile(source,destination,{signal:controller.signal,rename:async()=>{attempts++;}})).rejects.toMatchObject({name:'AbortError'});
 expect(attempts).toBe(0);expect(await readFile(destination,'utf8')).toBe('previous');
});
