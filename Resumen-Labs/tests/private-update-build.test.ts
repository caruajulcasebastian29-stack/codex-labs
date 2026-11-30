import {afterEach,beforeAll,expect,it} from 'vitest';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
type Builder={inspectPrivateBundle:(file:string)=>Promise<{release:{version:string};payload:Buffer}>;buildPrivateUpdate:(options:{input:string;output:string})=>Promise<unknown>};
let builder:Builder;const folders:string[]=[];
beforeAll(async()=>{builder=await import(pathToFileURL(path.resolve('desktop/build-private-update.mjs')).href) as Builder;});
afterEach(async()=>{await Promise.all(folders.splice(0).map(folder=>rm(folder,{recursive:true,force:true})));});
async function fixture(){
 const folder=await mkdtemp(path.join(os.tmpdir(),'private-update-build-'));folders.push(folder);
 const envelope=JSON.parse(await readFile('../.github/update-fixtures/candidate-0.8.1.json','utf8')),payload=await readFile('../.github/update-fixtures/candidate-0.8.1.rlpkg');
 const packet={kind:'resumen-labs-private-update-v1',envelope,package:payload.toString('base64')},input=path.join(folder,'private.rlupdate');
 await writeFile(input,JSON.stringify(packet));return {folder,input,packet,payload};
}
it('accepts an already signed local application package without requesting downloads',async()=>{
 const {input,payload}=await fixture();const result=await builder.inspectPrivateBundle(input);
 expect(result.release.version).toBe('0.8.1');expect(result.payload.equals(payload)).toBe(true);
});
it('rejects a modified signature, modified payload and unknown packet fields',async()=>{
 const {input,packet}=await fixture();
 for(const changed of [{...packet,envelope:{...packet.envelope,signature:'A'.repeat(88)}},{...packet,package:Buffer.from('not the signed archive').toString('base64')},{...packet,run:'untrusted code'}]){
  await writeFile(input,JSON.stringify(changed));await expect(builder.inspectPrivateBundle(input)).rejects.toThrow();
 }
});
it('preserves an existing unrecognized executable before trying to invoke any compiler',async()=>{
 const {input,folder}=await fixture(),output=path.join(folder,'user-program.exe');await writeFile(output,'Existing manual file');
 await expect(builder.buildPrivateUpdate({input,output})).rejects.toThrow('desconocidos');
 expect(await readFile(output,'utf8')).toBe('Existing manual file');
});
