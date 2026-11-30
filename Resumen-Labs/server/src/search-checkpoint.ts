import {lstat,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import {z} from 'zod';
import {replaceFile} from './atomic-files';
const Saved=z.object({version:z.literal(1),key:z.string().regex(/^[a-f0-9]{64}$/),checked:z.array(z.string().min(1).max(160)).max(100000)}).strict();
/** Only fully checked negatives are reusable. Model errors are never negatives.
 * Each phrase has an identity bound to media, voice, query, index and policy. */
export class SearchCheckpoint{
 private directory:string;private key:string;private file:string;
 constructor(folder:string,identity:unknown){this.directory=path.join(folder,'synchronization-search');this.key=createHash('sha256').update(JSON.stringify(identity)).digest('hex');this.file=path.join(this.directory,this.key+'.json');}
 private async directorySafe(create=false){if(create)await mkdir(this.directory,{recursive:true});const info=await lstat(this.directory);if(!info.isDirectory()||info.isSymbolicLink())throw Error('La carpeta de avance de búsqueda no es válida. Los resultados anteriores se conservan.');}
 async load(allowed:Set<string>){
  try{await this.directorySafe();const info=await lstat(this.file);if(!info.isFile()||info.isSymbolicLink()||info.size>4*1024*1024)return new Set<string>();const parsed=Saved.safeParse(JSON.parse(await readFile(this.file,'utf8')));if(!parsed.success||parsed.data.key!==this.key||new Set(parsed.data.checked).size!==parsed.data.checked.length||parsed.data.checked.some(id=>!allowed.has(id)))return new Set<string>();return new Set(parsed.data.checked);}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'||error instanceof SyntaxError)return new Set<string>();throw error;}
 }
 async save(checked:Set<string>){await this.directorySafe(true);const value=Saved.parse({version:1,key:this.key,checked:[...checked]}),temp=this.file+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(value));await replaceFile(temp,this.file);}finally{await rm(temp,{force:true});}}
}
