import {z} from 'zod';

export const LOCAL_WRITER_MODEL='qwen3:4b';
export const ComponentName=z.enum(['python','whisper','voice','ollama','story-model','writer-model','vision-model','script-matcher','all']);
export type ComponentName=z.infer<typeof ComponentName>;
export const ComponentsRequest=z.object({name:ComponentName}).strict();
export interface ComponentJob {
 status:'idle'|'running'|'completed'|'failed'|'cancelled'|'interrupted';
 component:ComponentName|'studio'|null;phase:string;message:string;progress:number|null;
 bytes:number;totalBytes:number|null;
}
export interface ComponentsState {
 supported:boolean;
 studioReady?:boolean;
 recommendations?:{transcription:string;max:string;rex:string;writer:string|null;vision?:string|null};
 job:ComponentJob;
 items:{id:Exclude<ComponentName,'all'>;label:string;ready:boolean;message:string}[];
 downloadScope:string;
}
