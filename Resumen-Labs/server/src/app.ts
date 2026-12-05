import {ScriptEditing} from './script-editing';
import {DialogueEdition,TimedMontageInput,EditingScriptInput,ScriptSearchInput,EditingVoiceInput,EditingReviewInput,MountRequest} from '../../shared/src/script-editing';
import {Cuts,CutOptions,CutEdit,CutRevision} from './cuts';
import {Synchronization} from './synchronization';
import {SynchronizationOptions,SynchronizationRevision,SynchronizationChoice} from '../../shared/src/synchronization';
import type {SemanticModel} from './semantic-model';
import type {WorkflowStep} from '../../shared/src/workflow';
import {workflowProgress} from './workflow';
import {Highlights,HighlightOptions,HighlightEdit,HighlightRender} from './highlights';
import {diagnose,exportProbe} from './diagnostics';
import {Vision,VisionOptions,VisualReview} from './vision';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SettingsSchema,AnalysisOptionsSchema } from '../../shared/src/types';
import { Engine } from './engine';
import { Projects,ProjectError } from './projects';
import {Analysis,srt} from './analysis';
import {Processing} from './processing';
import {ProcessingOptions} from '../../shared/src/processing';
import {Components} from './components';
import {ComponentsRequest} from '../../shared/src/components';
import {VoicePreparationOptions} from '../../shared/src/voice-catalog';
import {Updates} from './updates';
import {localWebEmbedding} from './web-embedding';
import {timingSafeEqual} from 'node:crypto';
import {z} from 'zod';
import {Story,StoryOptions} from './story';
import {Scripts,ScriptOptions,ScriptEdit,ScriptReview} from './script';
import {Voices,VoiceOptions,VoicePreviewOptions,command} from './voices';
import {Montage,MontageOptions,MontageEdit,MontageRevision,MontageCaptions,MontageSplit} from './montage';
import {DuoStage,DuoStageOptions} from './duo-stage';
export function createApp(engine=new Engine(),options:{updates?:Updates;synchronizationModel?:SemanticModel;editing?:{retrievalFactory?:()=>import('./script-retrieval').RetrievalModel;visual?:SemanticModel;voice?:import('./voices').VoiceProvider}}={}){
 const projects=new Projects(engine);
 const analysis=new Analysis(engine,projects);
 const story=new Story(projects,analysis);
 const scripts=new Scripts(projects,story,analysis);
 const voices=new Voices(engine,projects,scripts);
 const vision=new Vision(engine,projects,analysis);
 const synchronization=new Synchronization(engine,projects,analysis,voices,options.synchronizationModel);
 const montage=new Montage(engine,projects,voices,synchronization);
 const duoStage=new DuoStage(engine,projects,voices,montage);
 const highlights=new Highlights(engine,projects,analysis);
 const cuts=new Cuts(engine,projects,analysis);
 const editing=new ScriptEditing(engine,projects,analysis,cuts,options.editing?.retrievalFactory,options.editing?.visual,options.editing?.voice);
 const processing=new Processing(engine,projects,analysis);
 const components=new Components(engine);
 const updates=options.updates??new Updates(engine);
 let synchronizationStarting=false;
 let processingStarting=false;
 let componentsStarting=false;
 let updatesStarting=false;
 let stageStarting=false;
 let mutationsInFlight=0;
 let projectDeletion=false;
 let projectReadsInFlight=0;
 const app=express();app.locals.initializeRuntime=async()=>{await updates.initialize();await components.initializeRuntime();};app.locals.stopAnalysis=()=>{updates.shutdown();components.shutdown();processing.shutdown();analysis.shutdown();story.shutdown();scripts.shutdown();voices.shutdown();montage.shutdown();synchronization.shutdown();duoStage.shutdown();vision.shutdown();highlights.shutdown();cuts.shutdown();editing.shutdown();};app.disable('x-powered-by');app.use(localWebEmbedding);app.use(express.json({limit:'2mb'}));
 app.use('/api',(req,res,next)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  const origin=req.get('origin');const host=req.get('host');
  if(!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)){res.status(403).json({error:'El motor solo acepta conexiones locales.'});return;}
  // El motor no acepta órdenes desde otras páginas.
  if(origin&&origin!==`http://${host}`&&origin!==`https://${host}`){res.status(403).json({error:'Esta página no está autorizada para conectarse al motor local.'});return;}
  next();
 });
 // One heavy movie workflow at a time. Also protects manual edits while its
 // original evidence is being assembled; ordinary reads and cancellation remain available.
 app.use('/api',async(req,res,next)=>{
  const mutation=!['GET','HEAD','OPTIONS'].includes(req.method);
  const projectWriteRead=/^\/projects\/[^/]+\/(?:script-editing\/(?:frame\/|transition-sample$)|synchronization\/phrases\/[^/]+\/candidates$|montage\/clips\/[^/]+\/candidates$)/.test(req.path);
  const tracked=mutation||projectWriteRead;
  if(tracked&&projectDeletion){res.status(409).json({error:'Espera a que termine la eliminación del proyecto.'});return;}
  const cancellation=/^\/projects\/[^/]+\/(?:script-editing\/cancel|cuts\/cancel|processing\/cancel|voice\/preview\/cancel|duo-stage\/cancel|synchronization\/cancel)$/.test(req.path)||req.path==='/components/cancel'||req.path==='/updates/cancel'||req.path==='/system/shutdown';
  // A restarted engine can see "applying" until its worker's final write.
  // Read that result before rejecting a new task on the next poll interval.
  if(mutation&&!cancellation&&updates.isRunning())await updates.state();
  if((editing.isRunning()||cuts.isRunning()||synchronizationStarting||synchronization.isRunning()||processingStarting||processing.isRunning()||componentsStarting||components.isRunning()||updatesStarting||updates.isRunning()||stageStarting||duoStage.isRunning())&&mutation&&!cancellation){
   res.status(409).json({error:editing.isRunning()?'Hay una búsqueda o narración del guion en curso. Espera o cancélala.':cuts.isRunning()?'Se están exportando cortes. Espera o cancela la exportación.':synchronizationStarting||synchronization.isRunning()?'Se está estudiando una película y sus cortes. Espera o cancela la sincronización antes de modificar el proyecto.':updatesStarting||updates.isRunning()?'Se está preparando una actualización. Espera a que termine antes de iniciar otra tarea.':componentsStarting||components.isRunning()?'Se están preparando componentes. Espera o cancela esa preparación antes de iniciar otra tarea.':stageStarting||duoStage.isRunning()?'Se está exportando la escena del dúo. Espera o cancela esa exportación antes de cambiar el proyecto.':'Hay un procesamiento por bloques en curso. Cancélalo o espera a que termine antes de modificar el proyecto o iniciar otra tarea.'});return;
  }
  if(mutation&&(/^\/projects\/[^/]+\/(?:processing|duo-stage|synchronization)$/.test(req.path)||['/components/prepare','/components/studio'].includes(req.path)||req.path==='/voices/prepare'||['/updates/check','/updates/prepare','/updates/apply','/updates/import'].includes(req.path))&&mutationsInFlight){
   res.status(409).json({error:'Espera a que termine la operación anterior antes de confirmar el procesamiento por bloques.'});return;
  }
  if(tracked){
   if(mutation)mutationsInFlight++;
   else projectReadsInFlight++;
   let released=false;
   const release=()=>{
    if(released)return;
    released=true;
    if(mutation)mutationsInFlight--;
    else projectReadsInFlight--;
   };
   res.once('finish',release);res.once('close',release);
  }
  next();
 });
 const assertNoIndividualJobs=async(projectId?:string)=>{
  if(editing.isRunning())throw new ProjectError('Espera o cancela la tarea del guion.',409);
  if(cuts.isRunning())throw new ProjectError('Espera o cancela la exportación de cortes.',409);
  if(synchronization.isRunning())throw new ProjectError('Espera o cancela el estudio de sincronización en curso.',409);
  const candidates=projectId?[{id:projectId}]:(await projects.list()).projects;
  for(const p of candidates){
   const states=await Promise.all([analysis.state(p.id),story.state(p.id),scripts.state(p.id),voices.state(p.id),vision.state(p.id),montage.state(p.id),duoStage.state(p.id),highlights.state(p.id)]);
   if(states.some(s=>s.job.status==='running'))throw new ProjectError('Espera o cancela las tareas individuales en curso antes de preparar componentes o procesar la película por bloques.',409);
  }
 };
 app.get('/api/updates',async(_req,res,next)=>{try{res.json(await updates.state());}catch(e){next(e);}});
 app.post('/api/updates/import',(_req,res,next)=>{
  updatesStarting=true;const release=()=>{updatesStarting=false;};res.once('finish',release);res.once('close',release);next();
 },express.raw({type:'application/octet-stream',limit:'23mb'}),async(req,res,next)=>{
  try{
   if(!Buffer.isBuffer(req.body))throw new ProjectError('Elige un archivo .rlupdate de Resumen Labs.');
   await assertNoIndividualJobs();res.status(202).json(await updates.importPackage(req.body));
  }catch(e){next(e);}
 });
 for(const action of ['check','prepare','apply'] as const)app.post('/api/updates/'+action,async(req,res,next)=>{
  updatesStarting=true;
  try{
   if(!z.object({}).strict().safeParse(req.body??{}).success)throw new ProjectError('La actualización se obtiene desde el canal del estudio. No se admiten direcciones ni archivos externos.');
   await assertNoIndividualJobs();
   res.status(action==='check'?200:202).json(await updates[action]());
  }catch(e){next(e);}finally{updatesStarting=false;}
 });
 app.post('/api/updates/cancel',async(_req,res,next)=>{try{res.json(await updates.cancel());}catch(e){next(e);}});
 app.get('/api/components',async(_req,res,next)=>{try{res.json(await components.state());}catch(e){next(e);}});
 app.post('/api/components/prepare',async(req,res,next)=>{try{
  componentsStarting=true;const parsed=ComponentsRequest.safeParse(req.body);
  if(!parsed.success)throw new ProjectError('Selecciona un componente de la lista de preparación.');
  await assertNoIndividualJobs();res.status(202).json(await components.start(parsed.data.name));
 }catch(e){next(e);}finally{componentsStarting=false;}});
 app.post('/api/components/studio',async(req,res,next)=>{try{
  componentsStarting=true;if(!z.object({}).strict().safeParse(req.body??{}).success)throw new ProjectError('Usa la preparación recomendada del estudio.');
  await assertNoIndividualJobs();res.status(202).json(await components.startStudio());
 }catch(e){next(e);}finally{componentsStarting=false;}});
 app.post('/api/components/cancel',async(_req,res,next)=>{try{res.json(await components.cancel());}catch(e){next(e);}});
 app.post('/api/system/shutdown',(req,res)=>{
  const expected=process.env.RESUMEN_SHUTDOWN_TOKEN,provided=req.get('x-resumen-launch-token');
  if(!expected||!provided||Buffer.byteLength(expected)!==Buffer.byteLength(provided)||!timingSafeEqual(Buffer.from(expected),Buffer.from(provided))){res.status(403).json({error:'La solicitud de cierre no está autorizada.'});return;}
  if(typeof app.locals.requestShutdown!=='function'){res.status(503).json({error:'El cierre del motor no está disponible en este contexto.'});return;}
  res.status(202).json({message:'Guardando avances y cerrando Resumen Labs…'});setImmediate(()=>app.locals.requestShutdown());
 });
 app.get('/api/health',async(_req,res)=>{try{res.json(await engine.health());}catch(e){res.status(500).json({error:(e as Error).message});}});
 app.get('/api/diagnostics',async(_req,res,next)=>{try{res.json(await diagnose([
 {id:'video',label:'Exportación de video y audio',run:()=>exportProbe(engine)},
 {id:'transcription',label:'Transcripción de diálogos',run:async()=>{const c=await analysis.capabilities();return {status:c.ready?'detected':'missing',detail:c.ready?'Python, transcriptor y archivos del modelo detectados. Falta comprobar una transcripción real en este equipo.':'Falta Python, el transcriptor o sus archivos de modelo. Su preparación se incluirá en el instalador.'};}},
 {id:'story',label:'Comprensión y escritura',run:async()=>{const c=await story.capabilities();return {status:c.ready?'detected':'missing',detail:c.ready?`${c.models.length} modelos locales detectados. Aún debe comprobarse su capacidad para generar un guion coherente.`:'No se detectó un motor de comprensión con modelos locales disponibles.'};}},
 {id:'vision',label:'Descripción de imágenes',run:async()=>{const c=await vision.capabilities();return {status:c.models.length?'detected':'missing',detail:c.models.length?`${c.models.length} modelos con visión detectados. Falta evaluar descripciones reales.`:'No se detectó un modelo visual local compatible.'};}},
 {id:'voices',label:'Voces de narración',run:async()=>{const c=await voices.capabilities();return {status:c.ready?'detected':'missing',detail:c.ready?'Motor de voz y catálogo detectados. Falta escuchar una narración de prueba en este equipo.':'Falta el motor de voz o sus modelos. No se ha descargado nada automáticamente.'};}},
 {id:'captions',label:'Subtítulos integrados',run:async()=>{const settings=await engine.settings(),filters=await command(settings.ffmpegPath,['-hide_banner','-filters'],AbortSignal.timeout(10000));const present=/\bass\s+V->V/.test(filters);return {status:present?'detected':'missing',detail:present?'Filtro ASS disponible. Las fuentes y su aspecto deben revisarse en la exportación.':'FFmpeg no incluye el filtro ASS necesario para integrar subtítulos.'};}}
 ]));}catch(e){next(e);}});
 app.put('/api/settings',async(req,res)=>{
  const result=SettingsSchema.safeParse(req.body);if(!result.success){res.status(400).json({error:'Indica una ruta válida para FFmpeg y FFprobe. No se admiten campos adicionales.'});return;}
  try{res.json(await engine.save(result.data));}catch{res.status(500).json({error:'No se pudo guardar. Revisa los permisos de la carpeta de trabajo.'});}
 });
 app.get('/api/projects/:id/workflow',async(req,res,next)=>{try{
  const id=req.params.id;await projects.get(id);
  res.json(await workflowProgress(id,{analysis,scripts,voices,montage,duoStage},async()=>{
   const [p,s,v,h,sync]=await Promise.all([processing.state(id),story.state(id),vision.state(id),highlights.state(id),synchronization.jobState(id)]);
   const jobs:{job:{status:string;message:string};step:WorkflowStep;label:string;cancelPath:string}[]=[
    {job:p.job,step:2 as const,label:'Procesamiento guardado',cancelPath:'/api/projects/'+id+'/processing/cancel'},
    {job:s.job,step:4 as const,label:'Comprensión local en curso',cancelPath:'/api/projects/'+id+'/story/cancel'},
    {job:v.job,step:3 as const,label:'Análisis de imágenes en curso',cancelPath:'/api/projects/'+id+'/vision/cancel'},
    {job:sync,step:6 as const,label:'Estudiando imágenes y sincronizando el guion',cancelPath:'/api/projects/'+id+'/synchronization/cancel'},
    {job:h.job,step:6 as const,label:'Momentos destacados en curso',cancelPath:'/api/projects/'+id+'/highlights/cancel'},
   ];
   if(components.isRunning()){const c=await components.state();jobs.push({job:c.job,step:2,label:'Preparando el equipo',cancelPath:'/api/components/cancel'});}
   return jobs;
  }));
 }catch(e){next(e);}});
 app.get('/api/projects',async(_req,res,next)=>{try{res.json(await projects.list());}catch(e){next(e);}});
 app.post('/api/projects/import',async(req,res,next)=>{try{res.status(201).json(await projects.import(req));}catch(e){next(e);}});
 app.get('/api/projects/:id',async(req,res,next)=>{try{res.json(await projects.get(req.params.id));}catch(e){next(e);}});
 app.delete('/api/projects/:id',async(req,res,next)=>{
  if(mutationsInFlight!==1||projectReadsInFlight||projectDeletion){next(new ProjectError('Espera a que termine la operación en curso antes de eliminar el proyecto.',409));return;}
  projectDeletion=true;
  try{
   await assertNoIndividualJobs(req.params.id);
   res.json(await projects.remove(req.params.id));
  }catch(error){next(error);}
  finally{projectDeletion=false;}
 });
 app.get('/api/projects/:id/media',async(req,res,next)=>{try{res.sendFile(await projects.media(req.params.id),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/processing',async(req,res,next)=>{try{res.json(await processing.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/processing',async(req,res,next)=>{try{
  processingStarting=true;
  const parsed=ProcessingOptions.safeParse(req.body);if(!parsed.success)throw new ProjectError('Revisa la pista de audio, el idioma y el modelo local para procesar por bloques.');
  await assertNoIndividualJobs();
  res.status(202).json(await processing.start(req.params.id,parsed.data));
 }catch(e){next(e);}finally{processingStarting=false;}});
 app.post('/api/projects/:id/processing/cancel',async(req,res,next)=>{try{res.json(await processing.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/analysis/capabilities',async(_req,res)=>res.json(await analysis.capabilities()));
 app.get('/api/projects/:id/analysis',async(req,res,next)=>{try{res.json(await analysis.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/analysis',async(req,res,next)=>{try{const parsed=AnalysisOptionsSchema.safeParse(req.body);if(!parsed.success)throw new ProjectError('Opciones de análisis inválidas.');res.status(202).json(await analysis.start(req.params.id,parsed.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/analysis/cancel',async(req,res,next)=>{try{res.json(await analysis.cancel(req.params.id));}catch(e){next(e);}});
 app.patch('/api/projects/:id/analysis/lines/:lineId',async(req,res,next)=>{try{const parsed=z.object({text:z.string().trim().min(1).max(4000)}).strict().safeParse(req.body);if(!parsed.success)throw new ProjectError('El texto debe tener entre 1 y 4000 caracteres.');res.json(await analysis.edit(req.params.id,req.params.lineId,parsed.data.text));}catch(e){next(e);}});
 app.post('/api/projects/:id/analysis/subtitles/import',express.text({type:'text/plain',limit:'2mb'}),async(req,res,next)=>{try{
  if(typeof req.body!=='string')throw new ProjectError('Envía un archivo SRT de texto.');
  const revision=req.get('x-analysis-revision')||'';if(!/^[a-f0-9]{64}$/.test(revision))throw new ProjectError('Actualiza el análisis antes de importar.',409);
  let name:string;try{name=decodeURIComponent(req.get('x-file-name')||'');}catch{throw new ProjectError('Nombre de SRT inválido.');}
  await assertNoIndividualJobs();
  res.json(await analysis.importSubtitles(req.params.id,req.body,name,revision));
 }catch(e){next(e);}});
 app.get('/api/projects/:id/analysis/subtitles',async(req,res,next)=>{try{const {result}=await analysis.state(req.params.id);if(!result||!result.transcript.length)throw new ProjectError('Todavía no hay diálogos para descargar.',404);res.setHeader('Content-Disposition','attachment; filename="dialogos.srt"');res.type('text/plain').send(srt(result));}catch(e){next(e);}});
 app.get('/api/vision/capabilities',async(_req,res,next)=>{try{res.json(await vision.capabilities());}catch(e){next(e);}});
 app.get('/api/projects/:id/vision',async(req,res,next)=>{try{res.json(await vision.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/vision',async(req,res,next)=>{try{const p=VisionOptions.safeParse(req.body);if(!p.success)throw new ProjectError('Selecciona un modelo y entre 1 y 20 planos.');res.status(202).json(await vision.start(req.params.id,p.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/vision/shots/:shotId/review',async(req,res,next)=>{try{const p=VisualReview.safeParse(req.body);if(!p.success)throw new ProjectError('Revisa el texto y la versión de la descripción.');res.json(await vision.review(req.params.id,req.params.shotId,p.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/vision/cancel',async(req,res,next)=>{try{res.json(await vision.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/story/capabilities',async(_req,res,next)=>{try{res.json(await story.capabilities());}catch(e){next(e);}});
 app.get('/api/projects/:id/story',async(req,res,next)=>{try{res.json(await story.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/story',async(req,res,next)=>{try{const data=StoryOptions.safeParse(req.body);if(!data.success)throw new ProjectError('Selecciona un modelo local válido.');res.status(202).json(await story.start(req.params.id,data.data.model));}catch(e){next(e);}});
 app.post('/api/projects/:id/story/cancel',async(req,res,next)=>{try{res.json(await story.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/script',async(req,res,next)=>{try{res.json(await scripts.state(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/script/exchange',async(req,res,next)=>{try{res.setHeader('Content-Disposition','attachment; filename="dialogos-para-guion.txt"');res.type('text/plain').send(await scripts.exchange(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/script/import',express.text({type:'text/plain',limit:'32mb'}),async(req,res,next)=>{try{await assertNoIndividualJobs();if(typeof req.body!=='string')throw new ProjectError('Pega el guion completo como texto.');res.json(await scripts.importText(req.params.id,req.body));}catch(e){next(e);}});
 app.get('/api/projects/:id/script/history',async(req,res,next)=>{try{res.json({versions:await scripts.history(req.params.id)});}catch(e){next(e);}});
 app.post('/api/projects/:id/script/restore',async(req,res,next)=>{try{const parsed=ScriptReview.safeParse(req.body);if(!parsed.success)throw new ProjectError('Selecciona una versión guardada del guion.');res.json(await scripts.restore(req.params.id,parsed.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/script',async(req,res,next)=>{try{const parsed=ScriptOptions.safeParse(req.body);if(!parsed.success)throw new ProjectError('Revisa formato, duración, ritmo y acontecimientos.');res.status(202).json(await scripts.start(req.params.id,parsed.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/script/cancel',async(req,res,next)=>{try{res.json(await scripts.cancel(req.params.id));}catch(e){next(e);}});
 app.patch('/api/projects/:id/script/segments/:segmentId',async(req,res,next)=>{try{const parsed=ScriptEdit.safeParse(req.body);if(!parsed.success)throw new ProjectError('El párrafo debe tener entre 1 y 4000 caracteres y una versión válida.');res.json(await scripts.edit(req.params.id,req.params.segmentId,parsed.data.revision,parsed.data.text));}catch(e){next(e);}});
 app.patch('/api/projects/:id/script/segments/:segmentId/turns/:turnId',async(req,res,next)=>{try{const parsed=ScriptEdit.safeParse(req.body);if(!parsed.success)throw new ProjectError('La réplica debe tener entre 1 y 4000 caracteres y una versión válida.');res.json(await scripts.editTurn(req.params.id,req.params.segmentId,req.params.turnId,parsed.data.revision,parsed.data.text));}catch(e){next(e);}});
 app.post('/api/projects/:id/script/review',async(req,res,next)=>{try{const parsed=ScriptReview.safeParse(req.body);if(!parsed.success)throw new ProjectError('Versión de guion inválida.');res.json(await scripts.review(req.params.id,parsed.data.revision));}catch(e){next(e);}});
 app.get('/api/projects/:id/script/text',async(req,res,next)=>{try{res.setHeader('Content-Disposition','attachment; filename="guion-resumen.txt"');res.type('text/plain').send(await scripts.text(req.params.id));}catch(e){next(e);}});
 app.get('/api/voices/capabilities',async(_req,res,next)=>{try{res.json(await voices.capabilities());}catch(e){next(e);}});
 app.post('/api/voices/prepare',async(req,res,next)=>{try{
  componentsStarting=true;const parsed=VoicePreparationOptions.safeParse(req.body);
  if(!parsed.success)throw new ProjectError('Selecciona una voz del catálogo del estudio.');
  await assertNoIndividualJobs();res.status(202).json(await components.prepareVoice(parsed.data.voice));
 }catch(e){next(e);}finally{componentsStarting=false;}});
 app.get('/api/projects/:id/voice',async(req,res,next)=>{try{res.json(await voices.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/voice/preview',async(req,res,next)=>{try{const parsed=VoicePreviewOptions.safeParse(req.body);if(!parsed.success)throw new ProjectError('Selecciona una voz y escribe una muestra de entre 1 y 600 caracteres.');res.json(await voices.preview(req.params.id,parsed.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/voice/preview/cancel',async(req,res,next)=>{try{res.json(await voices.cancelPreview(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/voice/preview/:previewId',async(req,res,next)=>{try{res.sendFile(await voices.previewMedia(req.params.id,req.params.previewId),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.post('/api/projects/:id/voice',async(req,res,next)=>{try{const parsed=VoiceOptions.safeParse(req.body);if(!parsed.success)throw new ProjectError('Revisa la voz, velocidad y versión del guion.');res.status(202).json(await voices.start(req.params.id,parsed.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/voice/cancel',async(req,res,next)=>{try{res.json(await voices.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/voice/audio/:runId',async(req,res,next)=>{try{res.sendFile(await voices.media(req.params.id,req.params.runId),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/voice/subtitles',async(req,res,next)=>{try{res.setHeader('Content-Disposition','attachment; filename="narracion-por-parrafos.srt"');res.type('text/plain').send(await voices.subtitles(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/duo-stage',async(req,res,next)=>{try{res.json(await duoStage.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/duo-stage',async(req,res,next)=>{stageStarting=true;try{const parsed=DuoStageOptions.safeParse(req.body??{});if(!parsed.success)throw new ProjectError('Actualiza la vista y selecciona el montaje actual.');await assertNoIndividualJobs();res.status(202).json(await duoStage.start(req.params.id,parsed.data));}catch(e){next(e);}finally{stageStarting=false;}});
 app.post('/api/projects/:id/duo-stage/cancel',async(req,res,next)=>{try{res.json(await duoStage.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/duo-stage/media/:runId',async(req,res,next)=>{try{res.sendFile(await duoStage.media(req.params.id,req.params.runId),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/duo-stage/assets/:speaker',async(req,res,next)=>{try{res.sendFile(await duoStage.assetMedia(req.params.id,req.params.speaker),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.post('/api/projects/:id/duo-stage/assets/:speaker',express.raw({type:'image/png',limit:'8mb'}),async(req,res,next)=>{try{if(!Buffer.isBuffer(req.body))throw new ProjectError('Selecciona un archivo PNG de hasta 8 MB.');res.json(await duoStage.importAsset(req.params.id,req.params.speaker,req.body));}catch(e){next(e);}});
 app.get('/api/projects/:id/montage',async(req,res,next)=>{try{res.json(await montage.state(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/synchronization',async(req,res,next)=>{try{res.json(await synchronization.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/synchronization',async(req,res,next)=>{try{const p=SynchronizationOptions.safeParse(req.body);if(!p.success)throw new ProjectError('Revisa la narración y el intervalo de historia para sincronizar.');synchronizationStarting=true;await assertNoIndividualJobs();res.status(202).json(await synchronization.start(req.params.id,p.data));}catch(e){next(e);}finally{synchronizationStarting=false;}});
 app.post('/api/projects/:id/synchronization/cancel',async(req,res,next)=>{try{res.json(await synchronization.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/synchronization/phrases/:phraseId/candidates',async(req,res,next)=>{try{res.json(await synchronization.candidates(req.params.id,req.params.phraseId));}catch(e){next(e);}});
 app.post('/api/projects/:id/synchronization/phrases/:phraseId/choice',async(req,res,next)=>{try{const p=SynchronizationChoice.safeParse(req.body);if(!p.success)throw new ProjectError('Selecciona una imagen del estudio actual.');res.json(await synchronization.choose(req.params.id,req.params.phraseId,p.data.revision,p.data.windowId,p.data.manualReview,p.data.sourceStart));}catch(e){next(e);}});
 app.post('/api/projects/:id/synchronization/phrases/:phraseId/review',async(req,res,next)=>{try{const p=SynchronizationRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Revisa la versión actual de la frase.');res.json(await synchronization.reviewPhrase(req.params.id,req.params.phraseId,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/synchronization/review',async(req,res,next)=>{try{const p=SynchronizationRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Revisa el estudio actual de la película.');res.json(await synchronization.review(req.params.id,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/prepare-semantic',async(req,res,next)=>{try{const p=MontageOptions.safeParse(req.body);if(!p.success)throw new ProjectError('Opciones de montaje inválidas.');res.json(await montage.prepareSemantic(req.params.id,p.data));}catch(e){next(e);}});
 app.get('/api/projects/:id/montage/clips/:clipId/candidates',async(req,res,next)=>{try{res.json(await montage.candidates(req.params.id,req.params.clipId));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/prepare',async(req,res,next)=>{try{const p=MontageOptions.safeParse(req.body);if(!p.success)throw new ProjectError('Opciones de montaje inválidas.');res.json(await montage.prepare(req.params.id,p.data));}catch(e){next(e);}});
 app.patch('/api/projects/:id/montage/clips/:clipId',async(req,res,next)=>{try{const p=MontageEdit.safeParse(req.body);if(!p.success)throw new ProjectError('Indica un inicio válido y la versión actual.');res.json(await montage.edit(req.params.id,req.params.clipId,p.data.revision,p.data.sourceStart));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/captions',async(req,res,next)=>{try{const p=MontageCaptions.safeParse(req.body);if(!p.success)throw new ProjectError('Opciones de subtítulos inválidas.');res.json(await montage.setCaptions(req.params.id,p.data.revision,p.data.captions));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/clips/:clipId/split',async(req,res,next)=>{try{const p=MontageSplit.safeParse(req.body);if(!p.success)throw new ProjectError('Indica un punto de división válido.');res.json(await montage.split(req.params.id,req.params.clipId,p.data.revision,p.data.frames));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/undo',async(req,res,next)=>{try{const p=MontageRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Versión inválida.');res.json(await montage.undo(req.params.id,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/review',async(req,res,next)=>{try{const p=MontageRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Versión inválida.');res.json(await montage.review(req.params.id,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/render',async(req,res,next)=>{try{const p=MontageRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Versión inválida.');res.status(202).json(await montage.start(req.params.id,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/montage/cancel',async(req,res,next)=>{try{res.json(await montage.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/montage/video/:runId',async(req,res,next)=>{try{res.sendFile(await montage.media(req.params.id,req.params.runId),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/script-editing/capabilities',async(req,res,next)=>{try{res.json(await editing.capabilities(req.query.dialogue!=='1'));}catch(e){next(e);}});
 app.get('/api/projects/:id/script-editing',async(req,res,next)=>{try{res.json(await editing.state(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/script-editing/dialogues',async(req,res,next)=>{try{res.json(await editing.dialogueExchange(req.params.id,req.query.includeEmpty==='1'));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/dialogues',async(req,res,next)=>{try{
  await assertNoIndividualJobs();
  const parsed=DialogueEdition.safeParse(req.body);
  if(!parsed.success)throw new ProjectError('Importa el JSON con revision y dialogues. Conserva los IDs y añade speaker o null.');
  res.json(await editing.labelDialogues(req.params.id,parsed.data));
 }catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/timed-montage',async(req,res,next)=>{try{
  await assertNoIndividualJobs();
  const parsed=TimedMontageInput.safeParse(req.body);
  if(!parsed.success)throw new ProjectError('Revisa la lista de bloques. Usa first y last para los diálogos o sourceStart, sourceEnd y timeBasis para un tramo por tiempo. Los momentos imprescindibles usan required con start y end en segundos.');
  res.json(await editing.importTimedMontage(req.params.id,parsed.data));
 }catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/script',async(req,res,next)=>{try{await assertNoIndividualJobs();res.json(await editing.save(req.params.id,EditingScriptInput.parse(req.body)));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/search',async(req,res,next)=>{try{await assertNoIndividualJobs();res.status(202).json(await editing.search(req.params.id,ScriptSearchInput.parse(req.body)));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/review',async(req,res,next)=>{try{const {revision,chapter}=EditingReviewInput.parse(req.body);res.json(await editing.review(req.params.id,revision,chapter));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/voice',async(req,res,next)=>{try{await assertNoIndividualJobs();res.status(202).json(await editing.narrate(req.params.id,EditingVoiceInput.parse(req.body)));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/preview',async(req,res,next)=>{try{
  const {revision,keepFullCuts}=MountRequest.parse(req.body);
  res.json(await editing.previewMount(req.params.id,revision,keepFullCuts));
 }catch(e){next(e);}});
 app.get('/api/projects/:id/script-editing/transition-sample',async(req,res,next)=>{try{
  const {revision,planToken}=MountRequest.parse({revision:req.query.revision,planToken:req.query.token});
  const sample=await editing.transitionSample(req.params.id,revision,planToken??'',Number(req.query.boundary),req.query.keepFullCuts==='1');
  res.setHeader('Cache-Control','no-store');
  res.sendFile(sample.out,err=>{void sample.cleanup().catch(()=>{});if(err)next(err);});
 }catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/combine',async(req,res,next)=>{try{await assertNoIndividualJobs();res.status(202).json(await editing.combine(req.params.id,MountRequest.parse(req.body)));}catch(e){next(e);}});
 app.post('/api/projects/:id/script-editing/cancel',async(req,res,next)=>{try{res.json(await editing.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/script-editing/frame/:unit/:frame',async(req,res,next)=>{try{res.sendFile(await editing.frame(req.params.id,req.params.unit,Number(req.params.frame)),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/script-editing/media/:kind',async(req,res,next)=>{try{if(!['voice','combined'].includes(req.params.kind))throw new ProjectError('Archivo no disponible.',404);res.sendFile(await editing.media(req.params.id,req.params.kind as 'voice'|'combined'),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/cuts',async(req,res,next)=>{try{res.json(await cuts.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/cuts',async(req,res,next)=>{try{throw new ProjectError('La propuesta automática por duración fue retirada. Guarda primero el guion y usa su búsqueda de escenas.',410);}catch(e){next(e);}});
 app.patch('/api/projects/:id/cuts',async(req,res,next)=>{try{res.json(await cuts.edit(req.params.id,CutEdit.parse(req.body)));}catch(e){next(e);}});
 app.post('/api/projects/:id/cuts/review',async(req,res,next)=>{try{res.json(await cuts.review(req.params.id,CutRevision.parse(req.body).revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/cuts/render',async(req,res,next)=>{try{await assertNoIndividualJobs();res.status(202).json(await cuts.render(req.params.id,CutRevision.parse(req.body).revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/cuts/cancel',async(req,res,next)=>{try{res.json(await cuts.cancel(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/cuts/text',async(req,res,next)=>{try{res.json(await cuts.text(req.params.id));}catch(e){next(e);}});
 app.get('/api/projects/:id/cuts/video/:run',async(req,res,next)=>{try{res.sendFile(await cuts.media(req.params.id,req.params.run),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.get('/api/projects/:id/highlights',async(req,res,next)=>{try{res.json(await highlights.state(req.params.id));}catch(e){next(e);}});
 app.post('/api/projects/:id/highlights',async(req,res,next)=>{try{const p=HighlightOptions.safeParse(req.body);if(!p.success)throw new ProjectError('Elige 4 o 5 momentos y una duración entre 5 y 90 segundos.');res.status(202).json(await highlights.start(req.params.id,p.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/highlights/cancel',async(req,res,next)=>{try{res.json(await highlights.cancel(req.params.id));}catch(e){next(e);}});
 app.patch('/api/projects/:id/highlights/clips/:clipId',async(req,res,next)=>{try{const p=HighlightEdit.safeParse(req.body);if(!p.success)throw new ProjectError('Indica tiempos y versión válidos.');res.json(await highlights.edit(req.params.id,req.params.clipId,p.data));}catch(e){next(e);}});
 app.post('/api/projects/:id/highlights/review',async(req,res,next)=>{try{const p=MontageRevision.safeParse(req.body);if(!p.success)throw new ProjectError('Versión inválida.');res.json(await highlights.review(req.params.id,p.data.revision));}catch(e){next(e);}});
 app.post('/api/projects/:id/highlights/render',async(req,res,next)=>{try{const p=HighlightRender.safeParse(req.body);if(!p.success)throw new ProjectError('Opciones de exportación inválidas.');res.status(202).json(await highlights.render(req.params.id,p.data));}catch(e){next(e);}});
 app.get('/api/projects/:id/highlights/video/:runId/:clipId',async(req,res,next)=>{try{res.sendFile(await highlights.media(req.params.id,req.params.runId,req.params.clipId),e=>{if(e)next(e);});}catch(e){next(e);}});
 app.use('/api',(_req,res)=>res.status(404).json({error:'Esta función no está disponible en esta etapa.'}));
 // ZIP extraction can preserve the same timestamp and HTML byte length across
 // versions. Size/mtime ETags would then reuse an index that names deleted JS.
 app.use(express.static(path.resolve(fileURLToPath(new URL('../../dist',import.meta.url))),{
  etag:false,lastModified:false,setHeaders:res=>res.setHeader('Cache-Control','no-store')
 }));
 app.use((err:Error,_req:express.Request,res:express.Response,_next:express.NextFunction)=>{if(res.headersSent)return;res.status(err instanceof ProjectError?err.status:500).json({error:err instanceof ProjectError?err.message:'No se pudo completar la operación. Revisa el almacenamiento y los permisos del motor.'});});
 return app;
}
