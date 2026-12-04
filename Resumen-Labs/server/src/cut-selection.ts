import type {RequiredMoment} from '../../shared/src/script-editing';
import {intervalCoverage} from './editing-signals';
import type {AnalysisResult,TranscriptSegment} from '../../shared/src/types';
export type Cut={id:string;start:number;end:number;reason:string;transition?:'cut'|'fade';sourceAudio?:number;required?:RequiredMoment};
/** Structural editing proposal, never a claim of semantic understanding. */
export function selectCuts(analysis:AnalysisResult,duration:number,target:number,start=0,end=duration):Cut[]{
 if(![duration,target,start,end].every(Number.isFinite)||start<0||end>duration||end<=start||target<=0)throw Error('Duración o límites inválidos.');
 const wanted=Math.min(target,end-start),count=Math.max(1,Math.ceil(wanted/45)),bucket=(end-start)/count;
 return Array.from({length:count},(_,i)=>{
  const low=start+i*bucket,high=start+(i+1)*bucket,length=Math.min((Math.floor((i+1)*wanted*30/count)-Math.floor(i*wanted*30/count))/30,high-low);
  const candidates=[low,...analysis.shots.filter(s=>s.start>=low&&s.start<=high-length).map(s=>s.start),...analysis.transcript.filter(t=>t.start>=low&&t.start<=high-length).map(t=>t.start)];
  let best=low,score=-1;
  for(const from of candidates){const to=from+length;const dialogue=analysis.transcript.reduce((sum,t)=>sum+Math.max(0,Math.min(to,t.end)-Math.max(from,t.start)),0);const changes=analysis.shots.filter(s=>s.start>from&&s.start<to).length;const black=intervalCoverage(analysis.editingSignals?.black??[],from,to),silence=intervalCoverage(analysis.editingSignals?.silence??[],from,to);const clipped=analysis.transcript.filter(t=>t.start<to&&t.end>from&&(t.start<from-.05||t.end>to+.05)).length;const value=Math.min(length,dialogue)+Math.min(5,changes)*.4-black*3-silence*.8-clipped*2;if(value>score){best=from;score=value;}}
  return {id:'cut-'+(i+1),start:best,end:best+length,reason:'Propuesta por diálogo y cambios de plano, distribuida cronológicamente.'+(analysis.editingSignals?' Se penalizan negro y silencio medidos con FFmpeg.':'')+' Revisa su importancia narrativa y las frases cortadas.'};
 });
}
export function cutDialogues(cuts:Cut[],transcript:TranscriptSegment[],outputDurations?:number[]){
 let offset=0;
 return cuts.flatMap((cut,index)=>{
  const outputDuration=outputDurations?.[index]??cut.end-cut.start;
  const lines=transcript.filter(line=>line.end>cut.start&&line.start<cut.end).flatMap(line=>{
   const sourceStart=Math.max(cut.start,line.start),sourceEnd=Math.min(cut.end,line.end,cut.start+outputDuration);
   if(sourceEnd<=sourceStart)return [];
   return [{
    id:line.id,cutId:cut.id,sourceStart,sourceEnd,start:offset+sourceStart-cut.start,
    end:offset+sourceEnd-cut.start,text:line.text,partial:sourceStart>line.start||sourceEnd<line.end,
   }];
  });
  offset+=outputDuration;
  return lines;
 });
}

export function protectedEndFrames(clip:{start:number;required?:RequiredMoment}){
 return clip.required?Math.ceil((clip.required.end-clip.start)*30-1e-7):0;
}
