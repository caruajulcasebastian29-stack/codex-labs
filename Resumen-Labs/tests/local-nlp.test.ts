import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {runLocalNlp,LOCAL_NLP_TIMEOUT_MS} from '../server/src/local-nlp';

let dir='',helper='';
beforeAll(async()=>{dir=await mkdtemp(path.join(os.tmpdir(),'nlp-'));helper=path.join(dir,'slow.mjs');await writeFile(helper,"setTimeout(()=>process.stdout.write('ok'),600);");});
afterAll(async()=>{await rm(dir,{recursive:true,force:true});});
describe('plazo del analizador local',()=>{
 it('concede tres minutos por defecto',()=>{expect(LOCAL_NLP_TIMEOUT_MS).toBe(180000);});
 it('espera a un proceso lento dentro del plazo',async()=>{await expect(runLocalNlp(process.execPath,helper,'',new AbortController().signal,10000)).resolves.toBe('ok');});
 it('detiene el proceso cuando supera el plazo',async()=>{await expect(runLocalNlp(process.execPath,helper,'',new AbortController().signal,100)).rejects.toThrow('excedió el plazo');});
});
