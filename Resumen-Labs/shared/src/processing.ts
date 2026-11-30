import {z} from 'zod';
import {AnalysisOptionsSchema} from './types';

export const ProcessingOptions=z.object({
 analysis:AnalysisOptionsSchema,
 model:z.string().trim().min(1).max(200),
 highlights:z.object({count:z.union([z.literal(4),z.literal(5)]),minSeconds:z.number().int().min(5).max(60),maxSeconds:z.number().int().min(15).max(90)}).strict().refine(o=>o.minSeconds<=o.maxSeconds).optional(),
 replaceExisting:z.boolean().default(false)
}).strict();
export type ProcessingOptions=z.infer<typeof ProcessingOptions>;
export interface ProcessingBlock {
 id:string;index:number;start:number;end:number;readStart:number;readEnd:number;
 status:'pending'|'analyzed'|'completed';
}
export interface ProcessingJob {
 status:'idle'|'running'|'completed'|'failed'|'cancelled'|'interrupted';
 phase:string;progress:number;message:string;blockIndex:number;totalBlocks:number;
 completedBlocks:number;reusedBlocks:number;updatedAt:string;
}
export interface ProcessingState {
 job:ProcessingJob;blocks:ProcessingBlock[];options:ProcessingOptions|null;
 hasExistingResults:boolean;resources?:{peakRssBytes:number;elapsedMs:number};
}
