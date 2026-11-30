import {createHash,verify} from 'node:crypto';
import {lstat,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {inflateRawSync} from 'node:zlib';
import {z} from 'zod';
import {UPDATE_PUBLIC_KEY,UPDATE_SITE_URL} from '../../shared/src/update-key';

export const MAX_UPDATE_BYTES=16*1024*1024;
const MAX_EXTRACTED_BYTES=64*1024*1024;
const Version=z.string().regex(/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/);
export function allowedUpdateUrl(value:string){
 try{
  const url=new URL(value),base=new URL(UPDATE_SITE_URL);
  return url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash&&url.origin===base.origin&&new RegExp('^'+base.pathname.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'updates/[A-Za-z0-9][A-Za-z0-9._-]*\\.zip$').test(url.pathname)&&url.href===value;
 }catch{return false;}
}
export const UpdateManifestSchema=z.object({
 schemaVersion:z.literal(1),appId:z.literal('resumen-labs-local-v1'),version:Version,
 platform:z.literal('windows-x64'),launcherProtocol:z.literal(2),sourceCommit:z.string().regex(/^[a-f0-9]{40}$/),createdAt:z.string().datetime(),
 package:z.object({url:z.string().refine(allowedUpdateUrl),sha256:z.string().regex(/^[a-f0-9]{64}$/),bytes:z.number().int().min(22).max(MAX_UPDATE_BYTES)}).strict()
}).strict();
export type UpdateManifest=z.infer<typeof UpdateManifestSchema>;
const Envelope=z.object({manifest:z.string().min(1).max(24000),signature:z.string().min(1).max(200)}).strict();
const sha256=(value:Uint8Array)=>createHash('sha256').update(value).digest('hex');
function decode64(value:string){
 if(!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value))throw Error('La actualización no contiene una firma en el formato admitido.');
 const bytes=Buffer.from(value,'base64');
 if(bytes.toString('base64')!==value)throw Error('La actualización contiene una codificación no admitida.');
 return bytes;
}
/** Authenticate the exact publisher bytes before interpreting any release fields. */
export function verifyEnvelope(input:unknown,publicKey=UPDATE_PUBLIC_KEY):UpdateManifest{
 const envelope=Envelope.parse(input),bytes=decode64(envelope.manifest),signature=decode64(envelope.signature);
 if(bytes.length>16000||signature.length!==64||!verify(null,bytes,publicKey,signature))throw Error('La firma de la actualización no es válida. No se modificó la aplicación.');
 const text=bytes.toString('utf8');
 if(!Buffer.from(text,'utf8').equals(bytes))throw Error('La actualización contiene texto no válido.');
 return UpdateManifestSchema.parse(JSON.parse(text));
}
export function compareVersions(a:string,b:string){
 Version.parse(a);Version.parse(b);
 const left=a.split('.').map(Number),right=b.split('.').map(Number);
 for(let index=0;index<3;index++)if(left[index]!==right[index])return left[index]<right[index]?-1:1;
 return 0;
}
const crcTable=Array.from({length:256},(_,index)=>{let value=index;for(let bit=0;bit<8;bit++)value=(value&1)?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function crc32(bytes:Uint8Array){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);return (value^0xffffffff)>>>0;}
function safeFile(name:string){
 if(!/^(?:dist\/[A-Za-z0-9_./-]+|server\/src\/main\.mjs|server\/python\/[A-Za-z0-9_./-]+\.(?:py|txt|lock)|server\/powershell\/[A-Za-z0-9_./-]+\.ps1|desktop\/runtime-catalog\.json|package\.json|payload-manifest\.json|THIRD-PARTY-NOTICES\.txt)$/.test(name))return false;
 return !name.split('/').some(part=>!part||part==='.'||part==='..'||part.endsWith('.')||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
const FileDescriptor=z.object({path:z.string(),bytes:z.number().int().nonnegative().max(MAX_EXTRACTED_BYTES),sha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
const PayloadManifest=z.object({schemaVersion:z.literal(1),app:z.literal('Resumen Labs'),version:Version,entryPoint:z.literal('server/src/main.mjs').optional(),minimumNodeVersion:Version.optional(),sourceLockSha256:z.string().regex(/^[a-f0-9]{64}$/).optional(),files:z.array(FileDescriptor).min(3).max(4999)}).strict();

/** Only a small, authenticated application bundle is read into memory. Never movies. */
export function inspectUpdatePackage(bytes:Buffer,release:UpdateManifest){
 if(bytes.length!==release.package.bytes||bytes.length>MAX_UPDATE_BYTES||sha256(bytes)!==release.package.sha256)throw Error('El paquete no coincide con la firma, el tamaño o la huella esperados. No se instaló.');
 let end=bytes.length-22;
 while(end>=Math.max(0,bytes.length-65557)&&bytes.readUInt32LE(end)!==0x06054b50)end--;
 if(end<0||bytes.readUInt32LE(end)!==0x06054b50||end+22+bytes.readUInt16LE(end+20)!==bytes.length)throw Error('El índice del paquete está incompleto.');
 const count=bytes.readUInt16LE(end+10),central=bytes.readUInt32LE(end+16),centralSize=bytes.readUInt32LE(end+12);
 if(bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||bytes.readUInt16LE(end+8)!==count||!count||count>5000||central+centralSize!==end)throw Error('El índice del paquete no es válido.');
 const files=new Map<string,Buffer>(),names=new Set<string>(),ranges:{start:number;end:number}[]=[];
 let cursor=central,total=0;
 for(let index=0;index<count;index++){
  if(cursor+46>end||bytes.readUInt32LE(cursor)!==0x02014b50)throw Error('El paquete contiene una entrada incompleta.');
  const flags=bytes.readUInt16LE(cursor+8),method=bytes.readUInt16LE(cursor+10),crc=bytes.readUInt32LE(cursor+16),packed=bytes.readUInt32LE(cursor+20),unpacked=bytes.readUInt32LE(cursor+24),length=bytes.readUInt16LE(cursor+28),extra=bytes.readUInt16LE(cursor+30),comment=bytes.readUInt16LE(cursor+32),attributes=bytes.readUInt32LE(cursor+38),local=bytes.readUInt32LE(cursor+42);
  if(cursor+46+length+extra+comment>end)throw Error('El nombre del archivo está incompleto.');
  const rawName=bytes.subarray(cursor+46,cursor+46+length),name=rawName.toString('utf8');
  if(!Buffer.from(name,'utf8').equals(rawName)||!safeFile(name)||names.has(name.toLowerCase())||(flags&~0x0800)||![0,8].includes(method)||bytes.readUInt16LE(cursor+34)||((attributes>>>16)&0xf000)===0xa000||(attributes&0x400))throw Error('El paquete contiene una ruta, enlace o archivo no autorizado: '+name);
  names.add(name.toLowerCase());total+=unpacked;
  if(total>MAX_EXTRACTED_BYTES||local+30>central||bytes.readUInt32LE(local)!==0x04034b50)throw Error('El paquete supera los límites de extracción.');
  const localNameLength=bytes.readUInt16LE(local+26),localExtra=bytes.readUInt16LE(local+28),start=local+30+localNameLength+localExtra;
  if(start+packed>central||bytes.readUInt16LE(local+6)!==flags||bytes.readUInt16LE(local+8)!==method||bytes.readUInt32LE(local+14)!==crc||bytes.readUInt32LE(local+18)!==packed||bytes.readUInt32LE(local+22)!==unpacked||!bytes.subarray(local+30,local+30+localNameLength).equals(rawName))throw Error('Las cabeceras del paquete no coinciden.');
  ranges.push({start:local,end:start+packed});
  const content=method===8?inflateRawSync(bytes.subarray(start,start+packed),{maxOutputLength:Math.max(1,unpacked)}):bytes.subarray(start,start+packed);
  if(content.length!==unpacked||crc32(content)!==crc)throw Error('Un archivo del paquete está incompleto o dañado.');
  files.set(name,content);cursor+=46+length+extra+comment;
 }
 ranges.sort((a,b)=>a.start-b.start);
 if(cursor!==end||ranges.some((range,index)=>index>0&&range.start<ranges[index-1].end))throw Error('El paquete contiene entradas duplicadas o solapadas.');
 const manifest=PayloadManifest.parse(JSON.parse(files.get('payload-manifest.json')?.toString('utf8')||'null'));
 if(manifest.version!==release.version||manifest.files.length!==files.size-1)throw Error('El manifiesto no corresponde a la versión de la actualización.');
 const listed=new Set<string>();
 for(const file of manifest.files){
  const content=files.get(file.path);
  if(file.path==='payload-manifest.json'||listed.has(file.path)||!content||content.length!==file.bytes||sha256(content)!==file.sha256)throw Error('La huella de un archivo no coincide con el manifiesto.');
  listed.add(file.path);
 }
 for(const required of ['server/src/main.mjs','dist/index.html','desktop/runtime-catalog.json','package.json'])if(!files.has(required))throw Error('Falta un componente obligatorio en la actualización: '+required);
 const pkg=JSON.parse(files.get('package.json')!.toString('utf8'));
 if(pkg.name!=='resumen-labs-runtime'||pkg.version!==release.version||pkg.type!=='module'||pkg.private!==true)throw Error('La versión interna de la aplicación no coincide con la actualización firmada.');
 return {manifest,files};
}
async function ordinary(file:string,max:number){const item=await lstat(file);if(!item.isFile()||item.isSymbolicLink()||item.size>max)throw Error('La actualización necesita archivos normales dentro del tamaño permitido.');return readFile(file);}
export async function verifyAndExtractUpdate(packagePath:string,envelopePath:string,destination:string,publicKey=UPDATE_PUBLIC_KEY):Promise<{manifest:UpdateManifest;files:number}>{
 const manifest=verifyEnvelope(JSON.parse((await ordinary(envelopePath,32000)).toString('utf8')),publicKey);
 const inspected=inspectUpdatePackage(await ordinary(packagePath,MAX_UPDATE_BYTES),manifest);
 // Verify everything before creating output, and never overwrite a prior folder.
 await mkdir(destination,{recursive:false});
 try{
  for(const [relative,content] of inspected.files){const target=path.join(destination,...relative.split('/'));await mkdir(path.dirname(target),{recursive:true});await writeFile(target,content,{flag:'wx',mode:0o600});}
  return {manifest,files:inspected.files.size};
 }catch(error){await rm(destination,{recursive:true,force:true});throw error;}
}
