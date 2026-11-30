import {afterEach,expect,it} from 'vitest';
import {mkdtemp,readFile,readdir,rm,writeFile,symlink,mkdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {StudyJournal} from '../server/src/study-journal';
import type {StudiedWindow} from '../shared/src/synchronization';
const folders:string[]=[];afterEach(async()=>{for(const f of folders.splice(0))await rm(f,{recursive:true,force:true});});
const identity={analysisHash:'analysis',sourceSignature:'source',model:'vision'};
const window=(n:number):StudiedWindow=>({id:'window-'+n,shotId:'shot-'+n,start:n*2,end:n*2+2,sampleTimes:[n*2,n*2+1,n*2+1.9],kind:'story',description:'Una persona en una habitación.',visibleText:'',uncertainties:[]});
async function fixture(){const folder=await mkdtemp(path.join(os.tmpdir(),'study-journal-'));folders.push(folder);return {folder,journal:new StudyJournal(folder,identity)};}
it('atomically retains ten individual observations and reopens them without an in-memory movie snapshot',async()=>{
 const {folder,journal}=await fixture(),rows=Array.from({length:10},(_,i)=>window(i)),allowed=new Map(rows.map(w=>[w.id,w]));
 for(const w of rows)await journal.save(w);
 const directory=path.join(folder,'semantic-study-parts',journal.id);expect(await readdir(directory)).toHaveLength(10);
 const loaded=await new StudyJournal(folder,identity,journal.id).load(allowed);expect(loaded.map(w=>w.id).sort()).toEqual(rows.map(w=>w.id).sort());
 expect(loaded.every(w=>!('images' in w))).toBe(true);
});
it('discards a truncated observation alone and preserves the other completed records',async()=>{
 const {folder,journal}=await fixture(),rows=[window(0),window(1)];for(const w of rows)await journal.save(w);
 const directory=path.join(folder,'semantic-study-parts',journal.id),names=await readdir(directory);const before=JSON.parse(await readFile(path.join(directory,names[1]),'utf8'));
 await writeFile(path.join(directory,names[0]),'{"version":');const loaded=await journal.load(new Map(rows.map(w=>[w.id,w])));
 expect(loaded.map(w=>w.id)).toEqual([before.window.id]);expect(await readFile(path.join(directory,names[1]),'utf8')).toContain(before.window.id);
});
it('rejects records from another movie, another interval or another model',async()=>{
 const {folder,journal}=await fixture(),w=window(0);await journal.save(w);const allowed=new Map([[w.id,w]]);
 expect(await new StudyJournal(folder,{...identity,sourceSignature:'other'},journal.id).load(allowed)).toEqual([]);
 expect(await new StudyJournal(folder,{...identity,model:'other'},journal.id).load(allowed)).toEqual([]);
 expect(await journal.load(new Map([[w.id,{...w,end:9}]]))).toEqual([]);
});
it('refuses traversal identifiers and invalid sample intervals before writing',async()=>{
 const {folder,journal}=await fixture();expect(()=>new StudyJournal(folder,identity,'../../outside')).toThrow();
 await expect(journal.save({...window(0),sampleTimes:[0,3]})).rejects.toThrow();
 expect(await readdir(folder)).toEqual([]);
});
it.skipIf(process.platform==='win32')('does not follow a symbolic link into an unrelated folder',async()=>{
 const {folder,journal}=await fixture(),outside=await mkdtemp(path.join(os.tmpdir(),'study-outside-'));folders.push(outside);
 await symlink(outside,path.join(folder,'semantic-study-parts'));await expect(journal.save(window(0))).rejects.toThrow(/enlace/);expect(await readdir(outside)).toEqual([]);
});
