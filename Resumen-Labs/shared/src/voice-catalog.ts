import {z} from 'zod';

export const VoiceModelId=z.enum(['es_ES-davefx-medium','es_ES-sharvard-medium','es_MX-claude-high','es_AR-daniela-high']);
export type VoiceModelId=z.infer<typeof VoiceModelId>;
export const VoicePreparationOptions=z.object({voice:VoiceModelId}).strict();

export const VOICE_CATALOG:ReadonlyArray<{id:VoiceModelId;name:string;language:string;description:string}>=[
 {id:'es_ES-davefx-medium',name:'Davefx',language:'Español de España',description:'Voz Piper Davefx con acento de España.'},
 {id:'es_ES-sharvard-medium',name:'Sharvard',language:'Español de España',description:'Voz Piper Sharvard con acento de España.'},
 {id:'es_MX-claude-high',name:'Claude',language:'Español de México',description:'Voz Piper Claude con acento de México.'},
 {id:'es_AR-daniela-high',name:'Daniela',language:'Español de Argentina',description:'Voz Piper Daniela con acento de Argentina.'},
];

/** Current bundled recommendations, never an ordering claim about every online model. */
export function recommendedVoiceCast(voices:ReadonlyArray<{id:string}>){
 const match=(prefix:string,except?:string)=>voices.find(v=>v.id!==except&&(v.id===prefix||v.id.startsWith(prefix+'~')))?.id;
 const preferredRex=match('es_MX-claude-high');
 const gato=match('es_ES-davefx-medium')||voices.find(v=>v.id!==preferredRex)?.id||voices[0]?.id||'';
 const burro=match('es_MX-claude-high',gato)||match('es_ES-sharvard-medium',gato)||voices.find(v=>v.id!==gato)?.id||'';
 return {gato,burro};
}
