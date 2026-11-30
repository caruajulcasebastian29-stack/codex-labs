import {createHash} from 'node:crypto';
import {isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {runLocalNlp} from './local-nlp';
export const ENTAILMENT_METHOD='multilingual-minilm-nli-fp32' as const;
export const EVIDENCE_POLICY='raw-facts-topic-and-relation-witnesses' as const;
const revision='ca5daf3d11b6c4b3143b1f4602a2edfb64c3ad7e';
const base='https://huggingface.co/onnx-community/multilingual-MiniLMv2-L6-mnli-xnli-ONNX/resolve/'+revision+'/';
export const EVIDENCE_ARTIFACTS=[
 {filename:'model.onnx',url:base+'onnx/model.onnx',bytes:428150190,sha256:'95743cad9148e16eac551a13ddccd5cef2bd1e3a56e325451a5e9212fea30cc9'},
 {filename:'tokenizer.json',url:base+'tokenizer.json',bytes:17082832,sha256:'d0091a328b3441d754e481db5a390d7f3b8dabc6016869fd13ba350d23ddc4cd'},
] as const;
const identity={schemaVersion:z.literal(1),method:z.literal(ENTAILMENT_METHOD),policy:z.literal(EVIDENCE_POLICY),modelSha256:z.literal(EVIDENCE_ARTIFACTS[0].sha256)};
const Ready=z.object({...identity,ready:z.literal(true)}).strict();
const sha=z.string().regex(/^[a-f0-9]{64}$/),probability=z.number().finite().min(0).max(1);
const common={...identity,premiseSha256:sha,hypothesisSha256:sha,tokens:z.number().int().positive()};
const Scores=z.object({entailment:probability,neutral:probability,contradiction:probability}).strict();
const Measured=Scores.extend({raw:Scores}).strict();
const Witness=Measured.extend({denial:z.boolean(),topics:z.array(Measured.extend({tokens:z.number().int().min(3).max(512)})).max(24),text:z.string().trim().min(1).max(1800),start:z.number().int().nonnegative().max(1800),end:z.number().int().positive().max(1800),tokens:z.number().int().min(3).max(512)}).strict();
const Scored=Measured.extend({...common,status:z.literal('scored'),relationConflict:z.boolean(),tokens:z.number().int().min(3).max(512),sentenceCount:z.number().int().min(1).max(32),topics:z.array(z.string().min(1).max(80)).max(24),witnesses:z.array(Witness).max(32)}).strict();
const Result=z.discriminatedUnion('status',[Scored,z.object({...common,status:z.literal('too-long'),tokens:z.number().int().min(513)}).strict(),z.object({...common,status:z.literal('too-many-facts'),tokens:z.number().int().min(3).max(512),sentenceCount:z.number().int().min(33)}).strict()]);
const Observation=z.object({description:z.string().trim().min(1).max(1800).refine(t=>!t.includes('\0')),uncertainties:z.array(z.string().trim().min(1).max(300).refine(t=>!t.includes('\0'))).max(8)}).strict();
export type EvidenceObservation=z.infer<typeof Observation>;
export const observationPremise=(observation:EvidenceObservation)=>observation.description+(observation.uncertainties.length?'\nLimitaciones de la observación: '+JSON.stringify(observation.uncertainties):'');
export type EvidenceScore={supported:boolean;tokens:number;entailment?:number;neutral?:number;contradiction?:number;source?:'full'|'sentence';witness?:string;context?:z.infer<typeof Scores>;rawContext?:z.infer<typeof Scores>;raw?:z.infer<typeof Scores>;contradicted?:boolean;relationConflict?:boolean};
export interface EvidenceVerifier{assertReady(signal:AbortSignal):Promise<void>;assess(observation:EvidenceObservation,hypothesis:string,signal:AbortSignal):Promise<EvidenceScore>;}
export type EvidenceRunner=(python:string,helper:string,stdin:string,signal:AbortSignal)=>Promise<string>;
const helper=fileURLToPath(new URL('../python/verify_visual_evidence.py',import.meta.url));
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
/** Fixed classifier probabilities, not a generated acceptance flag. Neutral or
 * contradictory evidence cannot approve a crop. No text or token truncation. */
export class VisualEntailment implements EvidenceVerifier{
 constructor(private runner:EvidenceRunner=runLocalNlp,private environment:()=>{python?:string;directory?:string}=()=>({python:process.env.RESUMEN_SYNTAX_PYTHON,directory:process.env.RESUMEN_EVIDENCE_MODEL_DIR})){}
 private async request(body:Record<string,unknown>,signal:AbortSignal){
  signal.throwIfAborted();const {python,directory}=this.environment();
  if(!python||!directory||!isAbsolute(python)||!isAbsolute(directory)||python.includes('\0')||directory.includes('\0'))throw Error('Prepara la comprobación del guion desde «Preparar sincronización de imágenes».');
  const output=await this.runner(python,helper,JSON.stringify({...body,modelDirectory:directory}),signal);signal.throwIfAborted();
  if(Buffer.byteLength(output)>32768)throw Error('El comprobador devolvió demasiados datos.');
  try{return JSON.parse(output) as unknown;}catch{throw Error('El comprobador no devolvió una decisión completa.');}
 }
 async assertReady(signal:AbortSignal){Ready.parse(await this.request({mode:'check'},signal));}
 async assess(input:EvidenceObservation,hypothesis:string,signal:AbortSignal):Promise<EvidenceScore>{
  const observation=Observation.parse(input),premise=observationPremise(observation);z.string().min(1).max(4000).refine(s=>!s.includes('\0')).parse(hypothesis);
  const result=Result.parse(await this.request({mode:'verify',observation,hypothesis},signal));
  if(result.premiseSha256!==hash(premise)||result.hypothesisSha256!==hash(hypothesis))throw Error('La comparación no corresponde a la observación y la frase actuales.');
  if(result.status!=='scored')return {supported:false,tokens:result.tokens};
  if(result.sentenceCount===1&&result.witnesses.length!==0||result.sentenceCount>1&&result.witnesses.length!==result.sentenceCount)throw Error('Faltan afirmaciones de la observación completa.');
  if(result.witnesses.length){
   let end=0;
   for(const witness of result.witnesses){
    if(witness.start<end||witness.end<=witness.start||witness.end>observation.description.length||observation.description.slice(witness.start,witness.end)!==witness.text||observation.description.slice(end,witness.start).trim())throw Error('Las afirmaciones cambiaron, se reordenaron u omitieron parte de la observación.');
    end=witness.end;
   }
   if(observation.description.slice(end).trim())throw Error('Falta el final de la observación.');
  }
  if(new Set(result.topics).size!==result.topics.length||result.topics.some(t=>!hypothesis.includes(t))||result.witnesses.some(w=>w.topics.length!==result.topics.length))throw Error('Invalid topic scope.');
  const measured=[result,...result.witnesses,...result.witnesses.flatMap(w=>w.topics)],all=measured.flatMap(score=>[score,score.raw]);
  if(all.some(score=>Math.abs(score.entailment+score.neutral+score.contradiction-1)>1e-5))throw Error('El comprobador devolvió puntuaciones incoherentes.');
  const supports=(score:z.infer<typeof Measured>)=>score.entailment>=.75&&score.entailment-Math.max(score.neutral,score.contradiction)>=.2&&score.raw.entailment-Math.max(score.raw.neutral,score.raw.contradiction)>=.2;
  const contradicts=(s:z.infer<typeof Scores>)=>s.contradiction>=.75&&s.contradiction-Math.max(s.entailment,s.neutral)>=.2;
  const contradicted=contradicts(result)||contradicts(result.raw)||result.witnesses.some(w=>(contradicts(w)||contradicts(w.raw))&&(w.denial||!(result.topics.length&&w.topics.every(t=>contradicts(t)&&contradicts(t.raw)))));
  const context=Scores.parse({entailment:result.entailment,neutral:result.neutral,contradiction:result.contradiction});
  const witness=result.witnesses.filter(supports).sort((a,b)=>b.entailment-a.entailment)[0];
  const supported=!result.relationConflict&&result.entailment-Math.max(result.neutral,result.contradiction)>=.2&&result.raw.contradiction<=Math.max(result.raw.entailment,result.raw.neutral)&&!contradicted&&(supports(result)||!!witness);
  const selected=supported&&!supports(result)&&witness?witness:result;
  return {supported,tokens:result.tokens,entailment:selected.entailment,neutral:selected.neutral,contradiction:selected.contradiction,context,rawContext:result.raw,raw:selected.raw,contradicted,relationConflict:result.relationConflict,...(supported?{source:'text' in selected?'sentence' as const:'full' as const,...('text' in selected?{witness:selected.text}:{})}:{})};
 }
}
