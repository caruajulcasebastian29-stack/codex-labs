import type {Analysis} from './analysis';
import type {Scripts} from './script';
import type {Voices} from './voices';
import type {Montage} from './montage';
import type {DuoStage} from './duo-stage';
import type {WorkflowJob,WorkflowProgress,WorkflowStep} from '../../shared/src/workflow';

type Job={status:string;message:string};
export async function workflowProgress(id:string,services:{analysis:Analysis;scripts:Scripts;voices:Voices;montage:Montage;duoStage:DuoStage},otherJobs:()=>Promise<{job:Job;step:WorkflowStep;label:string;cancelPath:string}[]>):Promise<WorkflowProgress>{
 const [analysis,script,voice,montage,avatars,others]=await Promise.all([
  services.analysis.state(id),services.scripts.state(id),services.voices.state(id),services.montage.state(id),services.duoStage.state(id),otherJobs(),
 ]);
 const base='/api/projects/'+id;
 const current:{job:Job;step:WorkflowStep;label:string;cancelPath:string}[]=[
  {job:analysis.job,step:2,label:'Obtener diálogos',cancelPath:base+'/analysis/cancel'},
  {job:script.job,step:4,label:'Preparar guion',cancelPath:base+'/script/cancel'},
  {job:voice.job,step:5,label:'Generar voces',cancelPath:base+'/voice/cancel'},
  {job:montage.job,step:6,label:'Generar montaje',cancelPath:base+'/montage/cancel'},
  {job:avatars.job,step:7,label:'Añadir avatares',cancelPath:base+'/duo-stage/cancel'},...others,
 ];
 const jobs:WorkflowJob[]=current.filter(j=>j.job.status==='running').map(({job,...j})=>({...j,message:job.message}));
 const analysisReady=!!analysis.result?.transcript.length&&analysis.job.status!=='running';
 const scriptStale=script.stale||!!(script.result?.sourceBasis==='analysis'&&script.result.sourceHash!==analysis.revision);
 const scriptReady=analysisReady&&!!script.result&&!scriptStale&&script.job.status!=='running';
 const audioReady=scriptReady&&!!script.result?.reviewedAt&&!!voice.result&&!voice.stale&&voice.job.status!=='running'&&voice.result.scriptRevision===script.result!.revision;
 const montageReady=audioReady&&montage.contentSynchronized===true&&!!montage.result&&!montage.stale&&!montage.resultStale&&montage.job.status!=='running'&&montage.result.voiceRunId===voice.result!.runId;
 const avatarsReady=montageReady&&!!avatars.result&&!avatars.stale&&avatars.job.status!=='running'&&avatars.result.voiceRunId===voice.result!.runId&&avatars.result.montageRunId===montage.result!.runId;
 return {projectId:id,
  analysis:{count:analysis.result?.transcript.length||0,revision:analysis.revision??null,ready:analysisReady},
  script:{exists:!!script.result,reviewed:!!script.result?.reviewedAt,stale:scriptStale,revision:script.result?.revision??null},
  audio:{exists:!!voice.result,ready:audioReady,stale:voice.stale},
  montage:{exists:!!montage.result,ready:montageReady,stale:montage.stale||montage.resultStale,download:montageReady?base+'/montage/video/'+montage.result!.runId:null},
  avatars:{exists:!!avatars.result,ready:avatarsReady,stale:avatars.stale,download:avatarsReady?base+'/duo-stage/media/'+avatars.result!.runId:null},jobs,
 };
}
