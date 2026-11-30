import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {z} from 'zod';
import type {StudiedWindow} from '../../shared/src/synchronization';
import {replaceFile} from './atomic-files';
import {SceneDescriptionSchema} from './semantic-model';
import type {SceneWindow} from './scene-search';

export const STUDY_BATCH_SIZE=10;
export type StudyIdentity={analysisHash:string;sourceSignature:string;model:string};
const Window=SceneDescriptionSchema.extend({shotId:z.string().min(1).max(160),start:z.number().finite().nonnegative(),end:z.number().finite().positive(),sampleTimes:z.array(z.number().finite().nonnegative()).min(1).max(3)}).strict().refine(w=>w.end>w.start&&w.sampleTimes.every((t,i)=>t>=w.start&&t<w.end&&(!i||t>w.sampleTimes[i-1])),'Las muestras deben estar ordenadas dentro de la escena.');
const Record=z.object({version:z.literal(1),analysisHash:z.string(),sourceSignature:z.string(),model:z.string(),window:Window}).strict();
/** Descriptions are individual atomic records. Progress polling reads a tiny
 * checkpoint, never reparses or rewrites the full movie after every frame. */
export class StudyJournal{
 readonly id:string;
 private directory:string;
 constructor(folder:string,private identity:StudyIdentity,id:string=randomUUID()){
  if(!z.uuid().safeParse(id).success)throw Error('El punto de reanudación del estudio no es válido. Se conservan los archivos existentes.');
  this.id=id;this.directory=path.join(folder,'semantic-study-parts',id);
 }
 private file(id:string){return path.join(this.directory,createHash('sha256').update(id).digest('hex')+'.json');}
 private async prepare(){
  const base=path.dirname(this.directory);await mkdir(base,{recursive:true});
  for(const dir of [base,this.directory]){
   if(dir===this.directory)await mkdir(dir,{recursive:true});
   const item=await lstat(dir);if(!item.isDirectory()||item.isSymbolicLink())throw Error('La carpeta de avance del estudio no puede ser un enlace. Se conservan los archivos existentes.');
  }
 }
 async save(window:StudiedWindow){
  Window.parse(window);await this.prepare();const file=this.file(window.id),temp=file+'.'+randomUUID()+'.tmp';
  try{await writeFile(temp,JSON.stringify({version:1,...this.identity,window}));await replaceFile(temp,file);}finally{await rm(temp,{force:true});}
 }
 async load(allowed:Map<string,SceneWindow>):Promise<StudiedWindow[]>{
  let names:string[];try{for(const dir of [path.dirname(this.directory),this.directory]){const item=await lstat(dir);if(!item.isDirectory()||item.isSymbolicLink())throw Error('La carpeta de avance del estudio no puede ser un enlace.');}names=await readdir(this.directory);}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return [];throw error;}
  const result:StudiedWindow[]=[];
  for(const name of names){
   if(!/^[a-f0-9]{64}\.json$/.test(name))continue;
   const file=path.join(this.directory,name),item=await lstat(file);if(!item.isFile()||item.isSymbolicLink()||item.size>65536)continue;
   let raw:unknown;try{raw=JSON.parse(await readFile(file,'utf8'));}catch(error){if(error instanceof SyntaxError)continue;throw error;}
   const parsed=Record.safeParse(raw);if(!parsed.success)continue;const row=parsed.data;
   if(row.analysisHash!==this.identity.analysisHash||row.sourceSignature!==this.identity.sourceSignature||row.model!==this.identity.model)continue;
   const expected=allowed.get(row.window.id);if(!expected||this.file(row.window.id)!==file||row.window.shotId!==expected.shotId||row.window.start!==expected.start||row.window.end!==expected.end||JSON.stringify(row.window.sampleTimes)!==JSON.stringify(expected.sampleTimes))continue;
   result.push(row.window);
  }
  return result;
 }
}
