import {afterEach,expect,it} from 'vitest';import {mkdtemp,readdir,readFile,writeFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {SearchCheckpoint} from '../server/src/search-checkpoint';
const dirs:string[]=[];afterEach(async()=>{await Promise.all(dirs.splice(0).map(d=>rm(d,{recursive:true,force:true})));});
async function folder(){const d=await mkdtemp(path.join(os.tmpdir(),'scene-search-checkpoint-'));dirs.push(d);return d;}
it('reopens checked negatives for the exact context and invalidates changed voice, query or index',async()=>{
 const d=await folder(),id={voice:'one',query:'Una mujer camina.',index:'original'},allowed=new Set(['a','b']);await new SearchCheckpoint(d,id).save(new Set(['a']));expect([...await new SearchCheckpoint(d,id).load(allowed)]).toEqual(['a']);for(const changed of [{...id,voice:'two'},{...id,query:'Un hombre corre.'},{...id,index:'new'}])expect((await new SearchCheckpoint(d,changed).load(allowed)).size).toBe(0);
});
it('does not skip candidates on corrupt or foreign checkpoint contents',async()=>{
 const d=await folder(),memo=new SearchCheckpoint(d,{voice:'one'});await memo.save(new Set(['a']));const file=path.join(d,'synchronization-search',(await readdir(path.join(d,'synchronization-search')))[0]),saved=JSON.parse(await readFile(file,'utf8'));await writeFile(file,JSON.stringify({...saved,checked:['foreign']}));expect((await memo.load(new Set(['a']))).size).toBe(0);await writeFile(file,'incomplete JSON');expect((await memo.load(new Set(['a']))).size).toBe(0);
});
