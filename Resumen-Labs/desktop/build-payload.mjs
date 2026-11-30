import {build} from 'esbuild';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {access,copyFile,lstat,mkdir,readFile,readdir,rm,stat,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync} from 'node:zlib';

const root=fileURLToPath(new URL('..',import.meta.url));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');

function run(command,args){
 return new Promise((resolve,reject)=>{
  const child=spawn(command,args,{cwd:root,stdio:'inherit',windowsHide:true});
  child.once('error',reject);
  child.once('close',code=>code===0?resolve():reject(Error(`No se completó ${command}: salida ${code}.`)));
 });
}

async function buildClientAssets(){
 const candidates=[process.env.npm_execpath,path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js'),path.resolve(path.dirname(process.execPath),'..','lib','node_modules','npm','bin','npm-cli.js')];
 for(const candidate of [...new Set(candidates.filter(file=>file&&/npm-cli\.js$/i.test(file)))]){
  try{await access(candidate);}catch{continue;}
  await run(process.execPath,[candidate,'run','build']);return;
 }
 if(process.platform==='win32')throw Error('No se encontró npm-cli.js junto a Node. Compila la interfaz primero y usa --skip-client-build en el empaquetador.');
 await run('npm',['run','build']);
}

async function filesUnder(directory){
 const files=[];
 for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name,'en'))){
  const file=path.join(directory,entry.name);
  if(entry.isSymbolicLink())throw Error('El paquete no admite enlaces simbólicos: '+file);
  if(entry.isDirectory())files.push(...await filesUnder(file));else if(entry.isFile())files.push(file);
 }
 return files;
}

async function validatePreviousOutput(directory){
 try{
  if((await lstat(directory)).isSymbolicLink())throw Error('La carpeta de salida no puede ser un enlace simbólico.');
  const existing=await readdir(directory);if(!existing.length)return;
  const manifest=JSON.parse(await readFile(path.join(directory,'payload-manifest.json'),'utf8').catch(()=>'{"app":"unrelated"}'));
  if(manifest.app!=='Resumen Labs'||manifest.schemaVersion!==1||!Array.isArray(manifest.files))throw Error('La carpeta de salida contiene archivos que no pertenecen a un paquete anterior. No se sobrescribieron.');
  const actual=await filesUnder(directory),expected=new Set(['payload-manifest.json',...manifest.files.map(file=>file.path)]);
  if(actual.length!==expected.size||actual.some(file=>!expected.has(path.relative(directory,file).split(path.sep).join('/'))))throw Error('La carpeta de salida contiene archivos añadidos manualmente. No se sobrescribieron.');
  for(const file of manifest.files){
   const resolved=path.resolve(directory,file.path);
   if(!resolved.startsWith(directory+path.sep)||hash(await readFile(resolved))!==file.sha256)throw Error('El paquete de salida tiene modificaciones manuales. No se sobrescribieron.');
  }
 }catch(error){if(error.code!=='ENOENT')throw error;}
}

async function validatePreviousArchive(destination){
 try{if((await lstat(destination+'.sha256')).isSymbolicLink())throw Error('La huella de salida no puede ser un enlace simbólico.');}catch(error){if(error.code!=='ENOENT')throw error;}
 try{
  if((await lstat(destination)).isSymbolicLink())throw Error('El ZIP de salida no puede ser un enlace simbólico.');
  const bytes=await readFile(destination),checksum=await readFile(destination+'.sha256','utf8').catch(()=>'');
  if(checksum!==hash(bytes)+'  '+path.basename(destination)+'\n')throw Error('El ZIP de salida ya existe y no se reconoce como un artefacto anterior. No se sobrescribió.');
 }catch(error){
  if(error.code!=='ENOENT')throw error;
  try{await access(destination+'.sha256');throw Error('La huella de salida ya existe sin su ZIP. No se sobrescribió.');}catch(checksumError){if(checksumError.code!=='ENOENT')throw checksumError;}
 }
}

const crcTable=Array.from({length:256},(_,number)=>{
 let crc=number;for(let n=0;n<8;n++)crc=crc&1?0xedb88320^(crc>>>1):crc>>>1;return crc>>>0;
});
function crc32(bytes){let crc=0xffffffff;for(const byte of bytes)crc=crcTable[(crc^byte)&0xff]^(crc>>>8);return (crc^0xffffffff)>>>0;}

/** A deterministic ZIP made with Node alone, also usable on the Windows builder. */
async function zipDirectory(directory,destination){
 const localParts=[],centralParts=[];let offset=0,count=0;
 for(const file of await filesUnder(directory)){
  const name=Buffer.from(path.relative(directory,file).split(path.sep).join('/'),'utf8');
  const bytes=await readFile(file),compressed=deflateRawSync(bytes,{level:9}),checksum=crc32(bytes);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(0x0021,12);local.writeUInt32LE(checksum,14);local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(name.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(0x0021,14);central.writeUInt32LE(checksum,16);central.writeUInt32LE(compressed.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
  localParts.push(local,name,compressed);centralParts.push(central,name);offset+=local.length+name.length+compressed.length;count++;
 }
 const central=Buffer.concat(centralParts),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
 const zip=Buffer.concat([...localParts,central,end]);await mkdir(path.dirname(destination),{recursive:true});await writeFile(destination,zip);return {bytes:zip.length,sha256:hash(zip)};
}

async function licenseNotices(inputs){
 const directories=new Set();
 for(const input of inputs){
  const parts=input.split(path.sep).join('/').split('/'),index=parts.lastIndexOf('node_modules');
  if(index>=0&&parts[index+1])directories.add(path.resolve(root,...parts.slice(0,index+(parts[index+1].startsWith('@')?3:2))));
 }
 // The frontend bundle is already built by Vite, so its runtime licenses are
 // collected explicitly in addition to esbuild's backend dependency inputs.
 for(const name of ['react','react-dom','scheduler','lucide-react','tailwindcss'])directories.add(path.join(root,'node_modules',name));
 const notices=[];
 for(const directory of [...directories].sort()){
  let pkg;try{pkg=JSON.parse(await readFile(path.join(directory,'package.json'),'utf8'));}catch{continue;}
  const names=await readdir(directory);
  const license=names.find(name=>/^licen[cs]e(?:\.(?:txt|md))?$/i.test(name))||names.find(name=>/^copying(?:\.(?:txt|md))?$/i.test(name));
  notices.push(`${pkg.name} ${pkg.version}\nLicense: ${typeof pkg.license==='string'?pkg.license:JSON.stringify(pkg.license??'See upstream package')}\n${license?await readFile(path.join(directory,license),'utf8'):'Upstream package: https://www.npmjs.com/package/'+pkg.name}`);
 }
 return 'Resumen Labs: third-party runtime notices\n\n'+notices.join('\n\n------------------------------------------------------------\n\n')+'\n';
}

export async function buildPayload({outDir=path.join(root,'desktop','dist','payload'),zipPath=path.join(root,'desktop','dist','ResumenLabs-payload.zip'),buildClient=true}={}){
 outDir=path.resolve(outDir);zipPath=path.resolve(zipPath);
 if(outDir===root||root.startsWith(outDir+path.sep)||zipPath===outDir||zipPath.startsWith(outDir+path.sep))throw Error('Las rutas de salida no deben reemplazar el proyecto ni incluir el ZIP dentro del paquete.');
 await validatePreviousOutput(outDir);await validatePreviousArchive(zipPath);
 if(buildClient)await buildClientAssets();
 await access(path.join(root,'dist','index.html'));
 await rm(outDir,{recursive:true,force:true});await mkdir(path.join(outDir,'server','src'),{recursive:true});
 const bundled=await build({absWorkingDir:root,entryPoints:['server/src/main.ts'],outfile:path.join(outDir,'server','src','main.mjs'),bundle:true,platform:'node',format:'esm',target:'node22.12',minify:true,sourcemap:false,metafile:true,legalComments:'eof',banner:{js:"import {createRequire as __resumenCreateRequire} from 'node:module';const require=__resumenCreateRequire(import.meta.url);"}});
 for(const file of await filesUnder(path.join(root,'dist'))){
  if(file.endsWith('.map'))continue;
  const target=path.join(outDir,'dist',path.relative(path.join(root,'dist'),file));await mkdir(path.dirname(target),{recursive:true});await copyFile(file,target);
 }
 for(const file of await filesUnder(path.join(root,'server','python'))){
  if(!file.endsWith('.py')&&!/^requirements.*\.(?:txt|lock)$/.test(path.basename(file)))continue;
  const target=path.join(outDir,'server','python',path.relative(path.join(root,'server','python'),file));await mkdir(path.dirname(target),{recursive:true});await copyFile(file,target);
 }
 for(const directory of ['server/powershell']){
  try{
   for(const file of await filesUnder(path.join(root,directory))){
    const target=path.join(outDir,directory,path.relative(path.join(root,directory),file));await mkdir(path.dirname(target),{recursive:true});
    const bytes=await readFile(file),bom=Buffer.from([0xef,0xbb,0xbf]);
    await writeFile(target,file.endsWith('.ps1')&&!bytes.subarray(0,3).equals(bom)?Buffer.concat([bom,bytes]):bytes);
   }
  }catch(error){if(error.code!=='ENOENT')throw error;}
 }
 try{const catalog=path.join(root,'desktop','runtime-catalog.json');await access(catalog);await mkdir(path.join(outDir,'desktop'),{recursive:true});await copyFile(catalog,path.join(outDir,'desktop','runtime-catalog.json'));}catch(error){if(error.code!=='ENOENT')throw error;}
 const pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
 await writeFile(path.join(outDir,'package.json'),JSON.stringify({name:'resumen-labs-runtime',version:pkg.version,private:true,type:'module'},null,2)+'\n');
 await writeFile(path.join(outDir,'THIRD-PARTY-NOTICES.txt'),await licenseNotices(Object.keys(bundled.metafile.inputs)));
 const files=[];
 for(const file of await filesUnder(outDir)){
  const bytes=await readFile(file);files.push({path:path.relative(outDir,file).split(path.sep).join('/'),bytes:bytes.length,sha256:hash(bytes)});
 }
 const manifest={schemaVersion:1,app:'Resumen Labs',version:pkg.version,entryPoint:'server/src/main.mjs',minimumNodeVersion:'22.12.0',sourceLockSha256:hash(await readFile(path.join(root,'package-lock.json'))),files};
 await writeFile(path.join(outDir,'payload-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
 const archive=await zipDirectory(outDir,zipPath);await writeFile(zipPath+'.sha256',archive.sha256+'  '+path.basename(zipPath)+'\n');
 return {directory:outDir,archive:zipPath,files:files.length+1,uncompressedBytes:files.reduce((sum,file)=>sum+file.bytes,0)+(await stat(path.join(outDir,'payload-manifest.json'))).size,...archive};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const options={};
 for(let i=2;i<process.argv.length;i++){
  const arg=process.argv[i];
  if(arg==='--skip-client-build')options.buildClient=false;
  else if(arg==='--out'&&process.argv[i+1])options.outDir=process.argv[++i];
  else if(arg==='--zip'&&process.argv[i+1])options.zipPath=process.argv[++i];
  else throw Error('Opción de empaquetado desconocida: '+arg);
 }
 buildPayload(options).then(result=>console.log(JSON.stringify(result,null,2))).catch(error=>{console.error(error.message);process.exitCode=1;});
}
