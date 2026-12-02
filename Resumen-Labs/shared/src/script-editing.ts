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
 const result:EditingUnit[]=[];for(const paragraph of text.replace(/\r\n?/g,'\n').trim().split(/\n\s*\n/u).filter(Boolean)){
  const spoken=paragraph.replace(/^(MAX|REX|BURRO|GATO|NARRADOR)\s*:\s*/iu,'').trim();
  for(const sentence of new Intl.Segmenter('es',{granularity:'sentence'}).segment(spoken)){const part=sentence.segment.trim();if(part)result.push({id:'unit-'+(result.length+1),text:part,visualQuery:part.length<=400?part:''});}
 }return result;
}
