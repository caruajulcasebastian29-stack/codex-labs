import type {Shot,TranscriptSegment} from '../../shared/src/types';
export type ShotCandidate={shotId:string;sourceStart:number;sourceEnd:number;withinEvidence:boolean;dialogue:string};
/** Temporal alternatives, never a claim of semantic or visual understanding. */
export function shotCandidates(shots:Shot[],transcript:TranscriptSegment[],start:number,end:number,duration:number,sourceDuration:number,preferredStart=start):ShotCandidate[]{
 if(![start,end,duration,sourceDuration,preferredStart].every(Number.isFinite)||duration<=0)return [];
 const result:ShotCandidate[]=[];
 for(const shot of shots){
  if(!Number.isFinite(shot.start)||!Number.isFinite(shot.end)||shot.start<0||shot.end<=shot.start)continue;
  const low=shot.start,high=Math.min(shot.end,sourceDuration-.05)-duration;
  if(high<low)continue;
  const evidenceLow=Math.max(low,start),evidenceHigh=Math.min(high,end-duration);
  const sourceStart=evidenceHigh>=evidenceLow?Math.min(Math.max(preferredStart,evidenceLow),evidenceHigh):Math.min(Math.max(preferredStart,low),high),sourceEnd=sourceStart+duration;
  if(sourceEnd<start-10||sourceStart>end+10)continue;
  result.push({shotId:shot.id,sourceStart,sourceEnd,withinEvidence:sourceStart>=start&&sourceEnd<=end,dialogue:transcript.filter(t=>t.end>sourceStart&&t.start<sourceEnd).map(t=>t.text).join(' ').slice(0,700)});
 }
 return result.sort((a,b)=>Number(b.withinEvidence)-Number(a.withinEvidence)||Math.abs(a.sourceStart-preferredStart)-Math.abs(b.sourceStart-preferredStart)||a.sourceStart-b.sourceStart).slice(0,6);
}
