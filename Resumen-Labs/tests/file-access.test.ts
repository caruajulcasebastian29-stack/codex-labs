import {afterEach,expect,it} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {serializedFileAccess} from '../server/src/file-access';
import {replaceFile} from '../server/src/atomic-files';
const folders:string[]=[];
afterEach(async()=>{await Promise.all(folders.splice(0).map(f=>rm(f,{recursive:true,force:true})));});
const latch=()=>{let release!:()=>void;const promise=new Promise<void>(resolve=>release=resolve);return {promise,release};};
it('lets an existing reader close before publishing and queues later polling behind the complete replacement',async()=>{
 const folder=await mkdtemp(path.join(os.tmpdir(),'file-sharing-'));folders.push(folder);const saved=path.join(folder,'job.json'),temp=path.join(folder,'job.tmp');await writeFile(saved,'previous');await writeFile(temp,'complete');
 const opened=latch(),closed=latch(),order:string[]=[];
 const reader=serializedFileAccess(saved,async()=>{order.push('reader opens');const value=await readFile(saved,'utf8');opened.release();await closed.promise;order.push('reader closes');return value;});await opened.promise;
 const writer=serializedFileAccess(saved,async()=>{order.push('publish');await replaceFile(temp,saved);});
 const poll=serializedFileAccess(saved,async()=>{order.push('next poll');return readFile(saved,'utf8');});
 await Promise.resolve();expect(order).toEqual(['reader opens']);expect(await readFile(saved,'utf8')).toBe('previous');closed.release();
 expect(await reader).toBe('previous');await writer;expect(await poll).toBe('complete');expect(order).toEqual(['reader opens','reader closes','publish','next poll']);
});
it('a failed reader does not block a subsequent save or another project file',async()=>{
 const folder=await mkdtemp(path.join(os.tmpdir(),'file-sharing-'));folders.push(folder);const first=path.join(folder,'a.json'),other=path.join(folder,'b.json'),hold=latch(),opened=latch();
 const failed=serializedFileAccess(first,async()=>{opened.release();await hold.promise;throw Error('read failed');});const rejected=expect(failed).rejects.toThrow('read failed');await opened.promise;
 const writer=serializedFileAccess(first,()=>writeFile(first,'saved'));await serializedFileAccess(other,()=>writeFile(other,'independent'));expect(await readFile(other,'utf8')).toBe('independent');hold.release();await rejected;await writer;expect(await readFile(first,'utf8')).toBe('saved');
});
