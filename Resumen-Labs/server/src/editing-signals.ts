import type {Interval,EditingSignals} from '../../shared/src/editing-signals';
/** Parse numeric FFmpeg metadata only. Never infer scene meaning or speech. */
export class EditingSignalReader{
 private frame=0;private blackStart:number|null=null;private silenceStart:number|null=null;
 readonly cuts:number[]=[];readonly black:Interval[]=[];readonly silence:Interval[]=[];
 constructor(private duration:number,private audioAvailable:boolean){}
 line(line:string){const frame=line.match(/pts_time:([\d.e+-]+)/);if(frame&&Number.isFinite(Number(frame[1])))this.frame=Number(frame[1]);
  if(line==='resumen.cut=1'){if(this.frame>0&&this.frame<this.duration&&!this.cuts.includes(this.frame))this.cuts.push(this.frame);return;}
  const m=line.match(/^lavfi\.(black_start|black_end|silence_start|silence_end|scene_score)=([\d.e+-]+)$/);if(!m)return;const value=Number(m[2]);if(!Number.isFinite(value)||value<0)return;
  if(m[1]==='scene_score'){if(this.frame>0&&this.frame<this.duration&&!this.cuts.includes(this.frame))this.cuts.push(this.frame);return;}
  const black=m[1].startsWith('black'),start=m[1].endsWith('_start');const old=black?this.blackStart:this.silenceStart;
  if(start){if(old===null){if(black)this.blackStart=Math.min(value,this.duration);else this.silenceStart=Math.min(value,this.duration);}return;}
  if(old!==null){const end=Math.min(value,this.duration);if(end>old)(black?this.black:this.silence).push({start:old,end});if(black)this.blackStart=null;else this.silenceStart=null;}
 }
 finish():EditingSignals{for(const [start,list] of [[this.blackStart,this.black],[this.silenceStart,this.silence]] as const)if(start!==null&&start<this.duration&&!list.some(i=>i.start===start))list.push({start,end:this.duration});return {version:1,method:'ffmpeg-filters',black:this.black,silence:this.silence,audioAvailable:this.audioAvailable,blackPixelThreshold:.1,silenceDb:-35};}
}
export const editingVideoFilter=(threshold:number)=>`scale=320:-2,blackdetect=d=0.5:pix_th=0.1,metadata=mode=print:key=lavfi.black_start:file=-:direct=1,metadata=mode=print:key=lavfi.black_end:file=-:direct=1,select='gt(scene,${threshold})',metadata=mode=add:key=resumen.cut:value=1,metadata=mode=print:key=resumen.cut:file=-:direct=1`;
export const editingAudioFilter='aresample=16000,silencedetect=noise=-35dB:d=0.5,ametadata=mode=print:key=lavfi.silence_start:file=-:direct=1,ametadata=mode=print:key=lavfi.silence_end:file=-:direct=1';
export function intervalCoverage(rows:Interval[],start:number,end:number){let total=0,cursor=start;for(const row of [...rows].sort((a,b)=>a.start-b.start)){const left=Math.max(cursor,start,row.start),right=Math.min(end,row.end);if(right>left){total+=right-left;cursor=right;}}return total;}
