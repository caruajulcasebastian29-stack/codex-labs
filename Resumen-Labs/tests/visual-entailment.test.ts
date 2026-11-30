import {it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {VisualEntailment,ENTAILMENT_METHOD,EVIDENCE_POLICY,EVIDENCE_ARTIFACTS,type EvidenceRunner} from '../server/src/visual-entailment';
const signal=()=>new AbortController().signal,hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const observation={description:'Una puerta está cerrada.',uncertainties:[]},premise=observation.description,hypothesis='La puerta está cerrada.';
const identity={schemaVersion:1,method:ENTAILMENT_METHOD,policy:EVIDENCE_POLICY,modelSha256:EVIDENCE_ARTIFACTS[0].sha256};
const scored=(change:Record<string,unknown>={})=>({...identity,status:'scored',relationConflict:false,sentenceCount:1,topics:[],witnesses:[],tokens:20,premiseSha256:hash(premise),hypothesisSha256:hash(hypothesis),entailment:.95,neutral:.03,contradiction:.02,raw:{entailment:.95,neutral:.03,contradiction:.02},...change});
function fixture(reply:unknown){const runner=vi.fn<EvidenceRunner>(async()=>JSON.stringify(reply));return {runner,checker:new VisualEntailment(runner,()=>({python:'/private/python',directory:'/private/models'}))};}
it('derives approval from probabilities and preserves both complete comparison texts',async()=>{
 const {runner,checker}=fixture(scored());expect(await checker.assess(observation,hypothesis,signal())).toMatchObject({supported:true,entailment:.95});expect(JSON.parse(runner.mock.calls[0][2])).toEqual({mode:'verify',observation,hypothesis,modelDirectory:'/private/models'});
});
it.each([
 [.74,.20,.06,false], [.75,.20,.05,true], [.4,.4,.2,false], [.1,.1,.8,false], [.01,.98,.01,false],
])('requires minimum support and a clear lead over neutral/contradiction: %s',async(entailment,neutral,contradiction,expected)=>{
 const {checker}=fixture(scored({entailment,neutral,contradiction}));expect((await checker.assess(observation,hypothesis,signal())).supported).toBe(expected);
});
it.each([
 {premiseSha256:'0'.repeat(64)}, {hypothesisSha256:'0'.repeat(64)}, {modelSha256:'0'.repeat(64)}, {tokens:513}, {tokens:2}, {entailment:1.2}, {entailment:null}, {entailment:.9,neutral:.9}, {supported:true}, {status:'unknown'},
])('rejects stale input, wrong weights, invalid lengths/probabilities and generated flags %j',async(change)=>{
 const {checker}=fixture(scored(change));await expect(checker.assess(observation,hypothesis,signal())).rejects.toThrow();
});
it('refuses long context instead of approving a silently truncated prefix',async()=>{
 const {checker}=fixture({...identity,status:'too-long',tokens:750,premiseSha256:hash(premise),hypothesisSha256:hash(hypothesis)});expect(await checker.assess(observation,hypothesis,signal())).toEqual({supported:false,tokens:750});
});
const multiple={description:'La puerta está cerrada. Una persona está junto a ella.',uncertainties:['No se identifica a la persona.']};
const multiplePremise=multiple.description+'\nLimitaciones de la observación: '+JSON.stringify(multiple.uncertainties);
const witnesses=[{text:'La puerta está cerrada.',start:0,end:'La puerta está cerrada.'.length,tokens:30,entailment:.98,neutral:.01,contradiction:.01,raw:{entailment:.98,neutral:.01,contradiction:.01}},{text:'Una persona está junto a ella.',start:multiple.description.indexOf('Una'),end:multiple.description.length,tokens:35,entailment:.1,neutral:.8,contradiction:.1,raw:{entailment:.1,neutral:.8,contradiction:.1}}];
for(const w of witnesses)Object.assign(w,{denial:false,topics:[{...w.raw,raw:{...w.raw},tokens:20}]});
const passage=(change:Record<string,unknown>={})=>scored({tokens:60,sentenceCount:2,topics:['puerta'],premiseSha256:hash(multiplePremise),entailment:.64,neutral:.25,contradiction:.11,witnesses,...change});
it('requires a precise supporting statement and full-context agreement without lowering minimum support',async()=>{
 const {checker}=fixture(passage());expect(await checker.assess(multiple,hypothesis,signal())).toMatchObject({supported:true,source:'sentence',witness:'La puerta está cerrada.',entailment:.98,context:{entailment:.64}});
 const weak=fixture(passage({witnesses:witnesses.map(w=>({...w,entailment:.64,neutral:.25,contradiction:.11}))}));expect((await weak.checker.assess(multiple,hypothesis,signal())).supported).toBe(false);
});
it('does not cherry-pick a positive statement when the full context is neutral or contradictory',async()=>{
 const {checker}=fixture(passage({entailment:.1,neutral:.8,contradiction:.1}));expect((await checker.assess(multiple,hypothesis,signal())).supported).toBe(false);
});
it('cannot manufacture support by adding observation-limit metadata to unsupported raw facts',async()=>{
 const {checker}=fixture(scored({raw:{entailment:.4,neutral:.55,contradiction:.05}}));expect((await checker.assess(observation,hypothesis,signal())).supported).toBe(false);
});
it('does not overrule a contradictory raw passage with a favorable statement or annotation',async()=>{
 const {checker}=fixture(passage({entailment:.95,neutral:.03,contradiction:.02,raw:{entailment:.42,neutral:.02,contradiction:.56}}));expect((await checker.assess(multiple,hypothesis,signal())).supported).toBe(false);
});
it('rejects malformed raw-fact scores as well as the qualified scores',async()=>{
 const {checker}=fixture(scored({raw:{entailment:.9,neutral:.9,contradiction:.1}}));await expect(checker.assess(observation,hypothesis,signal())).rejects.toThrow();
});
it('refuses a high-confidence contradiction anywhere even when the full passage and another statement support the claim',async()=>{
 const {checker}=fixture(passage({entailment:.95,neutral:.03,contradiction:.02,witnesses:[witnesses[0],{...witnesses[1],entailment:.02,neutral:.03,contradiction:.95}]}));expect(await checker.assess(multiple,hypothesis,signal())).toMatchObject({supported:false,contradicted:true});
});
it.each([
 {value:[witnesses[0]]}, {value:[witnesses[1],witnesses[0]]}, {value:[{...witnesses[0],text:'Texto cambiado.'},witnesses[1]]}, {value:[{...witnesses[0],entailment:.9,neutral:.9},witnesses[1]]},
])('rejects omitted, reordered, rewritten or invalid statement evidence',async({value})=>{
 const {checker}=fixture(passage({witnesses:value}));await expect(checker.assess(multiple,hypothesis,signal())).rejects.toThrow();
});
it('abstains if there are too many facts instead of silently checking only selected sentences',async()=>{
 const {checker}=fixture({...identity,status:'too-many-facts',tokens:500,sentenceCount:40,premiseSha256:hash(premise),hypothesisSha256:hash(hypothesis)});expect(await checker.assess(observation,hypothesis,signal())).toEqual({supported:false,tokens:500});
});
it('preflights an actual compatible classifier identity and successful load',async()=>{
 const {checker}=fixture({...identity,ready:true});await checker.assertReady(signal());const bad=fixture({...identity,ready:false});await expect(bad.checker.assertReady(signal())).rejects.toThrow();
});
it('honors cancellation and bounds full text before sending private content to any worker',async()=>{
 const {checker,runner}=fixture(scored());const controller=new AbortController();controller.abort();await expect(checker.assess(observation,hypothesis,controller.signal)).rejects.toThrow();await expect(checker.assess({description:'a'.repeat(1801),uncertainties:[]},hypothesis,signal())).rejects.toThrow();await expect(checker.assess(observation,'a'.repeat(4001),signal())).rejects.toThrow();expect(runner).not.toHaveBeenCalled();
});
it.each([{python:undefined,directory:'/private/models'},{python:'/private/python',directory:undefined},{python:'python',directory:'/private/models'},{python:'/private/python',directory:'models'}])('requires prepared private absolute paths: %j',async(environment)=>{
 const runner=vi.fn<EvidenceRunner>(),checker=new VisualEntailment(runner,()=>environment);await expect(checker.assess(observation,hypothesis,signal())).rejects.toThrow(/Prepara/);expect(runner).not.toHaveBeenCalled();
});

it('does not let facts about other objects veto a supported claim',async()=>{
 const unrelated={...witnesses[1],entailment:.02,neutral:.03,contradiction:.95,raw:{entailment:.02,neutral:.03,contradiction:.95},topics:[{entailment:.02,neutral:.03,contradiction:.95,raw:{entailment:.02,neutral:.03,contradiction:.95},tokens:20}]};
 expect(await fixture(passage({entailment:.95,neutral:.03,contradiction:.02,witnesses:[witnesses[0],unrelated]})).checker.assess(multiple,hypothesis,signal())).toMatchObject({supported:true,contradicted:false});
});
it('keeps the contradiction veto when topic relevance is uncertain',async()=>{
 const uncertain={...witnesses[1],entailment:.02,neutral:.03,contradiction:.95,topics:[{entailment:.1,neutral:.8,contradiction:.1,raw:{entailment:.1,neutral:.8,contradiction:.1},tokens:20}]};
 expect((await fixture(passage({witnesses:[witnesses[0],uncertain]})).checker.assess(multiple,hypothesis,signal())).supported).toBe(false);
});
it('rejects fabricated topic labels or omitted per-topic checks',async()=>{
 await expect(fixture(passage({topics:['invented']})).checker.assess(multiple,hypothesis,signal())).rejects.toThrow();
 await expect(fixture(passage({witnesses:witnesses.map(w=>({...w,topics:[]}))})).checker.assess(multiple,hypothesis,signal())).rejects.toThrow();
});

it('cannot approve a measured opposing relation even when neural support is high',async()=>{
 expect((await fixture(scored({relationConflict:true})).checker.assess(observation,hypothesis,signal())).supported).toBe(false);
});

it('retains explicit denial even if a presence-only topic probe also returns contradiction',async()=>{
 const denial={...witnesses[1],denial:true,entailment:.02,neutral:.03,contradiction:.95,raw:{entailment:.02,neutral:.03,contradiction:.95},topics:[{entailment:.02,neutral:.03,contradiction:.95,raw:{entailment:.02,neutral:.03,contradiction:.95},tokens:20}]};
 expect((await fixture(passage({entailment:.95,neutral:.03,contradiction:.02,witnesses:[witnesses[0],denial]})).checker.assess(multiple,hypothesis,signal())).supported).toBe(false);
});
