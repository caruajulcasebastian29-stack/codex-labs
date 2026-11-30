// Reuse precisely identified model evidence, never pretend it ran again.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const BASELINE_SOURCE_COMMIT='4b3ecf4624c949d9b79ece529d7b17b9de7a2f7c';
export const MODEL_REPORT_COMMIT='54a7da96199310256a54d860e200d60b0cb7da35';
export const MODEL_REPORT_SHA256='a31c58c2dcfb5fe1691807e0c1a020b7bb8cd5f12968a61ed7e60e8dd3eb9237';
const REPORT_PATH='entregas/validacion-windows.json';
const WORKFLOW_URL='https://github.com/Jhonneyri/proyecto-codex/actions/runs/42356409465';
const ROOT='Resumen-Labs/';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const MODELS=new Map([
 ['qwen2.5:3b','357c53fb659c5076de1d65ccb0b397446227b71a42be9d1603d46168015c9e4b'],
 ['qwen2.5vl:3b','fb90415cde1ef08aa669ae74b082d49b158729b6db1ab183c941417d507e71a1']
]);
const VERIFIED_FLAGS=['pythonPackagesVerified','componentsPreparedVerified','realModelLoadingVerified','realDialogueCitationsVerified','voiceSynthesisVerified','referenceStagesVerified'];
function insist(condition,message){if(!condition)throw Error('Cannot reuse model evidence: '+message);}
function git(repo,args,input){return execFileSync('git',['-C',repo,...args],{input,maxBuffer:32*1024*1024,stdio:['pipe','pipe','pipe']});}
function productionFile(name){
 if(!name.startsWith(ROOT))return false;
 const relative=name.slice(ROOT.length);
 return /^(?:server|shared|client)\//.test(relative)||/^package[^/]*\.json$/.test(relative)||
  (relative.startsWith('desktop/')&&!/\.md$/i.test(relative)&&!/^desktop\/dist\//.test(relative)&&!/^desktop\/test-[^/]*\.ps1$/.test(relative));
}
function runtimeFiles(repo,commit){
 const rows=git(repo,['ls-tree','-r','-z','--full-tree',commit,'--',ROOT]).toString('utf8').split('\0').filter(Boolean).map(row=>{
  const match=/^(\d+) (\w+) ([a-f0-9]+)\t(.+)$/.exec(row);insist(match,'invalid Git tree entry');
  return {mode:match[1],type:match[2],oid:match[3],name:match[4]};
 }).filter(row=>productionFile(row.name)).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0);
 insist(rows.length>0,'production inventory is empty');
 for(const row of rows)insist(row.type==='blob'&&['100644','100755'].includes(row.mode),'unsupported production entry '+row.name);
 const blobs=git(repo,['cat-file','--batch'],rows.map(row=>row.oid).join('\n')+'\n');let cursor=0;
 const result=new Map();
 for(const row of rows){
  const end=blobs.indexOf(10,cursor);insist(end>=cursor,'incomplete Git blob header');
  const header=blobs.subarray(cursor,end).toString('ascii'),match=/^([a-f0-9]+) blob (\d+)$/.exec(header);
  insist(match&&match[1]===row.oid,'unexpected Git blob');const size=Number(match[2]);cursor=end+1;
  insist(Number.isSafeInteger(size)&&cursor+size<blobs.length&&blobs[cursor+size]===10,'incomplete Git blob');
  result.set(row.name,{mode:row.mode,bytes:Buffer.from(blobs.subarray(cursor,cursor+size))});cursor+=size+1;
 }
 insist(cursor===blobs.length,'unexpected trailing Git blob output');return result;
}
function replaceExactlyOnce(text,from,to,name){
 insist(text.split(from).length===2,'the approved literal timeout change is not exact in '+name);
 return text.replace(from,to);
}

/** Pure strict comparison used by the verifier and its negative regression tests. */
export function assertRuntimeEquivalent(baseline,current){
 const names=[...baseline.keys()].sort(),currentNames=[...current.keys()].sort();
 insist(JSON.stringify(names)===JSON.stringify(currentNames),'production files were added or removed');
 const descriptors=[],approvedChanges=[];
 for(const name of names){
  const original=baseline.get(name),candidate=current.get(name);
  insist(original.mode===candidate.mode,'production file mode changed: '+name);
  let normalized=candidate.bytes;
  if(!original.bytes.equals(candidate.bytes)){
   let text=candidate.bytes.toString('utf8'),change;
   insist(Buffer.from(text,'utf8').equals(candidate.bytes),'changed production file is not UTF-8: '+name);
   if(name===ROOT+'server/src/ollama-http.ts'){
    text=replaceExactlyOnce(text,'const DEFAULT_TIMEOUT_MS=10*60*1000;\nconst MAX_TIMEOUT_MS=20*60*1000;','const MAX_TIMEOUT_MS=10*60*1000;',name);
    text=replaceExactlyOnce(text,'timeoutMs=signal?DEFAULT_TIMEOUT_MS:5000','timeoutMs=signal?MAX_TIMEOUT_MS:5000',name);
    change='Raise allowed HTTP deadline to 1200 seconds while retaining the 600-second default';
   }else if(name===ROOT+'server/src/vision.ts'){
    text=replaceExactlyOnce(text,'options:{temperature:0,num_ctx:4096,num_predict:1000}},signal,900000);','options:{temperature:0,num_ctx:4096,num_predict:1000}},signal);',name);
    change='Allow 900 seconds for the same visual request';
   }else insist(false,'production bytes changed: '+name);
   normalized=Buffer.from(text,'utf8');
   insist(original.bytes.equals(normalized),'production changes exceed the approved timeout literals: '+name);
   approvedChanges.push({path:name,change,baselineSha256:sha(original.bytes),sourceSha256:sha(candidate.bytes)});
  }
  descriptors.push({path:name,mode:original.mode,sha256:sha(normalized)});
 }
 return {runtimeFingerprint:sha(Buffer.from(JSON.stringify({version:1,files:descriptors}))),productionFileCount:names.length,approvedChanges};
}

/** Structural checks supplement the independently pinned original report bytes. */
export function assertModelReport(report){
 insist(report.sourceCommit===BASELINE_SOURCE_COMMIT&&report.workflowUrl===WORKFLOW_URL,'wrong original source or workflow');
 insist(report.success===false&&report.installerPublished===false&&report.narrativeQualityVerified===false,'original report scope differs');
 insist(report.failedStep==='Launcher stops its owned engine through private authorization'&&report.error==='The owned engine did not close cleanly through its launcher.','unexpected original overall failure');
 insist(Array.isArray(report.checks),'missing original checks');
 const failures=report.checks.filter(check=>check.status!=='passed');
 insist(failures.length===1&&failures[0].status==='failed'&&failures[0].name===report.failedStep&&failures[0].elapsedMs<25000,'an additional check failed or the original failure timed out');
 for(const flag of VERIFIED_FLAGS)insist(report[flag]===true,'missing original '+flag);
 insist(report.testResults?.passed===291&&report.testResults.failed===0&&report.testResults.skipped===3&&report.testResults.failures?.length===0,'original test results differ');
 insist(report.workflowSteps?.installedSmoke==='failure'&&Object.entries(report.workflowSteps).every(([step,status])=>step==='installedSmoke'||status==='success'),'another original workflow step failed');
 const citations=report.dialogueCitations;
 insist(citations?.success===true&&citations.realDialogueCitationsVerified===true&&citations.globalReferenceCheckVerified===true&&citations.syntheticInput===true&&citations.narrativeQualityVerified===false&&citations.modelDigest===MODELS.get('qwen2.5:3b'),'continuity citation proof is missing');
 insist(citations.results?.length===2&&citations.results.reduce((total,result)=>total+result.analyzedWindows,0)===3,'continuity did not cover the original windows and blocks');
 insist(Array.isArray(report.modelStages)&&report.modelStages.length===2,'both actual model stages are required');
 for(const [model,digest] of MODELS){
  const matches=report.modelStages.filter(stage=>stage.model===model);insist(matches.length===1,'missing or repeated model '+model);
  const stage=matches[0];
  insist(stage.success===true&&stage.referenceStagesVerified===true&&stage.syntheticInput===true&&stage.narrativeQualityVerified===false&&stage.modelDigest===digest,'invalid original model stage '+model);
  insist(stage.phases?.length>0&&stage.phases.every(phase=>phase.status==='passed')&&stage.mapEvents?.length>0&&stage.scriptSegments?.length>0&&stage.highlightCandidates?.length>0,'incomplete original inference '+model);
 }
 const vision=report.modelStages.find(stage=>stage.model==='qwen2.5vl:3b'),samples=vision.visualSamples;
 insist(vision.visualInferenceVerified===true&&vision.blankSampleGuardVerified===true&&vision.visualDescription?.modelInvoked===true,'missing actual image inference or uniform-sample guard');
 insist(samples?.count===3&&samples.distinctFrames===true&&samples.sha256?.length===3&&new Set(samples.sha256).size===3&&samples.sha256.every(value=>/^[a-f0-9]{64}$/.test(value)),'three distinct actual visual frames are required');
 insist(report.voiceSynthesis?.voice==='es_ES-davefx-medium'&&report.voiceSynthesis.sampleRate===22050&&report.voiceSynthesis.durationSeconds>0,'missing measured real Spanish voice');
 for(const id of ['python','whisper','voice','ollama','story-model'])insist(report.mainComponents?.some(component=>component.id===id&&component.ready===true),'missing prepared original component '+id);
}

export function verifyReusedModelEvidence(sourceCommit,{repo=fileURLToPath(new URL('../../',import.meta.url))}={}){
 insist(typeof sourceCommit==='string'&&/^[a-f0-9]{40}$/.test(sourceCommit),'a full source commit is required');
 const bytes=git(repo,['show',MODEL_REPORT_COMMIT+':'+REPORT_PATH]);
 insist(sha(bytes)===MODEL_REPORT_SHA256,'the original model report hash differs');
 const modelEvidence=JSON.parse(bytes.toString('utf8'));assertModelReport(modelEvidence);
 const comparison=assertRuntimeEquivalent(runtimeFiles(repo,BASELINE_SOURCE_COMMIT),runtimeFiles(repo,sourceCommit));
 return {schemaVersion:1,mode:'reused-prior-real-model-inference',performedThisRun:false,sourceCommit,baselineSourceCommit:BASELINE_SOURCE_COMMIT,reportCommit:MODEL_REPORT_COMMIT,reportSha256:MODEL_REPORT_SHA256,workflowUrl:WORKFLOW_URL,...comparison,verifiedFlags:[...VERIFIED_FLAGS],originalOverallSuccess:false,scope:'Prior real model inference on short synthetic inputs, accepted only for identical production code or the two explicit deadline extensions. The original run failed its attached-process shutdown harness check; fresh Windows installation, update, shutdown and uninstall checks are still required. This is not current-run inference, full-movie validation or narrative/visual quality approval.',modelEvidence};
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 try{
  insist(process.argv.length===4,'usage: node scripts/model-evidence.mjs SOURCE_COMMIT OUTPUT_JSON');
  const proof=verifyReusedModelEvidence(process.argv[2]),output=path.resolve(process.argv[3]);
  await mkdir(path.dirname(output),{recursive:true});await writeFile(output,JSON.stringify(proof,null,2)+'\n');
  console.log(JSON.stringify({mode:proof.mode,performedThisRun:proof.performedThisRun,sourceCommit:proof.sourceCommit,runtimeFingerprint:proof.runtimeFingerprint,reportSha256:proof.reportSha256,approvedChanges:proof.approvedChanges}));
 }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
}
