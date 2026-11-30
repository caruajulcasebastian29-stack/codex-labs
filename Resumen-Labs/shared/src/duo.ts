import {z} from 'zod';

export const NarratorModeSchema=z.enum(['single','duo','gato','burro']);
export const ScriptSectionSchema=z.enum(['trailer','dialogue']);
export const HumorLevelSchema=z.enum(['playful','bold']);
export const NarratorSpeakerSchema=z.enum(['gato','burro']);
export const NarratorIntentSchema=z.enum(['neutral','curious','excited','confident','worried','sad','tender','sarcastic']);
export const NarratorActionSchema=z.enum(['idle','talk','gesture','point','shrug','surprised','laugh','comfort','stop_spoiler','hold_head','facepalm','step_in','return_to_corner','duck']);
export const VisualBeatSchema=z.object({
 text:z.string().trim().min(1).max(4000),
 visualQuery:z.string().trim().min(1).max(4000).optional(),
 cueIds:z.array(z.string().min(1).max(160)).min(1).max(100),
 shotIds:z.array(z.string().min(1).max(160)).max(100).default([])
}).strict();
export const NarratorTurnSchema=z.object({
 id:z.string().min(1).max(160),speaker:NarratorSpeakerSchema,
 kind:z.enum(['story','comment','sketch']),intent:NarratorIntentSchema,action:NarratorActionSchema,
 text:z.string().trim().min(1).max(4000),
 stageDirection:z.string().trim().min(1).max(400).optional(),
 visualBeats:z.array(VisualBeatSchema).min(1).max(40).optional()
}).strict();

export type NarratorMode=z.infer<typeof NarratorModeSchema>;
export type ScriptSection=z.infer<typeof ScriptSectionSchema>;
export type HumorLevel=z.infer<typeof HumorLevelSchema>;
export type NarratorSpeaker=z.infer<typeof NarratorSpeakerSchema>;
export type NarratorIntent=z.infer<typeof NarratorIntentSchema>;
export type NarratorAction=z.infer<typeof NarratorActionSchema>;
export type NarratorTurn=z.infer<typeof NarratorTurnSchema>;
export const NARRATOR_NAMES:Record<NarratorSpeaker,string>={gato:'Max',burro:'Rex'};
export const NARRATOR_INTENT_LABELS:Record<NarratorIntent,string>={neutral:'tono natural',curious:'curioso',excited:'enérgico y claro',confident:'seguro',worried:'preocupado',sad:'triste',tender:'cálido',sarcastic:'sarcasmo contenido'};
export const NARRATOR_MODES:{id:NarratorMode;label:string;description:string}[]=[
 {id:'single',label:'Narrador actual',description:'Una sola narración, sin personajes ni turnos.'},
 {id:'duo',label:'Max y Rex',description:'Conversación, narración y pequeñas intervenciones entre ambos.'},
 {id:'gato',label:'Max',description:'Relato claro, orgullo teatral, picardía y vulnerabilidad.'},
 {id:'burro',label:'Rex',description:'Relato cercano, asociaciones rápidas y ojo para lo que sienten los demás.'}
];

/** Action and emotion are production cues. Only text is spoken. */
export const spokenTurnText=(turns:Pick<NarratorTurn,'text'>[])=>turns.map(turn=>turn.text).join(' ');
