// Publish only artifacts from the current successful Windows validation.
import {readFile,writeFile,access,mkdir,readdir,lstat,rm,copyFile} from 'node:fs/promises';
import {createPrivateKey,createPublicKey,createHash,sign} from 'node:crypto';
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {inspectUpdatePackage} from '../server/src/update-package.ts';
import {verifyReusedModelEvidence} from './model-evidence.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),site=path.resolve(root,'../site');
const [installerPath,payloadPath,reportPath,keyPath]=process.argv.slice(2);
if(!keyPath)throw Error('Required: tested installer, tested payload, Windows report and local signing-key path.');
const sha=b=>createHash('sha256').update(b).digest('hex');
const report=JSON.parse(await readFile(reportPath,'utf8'));
for(const flag of ['success','windowsExecutionVerified','realWebUpdateVerified','updateRollbackVerified','installerPublished'])if(report[flag]!==true)throw Error('Required Windows verification is missing: '+flag);
const modelFlags=['componentsPreparedVerified','realDialogueCitationsVerified','referenceStagesVerified'];
if(!modelFlags.every(flag=>report[flag]===true)){
 const expected=await verifyReusedModelEvidence(report.sourceCommit),given=report.reusedEvidence;
 if(!given||given.performedThisRun!==false||given.mode!==expected.mode||['sourceCommit','runtimeFingerprint','reportSha256'].some(key=>given[key]!==expected[key]))throw Error('The prior model evidence does not match the exact release source.');
}
if(!report.testResults?.passed||report.testResults.failed!==0||Object.values(report.workflowSteps).some(status=>status!=='success'))throw Error('The current application tests or workflow steps did not pass.');
const installer=await readFile(installerPath),payload=await readFile(payloadPath),record=report.publishedPayload;
if(!record||record.sourceCommit!==report.sourceCommit||report.publishedInstaller?.sourceCommit!==report.sourceCommit||sha(installer)!==report.installerSha256||sha(installer)!==report.publishedInstaller.sha256||sha(payload)!==record.sha256||payload.length!==record.bytes)throw Error('The release files differ from their tested artifacts.');
const key=createPrivateKey(await readFile(keyPath)),keySource=await readFile(path.join(root,'shared/src/update-key.ts'),'utf8');
if(createPublicKey(key).export({type:'spki',format:'pem'})!==JSON.parse(keySource.match(/UPDATE_PUBLIC_KEY = ("[^;]+")/)[1]))throw Error('The release key differs from the installed verification key.');
const version=record.version,url='https://jhonneyri.github.io/proyecto-codex/updates/app-'+version+'.zip';
const release={schemaVersion:1,appId:'resumen-labs-local-v1',version,platform:'windows-x64',launcherProtocol:2,sourceCommit:report.sourceCommit,createdAt:report.finishedAt,package:{url,sha256:sha(payload),bytes:payload.length}};
inspectUpdatePackage(payload,release);
const manifest=Buffer.from(JSON.stringify(release)),envelope={manifest:manifest.toString('base64'),signature:sign(null,manifest,key).toString('base64')};
const files=new Map();for(const name of ['index.html','app.js','style.css'])files.set(name,await readFile(path.join(site,name)));
files.set('.nojekyll',Buffer.alloc(0));files.set('downloads/ResumenLabs-Preparar.exe',installer);files.set('updates/app-'+version+'.zip',payload);files.set('updates/stable.json',Buffer.from(JSON.stringify(envelope,null,2)+'\n'));
const out=path.join(site,'published');
async function inventory(dir){let result=[];for(const entry of await readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);if(entry.isSymbolicLink())throw Error('The website output contains a symbolic link.');if(entry.isDirectory())result.push(...await inventory(file));else result.push(path.relative(out,file).split(path.sep).join('/'));}return result;}
try{
 const prior=JSON.parse(await readFile(path.join(out,'.site-build.json'),'utf8'));if(prior.kind!=='resumen-labs-public-site')throw Error('Unknown existing website output.');
 const actual=await inventory(out),expected=new Set(['.site-build.json',...prior.files.map(file=>file.path)]);
 if(actual.length!==expected.size||actual.some(name=>!expected.has(name)))throw Error('The website output contains manual files; they were preserved.');
 for(const file of prior.files)if(sha(await readFile(path.join(out,file.path)))!==file.sha256)throw Error('A website output was manually edited; it was preserved.');
 await rm(out,{recursive:true});
}catch(error){if(error.code!=='ENOENT')throw error;try{await access(out);throw Error('Unknown existing website output was preserved.');}catch(missing){if(missing.code!=='ENOENT')throw missing;}}
await mkdir(out,{recursive:true});
for(const [name,bytes] of files){const target=path.join(out,name);await mkdir(path.dirname(target),{recursive:true});await writeFile(target,bytes);}
const metadata={kind:'resumen-labs-public-site',version,sourceCommit:report.sourceCommit,windowsWorkflow:report.workflowUrl,files:[...files].map(([path,bytes])=>({path,bytes:bytes.length,sha256:sha(bytes)}))};
await writeFile(path.join(out,'.site-build.json'),JSON.stringify(metadata,null,2)+'\n');
console.log(JSON.stringify({directory:out,version,sourceCommit:report.sourceCommit,signedUpdate:true,publicDeploymentVerified:false}));
