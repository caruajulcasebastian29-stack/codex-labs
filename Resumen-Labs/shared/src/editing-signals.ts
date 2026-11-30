export type Interval={start:number;end:number};
export type EditingSignals={version:1;method:'ffmpeg-filters';black:Interval[];silence:Interval[];audioAvailable:boolean;blackPixelThreshold:number;silenceDb:number};
