import { z } from 'zod';
export const SettingsSchema=z.object({ffmpegPath:z.string().trim().min(1).max(500),ffprobePath:z.string().trim().min(1).max(500)}).strict();
export type EngineSettings=z.infer<typeof SettingsSchema>;
export type Check={ok:boolean;version?:string;message:string};
export interface Health { app:string;version:string;checkedAt:string;ready:boolean;checks:{ffmpeg:Check;ffprobe:Check;storage:Check};system:{platform:string;cpu:string;cores:number;memoryGB:number;freeMemoryGB:number;freeDiskGB:number|null;dataDirectory:string};settings:EngineSettings;scope:string; }
export interface Project {id:string;name:string;sourceMediaId:string|null;duration:number;resolution:{width:number;height:number};fps:number;currentStage:number;createdAt:string;updatedAt:string;schemaVersion:1;}
export interface Scene {id:string;sourceStart:number;sourceEnd:number;description:string;interestScore:number;order:number;status:'kept'|'removed'|'manual';}
export interface ScriptLine {id:string;text:string;sceneIds:string[];outputStart:number|null;outputEnd:number|null;voiceId:string|null;}
export interface TimelineClip {id:string;sceneId:string;scriptLineId:string;sourceStart:number;sourceEnd:number;outputStart:number;outputEnd:number;}
export interface ExportConfig {platform:'youtube'|'tiktok';parts:number;cutPoints:number[];resolution:720|1080;quality:'standard'|'high';}
export interface AppSettings {targetDuration:number;model:string|null;temperature:number;tone:string;}

export interface MediaProject extends Project { videoStreamIndex?:number;originalName:string;sizeBytes:number;videoCodec:string;container:string;audioTracks:{index:number;codec:string;channels:number;language:string}[]; }

export const MediaProjectSchema=z.object({
 id:z.string().uuid(),name:z.string().min(1),originalName:z.string(),sourceMediaId:z.string().regex(/^source\.[a-z0-9]+$/),duration:z.number().positive(),videoStreamIndex:z.number().int().nonnegative().optional(),resolution:z.object({width:z.number().positive(),height:z.number().positive()}),fps:z.number().nonnegative(),currentStage:z.number().int(),createdAt:z.string().datetime(),updatedAt:z.string().datetime(),schemaVersion:z.literal(1),sizeBytes:z.number().positive(),videoCodec:z.string(),container:z.string(),audioTracks:z.array(z.object({index:z.number().int(),codec:z.string(),channels:z.number().nonnegative(),language:z.string()}))
});

export const AnalysisOptionsSchema=z.object({dialogue:z.boolean(),audioIndex:z.number().int().nonnegative().nullable(),language:z.enum(['auto','es','en','pt','fr','de','it']),threshold:z.number().min(0.1).max(0.8)}).strict();
export type AnalysisOptions=z.infer<typeof AnalysisOptionsSchema>;
export interface Shot {id:string;start:number;end:number;}
export interface TranscriptSegment {id:string;start:number;end:number;text:string;words:{start:number;end:number;text:string}[];language:string;edited?:boolean;}
export interface AnalysisResult {schemaVersion:1;projectId:string;createdAt:string;options:AnalysisOptions;shots:Shot[];transcript:TranscriptSegment[];dialogueStatus:'done'|'skipped'|'no_audio';editingSignals?:import('./editing-signals').EditingSignals;transcriptSource?:{kind:'srt';filename:string;importedAt:string;sha256:string;previousAnalysisFile:string};}
export interface AnalysisJob {status:'idle'|'running'|'completed'|'failed'|'cancelled'|'interrupted';phase:string;progress:number;message:string;updatedAt:string;}
export interface AnalysisState {job:AnalysisJob;result:AnalysisResult|null;revision?:string|null;}
