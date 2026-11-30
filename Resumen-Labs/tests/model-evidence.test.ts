import {beforeAll,describe,expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

type Entry={mode:string;bytes:Buffer};
type Verifier={
 BASELINE_SOURCE_COMMIT:string;MODEL_REPORT_COMMIT:string;MODEL_REPORT_SHA256:string;
 verifyReusedModelEvidence:(commit:string,options?:{repo?:string})=>Record<string,any>;
 assertRuntimeEquivalent:(baseline:Map<string,Entry>,current:Map<string,Entry>)=>Record<string,any>;
 assertModelReport:(report:Record<string,any>)=>void;
};
const repo=path.resolve('..'),extended='184e29ef098213bb3fdadef3d89cae8820623515';
let verifier:Verifier,baseline:Map<string,Entry>,current:Map<string,Entry>,originalReport:Record<string,any>;
function source(commit:string,name:string){return execFileSync('git',['-C',repo,'show',commit+':'+name]);}
function altered(entries:Map<string,Entry>,name:string,change:(text:string)=>string){const copy=new Map(entries),entry=copy.get(name)!;copy.set(name,{...entry,bytes:Buffer.from(change(entry.bytes.toString('utf8')))});return copy;}
beforeAll(async()=>{
 verifier=await import(pathToFileURL(path.resolve('scripts/model-evidence.mjs')).href) as Verifier;
 const paths=['Resumen-Labs/server/src/ollama-http.ts','Resumen-Labs/server/src/vision.ts','Resumen-Labs/server/src/story.ts'];
 baseline=new Map(paths.map(name=>[name,{mode:'100644',bytes:source(verifier.BASELINE_SOURCE_COMMIT,name)}]));
 current=new Map(paths.map(name=>[name,{mode:'100644',bytes:source(extended,name)}]));
 originalReport=JSON.parse(source(verifier.MODEL_REPORT_COMMIT,'entregas/validacion-windows.json').toString('utf8'));
});

describe('strict provenance for reused real model evidence',()=>{
 it.each(['baseline','extended'])('accepts the pinned %s production revision without claiming a new model run',revision=>{
  const commit=revision==='baseline'?verifier.BASELINE_SOURCE_COMMIT:extended;
  const proof=verifier.verifyReusedModelEvidence(commit,{repo});
  expect(proof.sourceCommit).toBe(commit);expect(proof.performedThisRun).toBe(false);
  expect(proof.mode).toBe('reused-prior-real-model-inference');expect(proof.reportSha256).toBe(verifier.MODEL_REPORT_SHA256);
  expect(proof.originalOverallSuccess).toBe(false);expect(proof.modelEvidence.success).toBe(false);
  expect(proof.approvedChanges).toHaveLength(revision==='baseline'?0:2);expect(proof.productionFileCount).toBeGreaterThan(30);
 });
 it('gives exactly the same runtime fingerprint for the two approved timeout changes',()=>{
  expect(verifier.assertRuntimeEquivalent(baseline,current).runtimeFingerprint).toBe(verifier.assertRuntimeEquivalent(baseline,baseline).runtimeFingerprint);
 });
 it.each([
  ['Resumen-Labs/server/src/story.ts',(text:string)=>text.replace('num_ctx:8192','num_ctx:4096')],
  ['Resumen-Labs/server/src/vision.ts',(text:string)=>text.replace('num_predict:1000','num_predict:999')],
  ['Resumen-Labs/server/src/vision.ts',(text:string)=>text+'\n// Even an unrelated comment is outside this exact equivalence.\n'],
  ['Resumen-Labs/server/src/ollama-http.ts',(text:string)=>text.replace('DEFAULT_TIMEOUT_MS=10*60*1000','DEFAULT_TIMEOUT_MS=20*60*1000')]
 ])('rejects any additional production edit in %s',(name,change)=>{
  const modified=altered(current,name,change);expect(modified.get(name)!.bytes.equals(current.get(name)!.bytes)).toBe(false);
  expect(()=>verifier.assertRuntimeEquivalent(baseline,modified)).toThrow(/Cannot reuse model evidence/);
 });
 it('rejects added files, removed files and executable-mode changes',()=>{
  const added=new Map(current);added.set('Resumen-Labs/server/src/new.ts',{mode:'100644',bytes:Buffer.from('new code')});
  const removed=new Map(current);removed.delete('Resumen-Labs/server/src/story.ts');
  const mode=new Map(current),name='Resumen-Labs/server/src/story.ts';mode.set(name,{...mode.get(name)!,mode:'120000'});
  for(const modified of [added,removed,mode])expect(()=>verifier.assertRuntimeEquivalent(baseline,modified)).toThrow(/Cannot reuse model evidence/);
 });
 it('rejects missing real-model flags, changed model digests and an additional failed check',()=>{
  for(const mutation of [
   (report:Record<string,any>)=>{report.voiceSynthesisVerified=false;},
   (report:Record<string,any>)=>{report.modelStages[1].modelDigest='a'.repeat(64);},
   (report:Record<string,any>)=>{report.checks[0].status='failed';},
   (report:Record<string,any>)=>{report.modelStages[1].visualSamples.sha256[1]=report.modelStages[1].visualSamples.sha256[0];}
  ]){const changed=structuredClone(originalReport);mutation(changed);expect(()=>verifier.assertModelReport(changed)).toThrow(/Cannot reuse model evidence/);}
 });
});
