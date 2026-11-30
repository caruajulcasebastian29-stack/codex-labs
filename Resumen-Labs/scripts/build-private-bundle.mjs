// Developer release tool. The signing key stays outside the repository and is
// never included in the private update. Run with node --import tsx.
import {createHash,createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {mkdir,readFile,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {UPDATE_PUBLIC_KEY,UPDATE_SITE_URL} from '../shared/src/update-key.ts';
import {inspectUpdatePackage,verifyEnvelope} from '../server/src/update-package.ts';

const root=fileURLToPath(new URL('..',import.meta.url)),args={};
for(let i=2;i<process.argv.length;i+=2){
 const name=process.argv[i];if(!['--key','--source','--zip','--out'].includes(name)||!process.argv[i+1]||args[name])throw Error('Use --key PATH --source COMMIT --zip PATH --out PATH.');
 args[name]=process.argv[i+1];
}
if(!args['--key']||!args['--zip']||!args['--out']||!/^[a-f0-9]{40}$/.test(args['--source']??''))throw Error('An external signing key, source commit, application ZIP and output path are required.');
const keyPath=await realpath(args['--key']);
if(keyPath.startsWith(path.resolve(root,'..')+path.sep))throw Error('The release signing key must be outside the repository.');
const key=createPrivateKey(await readFile(keyPath));
if(createPublicKey(key).export({type:'spki',format:'pem'})!==UPDATE_PUBLIC_KEY)throw Error('The signing key does not match the installed application trust key.');
const archive=await readFile(args['--zip']),version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// The installed 0.8 worker requires this canonical URL in signed metadata.
// Offline updates never request it and do not require a published website.
const manifest={schemaVersion:1,appId:'resumen-labs-local-v1',version,platform:'windows-x64',launcherProtocol:2,sourceCommit:args['--source'],createdAt:new Date().toISOString(),package:{url:UPDATE_SITE_URL+'updates/app-'+version+'.zip',sha256:hash(archive),bytes:archive.length}};
const raw=Buffer.from(JSON.stringify(manifest)),envelope={manifest:raw.toString('base64'),signature:sign(null,raw,key).toString('base64')};
inspectUpdatePackage(archive,verifyEnvelope(envelope));
const output=path.resolve(args['--out']);if(!output.endsWith('.rlupdate'))throw Error('The private update must have extension .rlupdate.');
await mkdir(path.dirname(output),{recursive:true});
const bytes=Buffer.from(JSON.stringify({kind:'resumen-labs-private-update-v1',envelope,package:archive.toString('base64')})+'\n');
await writeFile(output,bytes,{flag:'wx',mode:0o600});
await writeFile(output+'.sha256',hash(bytes)+'  '+path.basename(output)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({output,version,sourceCommit:manifest.sourceCommit,bytes:bytes.length,sha256:hash(bytes),distribution:'private-file',networkRequiredToApply:false}));
