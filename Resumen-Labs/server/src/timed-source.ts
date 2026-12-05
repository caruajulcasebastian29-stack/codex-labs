import {createHash} from 'node:crypto';
import type {TranscriptSegment} from '../../shared/src/types';

export type DialogueReference={first?:string;last?:string;hash:string};

export function dialogueReference(rows:TranscriptSegment[],first?:string,last?:string):DialogueReference|null{
 let selected=rows;
 if(first!==undefined){
  const a=rows.findIndex(row=>row.id===first),b=rows.findIndex(row=>row.id===last);
  if(a<0||b<a)return null;
  selected=rows.slice(a,b+1);
 }
 const entries=selected.map(({id,start,end,text})=>({id,start,end,text}));
 return {...(first!==undefined?{first,last}:{}),hash:createHash('sha256').update(JSON.stringify(entries)).digest('hex')};
}

export function referenceIsCurrent(rows:TranscriptSegment[],reference:DialogueReference){
 return dialogueReference(rows,reference.first,reference.last)?.hash===reference.hash;
}
