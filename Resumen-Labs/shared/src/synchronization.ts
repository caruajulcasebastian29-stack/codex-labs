import {z} from 'zod';
import type {ScriptSection} from './duo';
export const SynchronizationOptions=z.object({
 voiceRunId:z.string().uuid(),model:z.string().trim().min(1).max(200).optional(),
 forceStudy:z.boolean().optional(),
storyStart:z.number().finite().nonnegative().optional(),storyEnd:z.number().finite().positive().optional()
}).strict();
export const SynchronizationRevision=z.object({revision:z.string().uuid()}).strict();
export const SynchronizationChoice=z.object({revision:z.string().uuid(),windowId:z.string().min(1).max(160),manualReview:z.boolean().optional(),sourceStart:z.number().finite().nonnegative().optional()}).strict().refine(v=>v.sourceStart===undefined||v.manualReview===true);
export type SceneKind='story'|'credits'|'logo'|'black'|'unclear';
export type StudiedWindow={id:string;shotId:string;start:number;end:number;sampleTimes:number[];kind:SceneKind;description:string;visibleText:string;uncertainties:string[]};
export type PhraseMatch={windowId:string;start:number;end:number;description:string;reason:string;verification?:'model'|'manual'};
export type VisualCheck={windowId:string;start:number;end:number;accepted:boolean;kind:SceneKind;reason:string};
export type SynchronizedPhrase={checks?:VisualCheck[];section?:ScriptSection;visualQuery?:string;id:string;segmentId:string;text:string;start:number;end:number;kind?:'story'|'comment'|'sketch';match:PhraseMatch|null;reviewed:boolean;reason:string};
export type SynchronizationResult={version:1;revision:string;projectId:string;analysisHash:string;sourceSignature:string;voiceRunId:string;createdAt:string;model:string;evidencePolicy?:string;storyStart:number;storyEnd:number;options:z.infer<typeof SynchronizationOptions>;coverage:{studied:number;total:number;sampledFrames:number;maxWindowSeconds:number};phrases:SynchronizedPhrase[];reviewedAt:string|null};
export type StudyProgress={lastSavedAt?:string;total:number;completed:number;pending:number;pass:number;maxPasses:number;batch?:{size:number;number:number;completed:number;saved:number;phase:'reading'|'saved'|'releasing'};activity?:{attempted:number;saved:number;rejected:number;lastIssue?:{start:number;end:number;reason:string}};current?:{frame?:{number:number;total:number};start:number;end:number;attempt:number;maxAttempts:number;stage?:'images'|'model';startedAt?:string}};
export type SearchProgress={voiceRunId:string;analysisHash:string;sourceHash:string;phrase:number;phrases:number;query:string;checked:number;total:number;uncertain:number;stage:'selection'|'images'|'verification'|'saved'|'recheck';startedAt:string;candidate?:{start:number;end:number};part?:{number:number;total:number;from:number;to:number}};
export type SynchronizationState={searchProgress?:SearchProgress;job:{status:string;progress:number;message:string};result:SynchronizationResult|null;stale:boolean;voiceReady:boolean;voiceRunId:string|null;duration:number;windows:StudiedWindow[];models:string[];recommendedModel:string|null;studyProgress?:StudyProgress|null};
