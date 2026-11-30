import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {readFile,writeFile,rename,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {Scripts} from '../server/src/script';
import {serializedFileAccess} from '../server/src/file-access';
import {ProjectError,type Projects} from '../server/src/projects';
import type {Story} from '../server/src/story';
import type {Analysis} from '../server/src/analysis';

vi.mock('node:fs/promises',async importOriginal=>{
 const actual=await importOriginal<typeof import('node:fs/promises')>();
 return {...actual,readFile:vi.fn(actual.readFile),writeFile:vi.fn(actual.writeFile),rename:vi.fn(actual.rename),rm:vi.fn(actual.rm)};
});
const native=await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
const deferred=()=>{let resolve!:()=>void;return {promise:new Promise<void>(r=>resolve=r),resolve:()=>resolve()};};
type FileIO={read<T>(id:string,name:string):Promise<T|null>;write(id:string,name:string,value:unknown):Promise<void>};
type ReadFileArgs=Parameters<typeof readFile>;
let directory:string;
beforeEach(async()=>{
 directory=await native.mkdtemp(path.join(os.tmpdir(),'script-io-'));
 vi.mocked(readFile).mockReset().mockImplementation(native.readFile);
 vi.mocked(writeFile).mockReset().mockImplementation(native.writeFile);
 vi.mocked(rename).mockReset().mockImplementation(native.rename);
 vi.mocked(rm).mockReset().mockImplementation(native.rm);
});
afterEach(async()=>{vi.restoreAllMocks();await native.rm(directory,{recursive:true,force:true});});
const fixture=()=>new Scripts({folder:()=>directory} as unknown as Projects,{} as Story,{} as Analysis) as unknown as FileIO;

it('publica antes de las nuevas consultas aunque Windows rechace reemplazar un archivo abierto',async()=>{
 const io=fixture(),other=fixture(),target=path.join(directory,'script-job.json'),entered=deferred(),release=deferred();
 await native.writeFile(target,JSON.stringify({status:'running'}));
 let readers=0,readCalls=0,refusals=0;const order:string[]=[];
 vi.mocked(readFile).mockImplementation((async(file:ReadFileArgs[0],options:ReadFileArgs[1])=>{
  if(String(file)!==target)return native.readFile(file,options);
  const first=++readCalls===1;readers++;order.push(first?'first-read':'poll-read');
  try{if(first){entered.resolve();await release.promise;}return await native.readFile(file,options);}
  finally{readers--;}
 }) as typeof readFile);
 vi.mocked(rename).mockImplementation(async(from,to)=>{
  if(String(to)===target){if(readers){refusals++;throw Object.assign(Error('archivo abierto'),{code:'EPERM'});}order.push('rename');}
  await native.rename(from,to);
 });
 const initial=io.read('p','script-job.json');await entered.promise;
 const publication=other.write('p','script-job.json',{status:'completed'});
 const polls=Array.from({length:12},()=>io.read('p','script-job.json'));
 try{await Promise.resolve();expect(readCalls).toBe(1);expect(rename).not.toHaveBeenCalled();}
 finally{release.resolve();await Promise.allSettled([initial,publication,...polls]);}
 expect(await initial).toEqual({status:'running'});await publication;
 expect(await Promise.all(polls)).toEqual(Array.from({length:12},()=>({status:'completed'})));
 expect(order).toEqual(['first-read','rename',...Array.from({length:12},()=> 'poll-read')]);
 expect(refusals).toBe(0);expect(rename).toHaveBeenCalledTimes(1);
});

it('permite acceder a otro archivo mientras una lectura del guion sigue abierta',async()=>{
 const io=fixture(),target=path.join(directory,'script.json'),entered=deferred(),release=deferred();
 await native.writeFile(target,'{"previous":true}');
 vi.mocked(readFile).mockImplementation((async(file:ReadFileArgs[0],options:ReadFileArgs[1])=>{
  if(String(file)===target){entered.resolve();await release.promise;}return native.readFile(file,options);
 }) as typeof readFile);
 const held=io.read('p','script.json');await entered.promise;
 try{
  await io.write('p','script-job.json',{status:'completed'});
  expect(await io.read('p','script-job.json')).toEqual({status:'completed'});
 }finally{release.resolve();}
 expect(await held).toEqual({previous:true});
});

it('mantiene la consulta en cola desde la escritura temporal hasta que termina su limpieza',async()=>{
 const io=fixture(),target=path.join(directory,'script.json'),writing=deferred(),finishWriting=deferred(),cleaning=deferred(),finishCleaning=deferred();
 await native.writeFile(target,'{"previous":true}');
 vi.mocked(writeFile).mockImplementation((async(file,...args)=>{
  if(String(file).startsWith(target+'.')){writing.resolve();await finishWriting.promise;}return native.writeFile(file,...args);
 }) as typeof writeFile);
 vi.mocked(rm).mockImplementation(async(file,options)=>{
  if(String(file).startsWith(target+'.')){cleaning.resolve();await finishCleaning.promise;}return native.rm(file,options);
 });
 const publication=io.write('p','script.json',{next:true});await writing.promise;
 const poll=io.read('p','script.json');
 try{
  await Promise.resolve();expect(readFile).not.toHaveBeenCalled();
  finishWriting.resolve();await cleaning.promise;
  expect(readFile).not.toHaveBeenCalled();expect(JSON.parse(await native.readFile(target,'utf8'))).toEqual({next:true});
 }finally{finishWriting.resolve();finishCleaning.resolve();}
 await publication;expect(await poll).toEqual({next:true});
});

it('propaga el fallo de reemplazo, conserva el archivo anterior y libera las consultas en cola',async()=>{
 const io=fixture(),target=path.join(directory,'script.json'),entered=deferred(),release=deferred(),failure=Object.assign(Error('disco lleno'),{code:'ENOSPC'});
 const previous='{\n  "manual": "texto revisado"\n}\n';await native.writeFile(target,previous);
 vi.mocked(rename).mockImplementationOnce(async()=>{entered.resolve();await release.promise;throw failure;});
 const publication=io.write('p','script.json',{next:true}),rejection=expect(publication).rejects.toBe(failure);await entered.promise;
 const poll=io.read('p','script.json');
 try{await Promise.resolve();expect(readFile).not.toHaveBeenCalled();}
 finally{release.resolve();}
 await rejection;expect(await poll).toEqual({manual:'texto revisado'});
 expect(await native.readFile(target,'utf8')).toBe(previous);expect(await native.readdir(directory)).toEqual(['script.json']);
 await io.write('p','script.json',{recovered:true});expect(await io.read('p','script.json')).toEqual({recovered:true});
});

it.each(['EACCES','invalid-json'])('libera la cola cuando falla una lectura: %s',async failure=>{
 const io=fixture(),target=path.join(directory,'script.json'),entered=deferred(),release=deferred();
 await native.writeFile(target,failure==='invalid-json'?'{incomplete':'{"previous":true}');
 vi.mocked(readFile).mockImplementationOnce((async(file:ReadFileArgs[0],options:ReadFileArgs[1])=>{
  entered.resolve();await release.promise;
  if(failure==='EACCES')throw Object.assign(Error('sin permiso'),{code:'EACCES'});
  return native.readFile(file,options);
 }) as typeof readFile);
 const reading=io.read('p','script.json'),rejection=expect(reading).rejects.toBeInstanceOf(ProjectError);await entered.promise;
 const publication=io.write('p','script.json',{recovered:true});release.resolve();
 await rejection;await publication;expect(await io.read('p','script.json')).toEqual({recovered:true});
});

it('conserva la lectura ausente como null y permite publicar después',async()=>{
 const io=fixture();expect(await io.read('p','script.json')).toBeNull();
 await io.write('p','script.json',{next:true});expect(await io.read('p','script.json')).toEqual({next:true});
});

it('comparte la cola entre rutas que se resuelven al mismo destino',async()=>{
 const entered=deferred(),release=deferred(),order:string[]=[];
 const first=serializedFileAccess(path.join(directory,'script.json'),async()=>{entered.resolve();await release.promise;order.push('first');});await entered.promise;
 const alias=directory+path.sep+'nested'+path.sep+'..'+path.sep+'script.json';
 const second=serializedFileAccess(alias,async()=>{order.push('second');});
 try{await Promise.resolve();expect(order).toEqual([]);}
 finally{release.resolve();}
 await Promise.all([first,second]);expect(order).toEqual(['first','second']);
});

it('comparte la cola entre diferencias de mayúsculas en Windows',async()=>{
 const descriptor=Object.getOwnPropertyDescriptor(process,'platform')!,entered=deferred(),release=deferred(),order:string[]=[];
 Object.defineProperty(process,'platform',{value:'win32'});
 try{
  const first=serializedFileAccess(path.join(directory,'Script.JSON'),async()=>{entered.resolve();await release.promise;order.push('first');});await entered.promise;
  const second=serializedFileAccess(path.join(directory,'script.json'),async()=>{order.push('second');});
  try{await Promise.resolve();expect(order).toEqual([]);}
  finally{release.resolve();}
  await Promise.all([first,second]);expect(order).toEqual(['first','second']);
 }finally{Object.defineProperty(process,'platform',descriptor);release.resolve();}
});
