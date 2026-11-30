import {afterEach,beforeEach,expect,it} from 'vitest';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,stat,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {deflateRawSync} from 'node:zlib';
import {verifyEnvelope,verifyAndExtractUpdate} from '../server/src/update-package';

const keys=generateKeyPairSync('ed25519');
const publicKey=keys.publicKey.export({type:'spki',format:'pem'}).toString();
const sha=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'signed-app-update-'));});
afterEach(async()=>{await rm(directory,{recursive:true,force:true});});

type Entry={name:string;content:Buffer;localName?:string;crc?:number;attributes?:number;method?:0|8};
// Small independent ZIP fixture producer. It emits both directory records,
// actual CRC32 and optional deflate bytes so tests exercise the archive parser.
function crc32(value:Buffer){let crc=0xffffffff;for(const byte of value){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function zip(entries:Entry[]){
 const local:Buffer[]=[],central:Buffer[]=[];let offset=0;
 for(const entry of entries){
  const name=Buffer.from(entry.name),localName=Buffer.from(entry.localName??entry.name),method=entry.method??0;
  const compressed=method===8?deflateRawSync(entry.content):entry.content,crc=entry.crc??crc32(entry.content);
  const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(method,8);header.writeUInt32LE(crc,14);header.writeUInt32LE(compressed.length,18);header.writeUInt32LE(entry.content.length,22);header.writeUInt16LE(localName.length,26);
  local.push(header,localName,compressed);
  const record=Buffer.alloc(46);record.writeUInt32LE(0x02014b50);record.writeUInt16LE(0x314,4);record.writeUInt16LE(20,6);record.writeUInt16LE(0x800,8);record.writeUInt16LE(method,10);record.writeUInt32LE(crc,16);record.writeUInt32LE(compressed.length,20);record.writeUInt32LE(entry.content.length,24);record.writeUInt16LE(name.length,28);record.writeUInt32LE(entry.attributes??((0o100644<<16)>>>0),38);record.writeUInt32LE(offset,42);
  central.push(record,name);offset+=header.length+localName.length+compressed.length;
 }
 const index=Buffer.concat(central),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(index.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,index,end]);
}
function release(bytes:Buffer,patch:Record<string,unknown>={}){
 return {schemaVersion:1,appId:'resumen-labs-local-v1',version:'0.8.1',platform:'windows-x64',launcherProtocol:2,sourceCommit:'a'.repeat(40),createdAt:'2026-11-07T00:00:00.000Z',package:{url:'https://jhonneyri.github.io/proyecto-codex/updates/app-0.8.1.zip',sha256:sha(bytes),bytes:bytes.length},...patch};
}
function envelope(manifest:unknown){const raw=Buffer.from(JSON.stringify(manifest));return {manifest:raw.toString('base64'),signature:sign(null,raw,keys.privateKey).toString('base64')};}
async function payload(change?:(entries:Entry[],manifest:Record<string,any>)=>void){
 const entries:Entry[]=[
  {name:'server/src/main.mjs',content:Buffer.from('console.log("Signed technical fixture; not executed");\n'),method:8},
  {name:'dist/index.html',content:Buffer.from('<!doctype html><html lang="es"><title>Resumen Labs</title></html>')},
  {name:'desktop/runtime-catalog.json',content:await readFile(new URL('../desktop/runtime-catalog.json',import.meta.url))},
  {name:'package.json',content:Buffer.from(JSON.stringify({name:'resumen-labs-runtime',version:'0.8.1',private:true,type:'module'}))}
 ];
 const manifest:Record<string,any>={schemaVersion:1,app:'Resumen Labs',version:'0.8.1',entryPoint:'server/src/main.mjs',minimumNodeVersion:'22.12.0',sourceLockSha256:'b'.repeat(64),files:[]};
 // Mutate the content/entry collection first; hashes are then recomputed unless
 // the test explicitly alters the descriptor after this helper returns.
 change?.(entries,manifest);
 manifest.files=entries.map(entry=>({path:entry.name,bytes:entry.content.length,sha256:sha(entry.content)}));
 return {entries,manifest};
}
function archive(input:{entries:Entry[];manifest:Record<string,any>}){return zip([...input.entries,{name:'payload-manifest.json',content:Buffer.from(JSON.stringify(input.manifest))}]);}
async function files(bytes:Buffer,manifest=release(bytes)){
 const packagePath=path.join(directory,'application.rlpkg'),envelopePath=path.join(directory,'release.json'),destination=path.join(directory,'new-application');
 await writeFile(packagePath,bytes);await writeFile(envelopePath,JSON.stringify(envelope(manifest)));
 return {packagePath,envelopePath,destination};
}
async function rejectedArchive(bytes:Buffer){
 const {packagePath,envelopePath,destination}=await files(bytes);
 await expect(verifyAndExtractUpdate(packagePath,envelopePath,destination,publicKey)).rejects.toThrow();
 await expect(stat(destination)).rejects.toMatchObject({code:'ENOENT'});
}

it('verifica una firma Ed25519 y extrae únicamente el contenido de aplicación con sus hashes',async()=>{
 const input=await payload(),bytes=archive(input),paths=await files(bytes);
 expect(verifyEnvelope(envelope(release(bytes)),publicKey).version).toBe('0.8.1');
 const result=await verifyAndExtractUpdate(paths.packagePath,paths.envelopePath,paths.destination,publicKey);
 expect(result.manifest.version).toBe('0.8.1');expect(result.files).toBe(input.entries.length+1);
 for(const entry of input.entries)expect(await readFile(path.join(paths.destination,entry.name))).toEqual(entry.content);
});

it('rechaza cambiar el manifiesto firmado, la firma o la clave verificadora',async()=>{
 const bytes=archive(await payload()),signed=envelope(release(bytes));
 const altered={...signed,manifest:Buffer.from(JSON.stringify(release(bytes,{version:'9.9.9'}))).toString('base64')};
 expect(()=>verifyEnvelope(altered,publicKey)).toThrow();
 const badSignature=Buffer.from(signed.signature,'base64');badSignature[0]^=1;
 expect(()=>verifyEnvelope({...signed,signature:badSignature.toString('base64')},publicKey)).toThrow();
 const other=generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}).toString();
 expect(()=>verifyEnvelope(signed,other)).toThrow();
});

it('rechaza codificación ambigua, campos adicionales y versiones o protocolos ajenos',async()=>{
 const bytes=archive(await payload()),signed=envelope(release(bytes));
 for(const altered of [{...signed,manifest:signed.manifest+'\n'},{...signed,signature:signed.signature.slice(0,-1)},{...signed,command:'run me'}])expect(()=>verifyEnvelope(altered,publicKey)).toThrow();
 for(const patch of [{version:'0.8.1;run'},{launcherProtocol:1},{appId:'another-app'},{platform:'linux-x64'},{unexpected:true}])expect(()=>verifyEnvelope(envelope(release(bytes,patch)),publicKey)).toThrow();
});

it('no confía en una URL distinta del canal HTTPS público aunque el manifiesto esté firmado',async()=>{
 const bytes=archive(await payload()),base=release(bytes);
 for(const url of [
  'http://jhonneyri.github.io/proyecto-codex/updates/app.zip',
  'https://attacker.test/proyecto-codex/updates/app.zip',
  'https://user:password@jhonneyri.github.io/proyecto-codex/updates/app.zip',
  'https://jhonneyri.github.io/another-project/updates/app.zip',
  'https://jhonneyri.github.io/proyecto-codex/updates/../app.zip'
 ])expect(()=>verifyEnvelope(envelope({...base,package:{...base.package,url}}),publicKey)).toThrow();
});

it('comprueba el tamaño y el SHA256 firmado del ZIP antes de crear la carpeta de aplicación',async()=>{
 const bytes=archive(await payload());
 for(const patch of [{sha256:'0'.repeat(64)},{bytes:bytes.length+1}]){
  const base=release(bytes),paths=await files(bytes,{...base,package:{...base.package,...patch}});
  await expect(verifyAndExtractUpdate(paths.packagePath,paths.envelopePath,paths.destination,publicKey)).rejects.toThrow();
  await expect(stat(paths.destination)).rejects.toMatchObject({code:'ENOENT'});
 }
});

it('rechaza rutas de escape y archivos ajenos a la aplicación incluso con firma y hash válidos',async()=>{
 for(const name of ['../outside.txt','dist/../../outside.txt','dist\\outside.js','.env','data/projects/movie.mp4']){
  const input=await payload(entries=>entries.push({name,content:Buffer.from('not application data')}));
  await rejectedArchive(archive(input));
 }
 await expect(stat(path.join(directory,'outside.txt'))).rejects.toMatchObject({code:'ENOENT'});
});

it('rechaza colisiones de mayúsculas, nombres reservados y terminaciones inseguras de Windows',async()=>{
 for(const additions of [['dist/CON.txt'],['dist/aux/file.js'],['dist/hidden.'],['dist/assets/A.js','dist/assets/a.js']]){
  const input=await payload(entries=>{for(const name of additions)entries.push({name,content:Buffer.from('fixture')});});
  await rejectedArchive(archive(input));
 }
});

it('rechaza enlaces simbólicos en los atributos del ZIP',async()=>{
 const input=await payload(entries=>entries.push({name:'dist/link.js',content:Buffer.from('../outside'),attributes:(0o120777<<16)>>>0}));
 await rejectedArchive(archive(input));
});

it('comprueba CRC32 y coincidencia entre nombres de cabecera e índice',async()=>{
 for(const variant of ['crc','name'] as const){
  const input=await payload(entries=>{
   if(variant==='crc')entries[0].crc=(crc32(entries[0].content)^1)>>>0;
   else entries[0].localName='server/src/evil.mjs';
  });
  await rejectedArchive(archive(input));
 }
});

it('rechaza un manifiesto de archivos incompleto, duplicado o con hashes incorrectos',async()=>{
 for(const variant of ['missing','duplicate','hash'] as const){
  const input=await payload();
  if(variant==='missing')input.manifest.files.pop();
  if(variant==='duplicate')input.manifest.files[1]={...input.manifest.files[0]};
  if(variant==='hash')input.manifest.files[0].sha256='0'.repeat(64);
  await rejectedArchive(archive(input));
 }
});

it('exige los archivos esenciales y una versión de aplicación igual a la versión firmada',async()=>{
 const missing=await payload(entries=>{entries.splice(entries.findIndex(entry=>entry.name==='dist/index.html'),1);});
 await rejectedArchive(archive(missing));
 const wrongVersion=await payload(entries=>{entries.find(entry=>entry.name==='package.json')!.content=Buffer.from(JSON.stringify({name:'resumen-labs-runtime',version:'0.7.0',type:'module',private:true}));});
 await rejectedArchive(archive(wrongVersion));
});

it('conserva una carpeta de destino existente y sus modificaciones manuales',async()=>{
 const paths=await files(archive(await payload()));
 await mkdir(paths.destination);const manual=path.join(paths.destination,'manual.txt');await writeFile(manual,'Conservar este material.');
 await expect(verifyAndExtractUpdate(paths.packagePath,paths.envelopePath,paths.destination,publicKey)).rejects.toThrow();
 expect(await readFile(manual,'utf8')).toBe('Conservar este material.');
});
