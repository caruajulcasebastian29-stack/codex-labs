import {z} from 'zod';
export const ScriptUnit=z.object({id:z.string().regex(/^unit-\d+$/),text:z.string().trim().min(1).max(4000),visualQuery:z.string().trim().min(1).max(400),speaker:z.enum(['max','rex']).optional()}).strict();
export const EditingScriptInput=z.object({text:z.string().trim().min(1).max(100000),units:z.array(ScriptUnit).min(1).max(480)}).strict().superRefine((s,ctx)=>{if(new Set(s.units.map(u=>u.id)).size!==s.units.length||s.units.map(u=>u.text).join('\n\n')!==s.text)ctx.addIssue({code:'custom',message:'Los bloques deben conservar todo el guion, en su orden y sin duplicados.'});});
export type EditingUnit=z.infer<typeof ScriptUnit>;
export type EditingScript=z.infer<typeof EditingScriptInput>&{revision:string;createdAt:string};
export const ScriptSearchInput=z.object({revision:z.string().uuid(),model:z.string().trim().min(1).max(200),extend:z.boolean().default(false),start:z.number().finite().nonnegative().optional(),end:z.number().finite().positive().optional()}).strict().refine(({start,end}) => (start===undefined)===(end===undefined),{message:'Envía los dos límites o deja que la app los detecte.'});
export const EditingChapter=z.object({from:z.number().int().min(1).max(480),to:z.number().int().min(1).max(480)}).strict().refine(value=>value.from<=value.to);
export type EditingChapter=z.infer<typeof EditingChapter>;
export const EditingReviewInput=z.object({revision:z.string().uuid(),chapter:EditingChapter.optional()}).strict();
export const EditingVoiceInput=z.object({revision:z.string().uuid(),voice:z.string().min(1).max(200),speed:z.number().min(.75).max(1.3)}).strict();
export function parseEditingText(text:string):EditingUnit[]{
 const clean=text.replace(/\r\n?/g,'\n').replace(/^\s*\[cut-\d+\s*\|[^\n\]]+\][ \t]*$/gimu,'');
 const result:EditingUnit[]=[];for(const paragraph of clean.trim().split(/\n\s*\n/u).filter(Boolean)){
  const spoken=paragraph.replace(/^(MAX|REX|BURRO|GATO|NARRADOR)\s*:\s*/iu,'').trim();
  for(const sentence of new Intl.Segmenter('es',{granularity:'sentence'}).segment(spoken)){const part=sentence.segment.trim();if(part)result.push({id:'unit-'+(result.length+1),text:part,visualQuery:part.length<=400?part:''});}
 }return result;
}

// The transcript is the film's clock. The external editor only supplies labels and references.
const DialogueId=z.string().trim().min(1).max(160);
export const DialogueEdition=z.object({
 revision:z.string().regex(/^[\da-f]{64}$/),
 dialogues:z.array(z.object({
  id:DialogueId,start:z.number().finite().nonnegative(),end:z.number().finite().positive(),
  text:z.string(),speaker:z.string().trim().min(1).max(120).nullable()
 }).strict()).min(1).max(25000)
}).strict();
const originalDirective=/^\s*\(([^()]*\baudio original\b[^()]*)\)\s*$/iu;
export const RequiredMoment=z.object({
 start:z.number().finite().nonnegative(),
 end:z.number().finite().positive(),
 anchor:z.enum(['start','middle','end']).optional()
}).strict().refine(moment=>moment.end>moment.start);
export type RequiredMoment=z.infer<typeof RequiredMoment>;
const montageBlock=z.preprocess(value=>{
 if(!value||typeof value!=='object'||!('text' in value)||typeof value.text!=='string'||'audio' in value)return value;
 const directive=value.text.match(originalDirective)?.[1];
 if(!directive)return value;
 const clocks=directive.match(/(?:\d{1,2}:)?\d{1,3}:[0-5]\d(?:[.,]\d{1,3})?/g)??[];
 if(clocks.length===0&&!/\d/.test(directive))return {...value,audio:'original'};
 if(clocks.length!==2)return value;
 const seconds=(clock:string)=>Math.round(clock.replace(',','.').split(':').reduce((total,part)=>total*60+Number(part),0)*1000)/1000;
 return {...value,audio:'original',sourceStart:seconds(clocks[0]),sourceEnd:seconds(clocks[1])};
},z.object({
 first:DialogueId.optional(),last:DialogueId.optional(),text:z.string().trim().min(1).max(4000).optional(),
 transition:z.enum(['cut','fade']).default('cut'),
 audio:z.enum(['narration','original']).optional(),
 sourceStart:z.number().finite().nonnegative().optional(),
 sourceEnd:z.number().finite().positive().optional(),
 required:RequiredMoment.optional(),
 timeBasis:z.enum(['confirmed','dialogue-estimate']).optional()
}).strict().refine(block=>(block.audio==='original'||(!!block.text&&!originalDirective.test(block.text)))&&
 ((block.sourceStart===undefined)===(block.sourceEnd===undefined))&&
 ((block.first===undefined)===(block.last===undefined))&&
 (block.first!==undefined?block.timeBasis===undefined:block.sourceStart!==undefined&&block.timeBasis!==undefined)));
export const TimedMontageInput=z.object({
 movieFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 dialogueRevision:z.string().regex(/^[\da-f]{64}$/).optional(),
 blocks:z.array(montageBlock).min(1).max(480)
}).strict();

export const MountRequest=z.object({
 keepFullCuts:z.boolean().optional(),
 revision:z.string().uuid(),
 planToken:z.string().regex(/^[a-f0-9]{64}$/).optional(),
 transitions:z.array(z.object({boundary:z.number().int().min(1).max(479),choice:z.enum(['cut','accept'])}).strict()).max(479).optional()
}).strict();
