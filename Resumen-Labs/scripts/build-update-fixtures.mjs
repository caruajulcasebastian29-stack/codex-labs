// Developer-only signed fixtures, never copied into the public update channel.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {deflateRawSync} from 'node:zlib';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const keyPath=process.argv[2];
if(!keyPath)throw Error('A local release signing key path is required. It must stay outside the repository.');
const key=createPrivateKey(await readFile(keyPath));
const publicSource=await readFile(path.join(root,'shared/src/update-key.ts'),'utf8');
const published=JSON.parse(publicSource.match(/UPDATE_PUBLIC_KEY = ("[^;]+")/)[1]);
if(createPublicKey(key).export({type:'spki',format:'pem'})!==published)throw Error('The signing key does not match the application verification key.');
const digest=b=>createHash('sha256').update(b).digest('hex');
const source=path.join(root,'desktop/dist/payload');
const original=JSON.parse(await readFile(path.join(source,'payload-manifest.json'),'utf8'));
const table=Array.from({length:256},(_,i)=>{let c=i;for(let b=0;b<8;b++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
const crc32=b=>{let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return(c^0xffffffff)>>>0;};
function zip(files){
 const locals=[],centrals=[];let offset=0;
 for(const [name,data] of [...files].sort(([a],[b])=>a.localeCompare(b,'en'))){
  const n=Buffer.from(name),packed=deflateRawSync(data,{level:9}),crc=crc32(data),h=Buffer.alloc(30),c=Buffer.alloc(46);
  h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(0x800,6);h.writeUInt16LE(8,8);h.writeUInt16LE(0x21,12);h.writeUInt32LE(crc,14);h.writeUInt32LE(packed.length,18);h.writeUInt32LE(data.length,22);h.writeUInt16LE(n.length,26);
  c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x800,8);c.writeUInt16LE(8,10);c.writeUInt16LE(0x21,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(packed.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(offset,42);
  locals.push(h,n,packed);centrals.push(c,n);offset+=h.length+n.length+packed.length;
 }
 const central=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.size,8);end.writeUInt16LE(files.size,10);end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,central,end]);
}
const directory=path.resolve(root,'../.github/update-fixtures');await mkdir(directory,{recursive:true});
for(const [name,version,broken] of [['candidate-0.8.1','0.8.1',false],['broken-0.8.2','0.8.2',true]]){
 const files=new Map();
 for(const descriptor of original.files)files.set(descriptor.path,await readFile(path.join(source,descriptor.path)));
 const pkg=JSON.parse(files.get('package.json').toString());pkg.version=version;files.set('package.json',Buffer.from(JSON.stringify(pkg,null,2)+'\n'));
 files.set('server/src/main.mjs',broken?Buffer.from("throw Error('Intentional signed failed-start fixture; never publish this package.');\n"):Buffer.concat([files.get('server/src/main.mjs'),Buffer.from('\n// Application update integration fixture '+version+'\n')]));
 const manifest={...original,version,files:[...files].map(([path,data])=>({path,bytes:data.length,sha256:digest(data)}))};
 files.set('payload-manifest.json',Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
 const bytes=zip(files),release={schemaVersion:1,appId:'resumen-labs-local-v1',version,platform:'windows-x64',launcherProtocol:2,sourceCommit:'0'.repeat(40),createdAt:'2026-11-07T00:00:00.000Z',package:{url:'https://jhonneyri.github.io/proyecto-codex/updates/app-'+version+'.zip',sha256:digest(bytes),bytes:bytes.length}};
 const raw=Buffer.from(JSON.stringify(release));
 await writeFile(path.join(directory,name+'.rlpkg'),bytes);
 await writeFile(path.join(directory,name+'.json'),JSON.stringify({manifest:raw.toString('base64'),signature:sign(null,raw,key).toString('base64')},null,2)+'\n');
 console.log(JSON.stringify({fixture:name,version,bytes:bytes.length,sha256:digest(bytes),syntheticSourceCommit:true,publicRelease:false}));
}
