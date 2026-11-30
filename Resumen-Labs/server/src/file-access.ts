import path from 'node:path';

const pending=new Map<string,Promise<void>>();

// Queue readers with writers so polling cannot reopen a Windows destination
// while its complete temporary file is being published.
export function serializedFileAccess<T>(file:string,work:()=>Promise<T>):Promise<T>{
 const resolved=path.resolve(file),key=process.platform==='win32'?resolved.toLowerCase():resolved;
 const result=(pending.get(key)??Promise.resolve()).then(work);
 const settled=result.then(()=>{},()=>{});
 pending.set(key,settled);
 void settled.then(()=>{if(pending.get(key)===settled)pending.delete(key);});
 return result;
}
