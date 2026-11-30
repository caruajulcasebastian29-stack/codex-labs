import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {access,lstat,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {verifyEnvelope,inspectUpdatePackage,MAX_UPDATE_BYTES} from '../server/src/update-package.ts';
const desktop=fileURLToPath(new URL('.',import.meta.url)),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function ordinary(file,max=32*1024*1024){const info=await lstat(file);if(!info.isFile()||info.isSymbolicLink()||info.size>max)throw Error('Se necesita un archivo normal dentro del tamaño permitido: '+file);return readFile(file);}
export async function inspectPrivateBundle(file){
 const bytes=await ordinary(file,24*1024*1024),packet=JSON.parse(bytes.toString('utf8'));
 if(!packet||packet.kind!=='resumen-labs-private-update-v1'||Object.keys(packet).sort().join(',')!=='envelope,kind,package'||typeof packet.package!=='string'||packet.package.length>Math.ceil(MAX_UPDATE_BYTES/3)*4)throw Error('El archivo no es una actualización privada compatible.');
 const release=verifyEnvelope(packet.envelope),payload=Buffer.from(packet.package,'base64');
 if(payload.toString('base64')!==packet.package)throw Error('El paquete privado contiene una codificación no válida.');
 inspectUpdatePackage(payload,release);return {bytes,release,payload,envelope:packet.envelope};
}
async function previousOutput(output){
 try{
  const bytes=await ordinary(output),checksum=(await ordinary(output+'.sha256')).toString('utf8'),metadata=JSON.parse((await ordinary(output+'.metadata.json')).toString('utf8'));
  if(metadata.kind!=='resumen-labs-private-update-exe'||metadata.sha256!==sha(bytes)||checksum!==sha(bytes)+'  '+path.basename(output)+'\n')throw Error('La salida anterior tiene modificaciones manuales y se ha conservado.');
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  for(const suffix of ['', '.sha256','.metadata.json']){try{await access(output+suffix);}catch(missing){if(missing.code==='ENOENT')continue;throw missing;}throw Error('La salida contiene archivos desconocidos y se ha conservado: '+output+suffix);}
 }
}
async function compilerPath(explicit){
 const candidates=[explicit,process.env.MAKENSIS,...(process.platform==='win32'?[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean).map(base=>path.join(base,'NSIS','makensis.exe')):[path.resolve(desktop,'../../../tools/nsis/usr/bin/makensis')]),...(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(dir=>path.join(dir,process.platform==='win32'?'makensis.exe':'makensis'))];
 for(const file of candidates.filter(Boolean)){try{await access(file);return file;}catch{}}
 throw Error('No se encontró NSIS para compilar el actualizador.');
}
export async function buildPrivateUpdate({input,output=path.join(desktop,'dist','ResumenLabs-Actualizar.exe'),makensis}={}){
 if(!input)throw Error('Indica --input con el archivo de actualización privada firmado.');
 input=path.resolve(input);output=path.resolve(output);if(!output.toLowerCase().endsWith('.exe'))throw Error('La salida debe ser un archivo .exe.');
 const packet=await inspectPrivateBundle(input);await previousOutput(output);await mkdir(path.dirname(output),{recursive:true});
 const stage=await mkdtemp(path.join(path.dirname(output),'.private-update-')),compiler=await compilerPath(makensis),env={...process.env};
 if(!env.NSISDIR&&process.platform!=='win32'){const share=path.resolve(path.dirname(compiler),'../share/nsis');try{await access(path.join(share,'Include','MUI2.nsh'));env.NSISDIR=share;}catch{}}
 const inputs={};for(const name of ['private-update.ps1','private-update.nsi','find-installation.ps1','launch.ps1','apply-update.ps1','update-tools.ts','../server/src/update-package.ts','../shared/src/update-key.ts'])inputs[name]=await ordinary(path.join(desktop,name));
 const driver=inputs['private-update.ps1'],definition=inputs['private-update.nsi'];
 try{
  const bom=Buffer.from([239,187,191]),recovery=path.join(stage,'recovery');await mkdir(recovery);
  for(const name of ['private-update.ps1','find-installation.ps1','launch.ps1','apply-update.ps1']){const bytes=inputs[name];await writeFile(path.join(['launch.ps1','apply-update.ps1'].includes(name)?recovery:stage,name),bytes.subarray(0,3).equals(bom)?bytes:Buffer.concat([bom,bytes]));}
  await build({entryPoints:[path.join(desktop,'update-tools.ts')],outfile:path.join(recovery,'update-tools.mjs'),bundle:true,platform:'node',target:'node22',format:'esm',minify:true,banner:{js:"import {createRequire as __updateCreateRequire} from 'node:module'; const require=__updateCreateRequire(import.meta.url);"}});
  const repairFiles={};for(const name of ['launch.ps1','apply-update.ps1','update-tools.mjs'])repairFiles[name]=sha(await ordinary(path.join(recovery,name)));
  await writeFile(path.join(recovery,'files.json'),JSON.stringify(repairFiles));
  await writeFile(path.join(stage,'application.zip'),packet.payload);await writeFile(path.join(stage,'release.json'),JSON.stringify(packet.envelope));
  const temporary=path.join(stage,'ResumenLabs-Actualizar.exe'),flag=process.platform==='win32'?'/':'-';
  const defines={DRIVER_FILE:path.join(stage,'private-update.ps1'),DISCOVERY_FILE:path.join(stage,'find-installation.ps1'),RECOVERY_LAUNCHER_FILE:path.join(recovery,'launch.ps1'),RECOVERY_WORKER_FILE:path.join(recovery,'apply-update.ps1'),RECOVERY_TOOLS_FILE:path.join(recovery,'update-tools.mjs'),RECOVERY_CATALOG_FILE:path.join(recovery,'files.json'),PACKAGE_FILE:path.join(stage,'application.zip'),ENVELOPE_FILE:path.join(stage,'release.json'),OUTPUT_FILE:temporary,APP_VERSION:packet.release.version};
  await new Promise((resolve,reject)=>{const child=spawn(compiler,[flag+'INPUTCHARSET','UTF8',flag+'V2',...Object.entries(defines).map(([key,value])=>flag+'D'+key+'='+value),path.join(desktop,'private-update.nsi')],{env,stdio:'inherit',windowsHide:true});child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('No se pudo compilar el actualizador privado.')));});
  const bytes=await ordinary(temporary),offset=bytes.length>=64?bytes.readUInt32LE(60):0;
  if(bytes.toString('ascii',0,2)!=='MZ'||offset+6>bytes.length||bytes.readUInt32LE(offset)!==0x4550)throw Error('NSIS no produjo un ejecutable Windows válido.');
  if(sha(await ordinary(input))!==sha(packet.bytes))throw Error('Una entrada cambió durante la compilación.');
  for(const [name,bytes]of Object.entries(inputs))if(!(await ordinary(path.join(desktop,name))).equals(bytes))throw Error('Una entrada cambió durante la compilación: '+name);
  const metadata={schemaVersion:1,kind:'resumen-labs-private-update-exe',wrapperRevision:5,repairFiles,appId:'resumen-labs-local-v1',version:packet.release.version,sourceCommit:packet.release.sourceCommit,bytes:bytes.length,sha256:sha(bytes),packageSha256:packet.release.package.sha256,bundleSha256:sha(packet.bytes),driverSha256:sha(driver),definitionSha256:sha(definition),builtAt:new Date().toISOString(),executedOnWindows:false,downloadsModels:false};
  await rename(temporary,output);await writeFile(output+'.sha256',sha(bytes)+'  '+path.basename(output)+'\n');await writeFile(output+'.metadata.json',JSON.stringify(metadata,null,2)+'\n');return {file:output,...metadata};
 }finally{await rm(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const options={};
 for(let i=2;i<process.argv.length;i++){const arg=process.argv[i];if(['--input','--out','--makensis'].includes(arg)&&process.argv[i+1])options[arg==='--out'?'output':arg.slice(2)]=process.argv[++i];else throw Error('Opción no válida: '+arg);}
 console.log(JSON.stringify(await buildPrivateUpdate(options),null,2));
}
