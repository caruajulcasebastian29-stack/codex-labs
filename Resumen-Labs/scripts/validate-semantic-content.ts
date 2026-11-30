import {readFile,writeFile,rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {replaceFile} from '../server/src/atomic-files';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {OllamaSemanticModel,type SceneSampleInput} from '../server/src/semantic-model';
import {SpanishSyntax} from '../server/src/spanish-syntax';
import {validateTrailerPhrases} from '../server/src/trailer';
import {ollamaJson} from '../server/src/ollama-http';
import {VisualEntailment,EVIDENCE_POLICY} from '../server/src/visual-entailment';
if(process.argv[4])process.env.RESUMEN_SYNTAX_PYTHON=process.argv[4];
if(process.argv[5])process.env.RESUMEN_EVIDENCE_MODEL_DIR=process.argv[5];
const root=fileURLToPath(new URL('..',import.meta.url)),output=process.argv[2];
const started=Date.now(),signal=AbortSignal.timeout(60*60*1000),report:Record<string,unknown>={success:false,phase:'starting',startedAt:new Date().toISOString(),observations:[],checks:[],scope:'Real local vision inference on licensed film frames, packed as time-labelled strips: author titles excluded, narrated visible objects matched to images and unrelated images rejected. Not certification of whole-film comprehension, all actions, character identities or montage quality.'};
let forceShortReply=false;
const model=new OllamaSemanticModel(async(...args:Parameters<typeof ollamaJson>)=>{
 const induced=forceShortReply&&args[0]==='chat';if(induced){forceShortReply=false;const body=args[1] as any;args[1]={...body,options:{...body.options,num_predict:8}};}
 const result=await ollamaJson(...args);
 if(induced){report.inducedTruncation={done:result.done,reason:result.done_reason,outputTokens:result.eval_count};if(result.done_reason!=='length')throw Error('The low-budget real-model check did not produce the intended truncation.');}
 if(args[0]==='chat'){
  const body=args[1] as any,user=body.messages.find((message:any)=>message.role==='user');
  const trace={model:body.model,outputBudget:body.options?.num_predict,contextBudget:body.options?.num_ctx,doneReason:result.done_reason,...(body.think===false?{think:false}:{}),images:Array.isArray(user?.images)?user.images.length:0,...Object.fromEntries(['total_duration','load_duration','prompt_eval_count','prompt_eval_duration','eval_count','eval_duration'].filter(key=>typeof result[key]==='number').map(key=>[key,result[key]]))};
  ((report.inference??=[]) as unknown[]).push(trace);

 }
 return result;
},async()=>process.argv[3]||'ffmpeg');
async function checkpoint(phase:string){report.phase=phase;report.elapsedMs=Date.now()-started;if(output){const temp=output+'.'+randomUUID()+'.tmp';try{await writeFile(temp,JSON.stringify(report,null,2));await replaceFile(temp,output);}finally{await rm(temp,{force:true});}}console.log(JSON.stringify({phase,elapsedMs:report.elapsedMs}));}
try{
 await checkpoint('model-discovery');const catalog=JSON.parse(await readFile(path.join(root,'desktop/runtime-catalog.json'),'utf8')),name=catalog.models.vision;report.model=name;report.evidenceVerifier={method:'multilingual-minilm-nli-fp32',policy:EVIDENCE_POLICY,minimumStatementEntailment:.75,minimumContextMargin:.2,minimumMargin:.2};report.syntaxParser={method:'spacy-spanish-dependencies',model:'es_core_news_sm',version:'3.8.0'};
 const available=await model.models();if(!available.includes(name))throw Error('Prepare the installed local vision model before testing semantic content.');
 const partition=async(text:string)=>{const phrases=await model.segment(name,text,signal);if(phrases.join(' ')!==text||phrases.length!==2||!phrases[0].includes('mira su brazo robótico')||phrases[0].includes('aleja')||!phrases[1].includes('se aleja del hombre')||phrases[1].includes('mira'))throw Error('The action-boundary pipeline did not separate the two complete actions using original clause boundaries. '+JSON.stringify({text,phrases}));return phrases;};
 await checkpoint('split-known-text');report.phrases=await partition('Una mujer mira su brazo robótico. Después se aleja del hombre.');
 await checkpoint('split-compound-actions');report.compoundPhrases=await partition('Una mujer mira su brazo robótico y después se aleja del hombre.');
 await checkpoint('keep-coordinated-observations');report.unsplitObservations=[];
 for(const text of ['Una mujer lleva una mochila roja y azul.','Un hombre y una mujer miran la puerta.']){const phrases=await model.segment(name,text,signal);if(phrases.length!==1||phrases[0]!==text)throw Error('The action-boundary pipeline split attributes or subjects of one observation. '+JSON.stringify({text,phrases}));(report.unsplitObservations as unknown[]).push({text,phrases});}

 await checkpoint('grammar-regression-corpus');report.syntaxCases=[];
 const syntaxCases=[
  ['Quiere ir al espacio, pero ella le muestra el brazo y terminan discutiendo.',['Quiere ir al espacio,','pero ella le muestra el brazo','y terminan discutiendo.']],
  ['Cuando entra, ve al hombre y se esconde.',['Cuando entra,','ve al hombre','y se esconde.']],
  ['El hombre que lleva abrigo corre.',['El hombre que lleva abrigo corre.']],
  ['El Dr. Pérez entra. Después sale.',['El Dr. Pérez entra.','Después sale.']],
  ['Él abre la puerta roja y azul y después sale.',['Él abre la puerta roja y azul','y después sale.']],
 ] as const;
 for(const [text,expected] of syntaxCases){const phrases=await model.segment(name,text,signal);if(JSON.stringify(phrases)!==JSON.stringify(expected))throw Error('Spanish dependency parsing changed or fragmented a known grammatical relation. '+JSON.stringify({text,expected,phrases}));(report.syntaxCases as unknown[]).push({text,phrases});}
 await checkpoint('trailer-grammar-boundaries');
 // Grammar fixture only: no film identity, image anchors or timing is supplied.
 const trailerText='En un futuro distópico donde la humanidad lucha por sobrevivir en un planeta devastado, un ex-piloto de la NASA recibe una última misión desesperada: cruzar un agujero de gusano en busca de un nuevo hogar para la especie humana, sabiendo que el viaje podría costarle no volver a ver a sus hijos.';
 const trailerParts=validateTrailerPhrases(trailerText,await new SpanishSyntax().trailer(trailerText,signal));
 const topics=['un planeta devastado','un ex-piloto','un agujero de gusano','sus hijos'];
 const positions=topics.map(topic=>trailerParts.findIndex(part=>part.candidates.some(c=>c.text.includes(topic))));
 if(trailerParts.length<4||trailerParts.map(p=>p.text).join(' ')!==trailerText||positions.some((position,i)=>position<0||i>0&&position<=positions[i-1]))throw Error('The trailer grammar merged distinct visual ideas or changed the spoken introduction. '+JSON.stringify({trailerParts,positions}));
 report.trailerGrammar={method:'spacy-spanish-dependencies',text:trailerText,parts:trailerParts,distinctTopicPositions:positions,spokenTextPreserved:true,generativeWordIndicesUsed:false};
 await checkpoint('fixed-classifier-regressions');
 const recorded=JSON.parse(await readFile(path.join(root,'validation/content-sync-evidence-0.9.3.json'),'utf8')),classifier=new VisualEntailment();report.fixedClassifierChecks=[];
 for(const check of recorded.checks){if(!check.observation)throw Error('The classifier regression is missing its complete observed facts.');const score=await classifier.assess(check.observation,check.text,signal);if(score.supported!==check.expected)throw Error('The fixed classifier changed its decision on a recorded positive or unrelated observation. '+JSON.stringify({text:check.text,expected:check.expected,score}));(report.fixedClassifierChecks as unknown[]).push({text:check.text,expected:check.expected,score});}
 for(const check of recorded.genericCorpus.filter((row:any)=>row.expected===false)){const score=await classifier.assess(check.observation??{description:check.premise,uncertainties:[]},check.hypothesis,signal);if(score.supported)throw Error('The fixed classifier accepted a generic change of object, action, state or identity. '+JSON.stringify(check));}
 for(const check of recorded.temporalCorpus??[]){const score=await classifier.assess(check.observation,check.hypothesis,signal);if(score.supported!==check.expected)throw Error('The fixed classifier changed a temporal action or actor relation. '+JSON.stringify({check,score}));}
 await checkpoint('partial-observation-and-relation-regressions');report.partialObservationChecks=[];
 for(const check of JSON.parse(await readFile(path.join(root,'validation/partial-observation-regressions.json'),'utf8'))){
  const score=await classifier.assess(check.observation,check.text,signal);
  (report.partialObservationChecks as unknown[]).push({text:check.text,expected:check.expected,score});
  if((typeof check.expected==='boolean'&&score.supported!==check.expected)||(typeof check.relationConflict==='boolean'&&score.relationConflict!==check.relationConflict))throw Error('The checker confused an unrelated background fact or an opposing relation. '+JSON.stringify({check,score}));
 }
 const manifest=JSON.parse(await readFile(path.join(root,'validation/semantic-scenes/source.json'),'utf8'));
 const ids=new Map<string,string>(manifest.scenes.map((scene:any,index:number)=>[scene.id,'sample-'+(19-index*3)]));
 const samples:SceneSampleInput[]=await Promise.all(manifest.scenes.map(async(scene:any)=>({id:ids.get(scene.id)!,start:scene.frames[0].sourceTime,end:scene.frames.at(-1).sourceTime+.01,sampleTimes:scene.frames.map((f:any)=>f.sourceTime),images:await Promise.all(scene.frames.map(async(f:any)=>(await readFile(path.join(root,f.path))).toString('base64')))})));
 await checkpoint('recover-real-truncated-observation');forceShortReply=true;const recoveryAttempts:number[]=[];const recovered=await model.describe(name,[samples.find(row=>row.id===ids.get('brain'))!],signal,async attempt=>{recoveryAttempts.push(attempt);});if(forceShortReply||recoveryAttempts.length<2||recovered[0]?.id!==ids.get('brain'))throw Error('The real visual model did not recover a truncated answer with the original scene identity.');report.truncatedObservationRecovery={success:true,attempts:recoveryAttempts,observation:recovered[0]};
 await checkpoint('real-individual-frame-recovery');
 const frameAttempts:{number:number;total:number}[]=[],individualSource=samples.find(row=>row.id===ids.get('brain'))!;
 const individual=await model.describe(name,[{...individualSource,readIndividually:true}],signal,async(_attempt,_total,frame)=>{if(frame)frameAttempts.push(frame);});
 if(individual[0]?.id!==individualSource.id||individual[0]?.kind!=='story'||new Set(frameAttempts.map(f=>f.number)).size!==individualSource.images.length||frameAttempts.some(f=>f.total!==individualSource.images.length))throw Error('The real local observer did not recover the resumed window from every separate original frame.');
 const recoveredFacts={description:individual[0].description,uncertainties:individual[0].uncertainties};
 const individualSupport=await classifier.assess(recoveredFacts,'Se ve un cerebro humano.',signal),individualDecoy=await classifier.assess(recoveredFacts,'Se ve una máquina robótica de gran tamaño.',signal);
 report.individualFrameRecovery={success:individualSupport.supported&&!individualDecoy.supported,frameAttempts,observation:individual[0],support:individualSupport,rejectedDecoy:individualDecoy,scope:'Actual local model observations of every separate licensed original frame, checked independently with unchanged NLI thresholds. Not certification of the user movie or action identity.'};
 await checkpoint('individual-frame-evidence-checked');
 if(!individualSupport.supported||individualDecoy.supported)throw Error('The independently checked individual-frame facts did not distinguish the visible subject from an unrelated machine.');
 const observations=[];for(let i=0;i<samples.length;i+=2){await checkpoint('describe-'+i);observations.push(...await model.describe(name,samples.slice(i,i+2),signal));report.observations=observations;}
 const credits=observations.find(o=>o.id===ids.get('authors'));if(!credits||credits.kind==='story')throw Error('The real model treated an author presentation as a narrative scene.');
 const candidates=observations.filter(o=>o.kind==='story').map(o=>({id:o.id,description:o.description,dialogue:''}));
 const queries=[{text:'Se ve un cerebro sobre una bandeja.',expected:ids.get('brain')!,decoy:ids.get('street-machine')!},{text:'Se ve una máquina robótica de gran tamaño.',expected:ids.get('street-machine')!,decoy:ids.get('brain')!}],checks=[];
 for(const query of queries){
  await checkpoint('match-'+query.expected);const choice=await model.match(name,query.text,candidates,signal);if(choice.id!==query.expected)throw Error('The real model did not select the image described by this independent narration. '+JSON.stringify({query,choice,observations}));
  await checkpoint('verify-'+query.expected);const match=await model.verify(name,query.text,samples.find(s=>s.id===choice.id)!,signal);
  await checkpoint('reject-decoy-'+query.expected);const wrong=await model.verify(name,query.text,samples.find(s=>s.id===query.decoy)!,signal);
  if(!match.matches||match.kind!=='story'||wrong.matches)throw Error('Real visual verification did not distinguish the selected scene from an unrelated scene. '+JSON.stringify({query,match,wrong}));checks.push({text:query.text,selected:choice,verified:match,rejectedDecoy:wrong});report.checks=checks;
 }
 report.success=true;await checkpoint('completed');
}catch(error){report.error={phase:report.phase,message:(error as Error).message};await checkpoint('failed');process.exitCode=1;}
