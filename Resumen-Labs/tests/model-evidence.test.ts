import {beforeAll,describe,expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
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
const fixture=path.resolve('tests/fixtures/model-evidence');
function source(label:string,name:string){return readFileSync(path.join(fixture,label+'-'+path.basename(name)+'.txt'));}
function altered(entries:Map<string,Entry>,name:string,change:(text:string)=>string){const copy=new Map(entries),entry=copy.get(name)!;copy.set(name,{...entry,bytes:Buffer.from(change(entry.bytes.toString('utf8')))});return copy;}
beforeAll(async()=>{
 verifier=await import(pathToFileURL(path.resolve('scripts/model-evidence.mjs')).href) as Verifier;
 const paths=['Resumen-Labs/server/src/ollama-http.ts','Resumen-Labs/server/src/vision.ts','Resumen-Labs/server/src/story.ts'];
 baseline=new Map(paths.map(name=>[name,{mode:'100644',bytes:source('baseline',name)}]));
 current=new Map(paths.map(name=>[name,{mode:'100644',bytes:source('extended',name)}]));
 const bytes=readFileSync(path.join(fixture,'report.json'));expect(createHash('sha256').update(bytes).digest('hex')).toBe(verifier.MODEL_REPORT_SHA256);originalReport=JSON.parse(bytes.toString('utf8'));const manifest=JSON.parse(readFileSync(path.join(fixture,'manifest.json'),'utf8'));for(const [file,entry] of Object.entries(manifest) as [string,{sha256:string}][])expect(createHash('sha256').update(readFileSync(path.join(fixture,file))).digest('hex')).toBe(entry.sha256);
});

describe('strict provenance for reused real model evidence',()=>{
 it('accepts the pinned historical report only within its original failed-run scope',()=>{
  expect(()=>verifier.assertModelReport(originalReport)).not.toThrow();expect(originalReport.success).toBe(false);expect(originalReport.installerPublished).toBe(false);
 });
 it('refuses to reuse historical inference when its exact Git objects are absent',()=>{
  // The public repository intentionally has a fresh history. Fixtures are only
  // unit-test inputs; they must never substitute for real provenance in CLI.
  const commit=execFileSync('git',['-C',repo,'rev-parse','HEAD']).toString().trim();
  expect(()=>verifier.verifyReusedModelEvidence(commit,{repo})).toThrow();
 });
 it('accepts only the two exact approved timeout transformations in fixtures',()=>{
  expect(verifier.assertRuntimeEquivalent(baseline,current).approvedChanges).toHaveLength(2);expect(verifier.assertRuntimeEquivalent(baseline,baseline).approvedChanges).toHaveLength(0);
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
