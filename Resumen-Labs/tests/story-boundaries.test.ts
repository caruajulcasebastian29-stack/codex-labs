import {expect,it} from 'vitest';
import type {AnalysisResult} from '../shared/src/types';
import {automaticStoryRange} from '../server/src/story-boundaries';

const analysis={
 schemaVersion:1,projectId:'film',createdAt:'today',
 options:{dialogue:true,audioIndex:1,language:'es',threshold:.3},
 shots:[],transcript:[],dialogueStatus:'done',
 editingSignals:{version:1,method:'ffmpeg-filters',audioAvailable:true,blackPixelThreshold:.1,silenceDb:-35,
  black:[{start:0,end:4},{start:42,end:55},{start:99,end:120}],
  silence:[{start:0,end:4},{start:40,end:55},{start:99,end:120}]}
} satisfies AnalysisResult;

it('uses only sustained blank and quiet edges even when there is an internal break',()=>{
 expect(automaticStoryRange(analysis,120)).toEqual({start:3.75,end:99.25});
});
it('preserves speech over black and keeps a scene after a silent sequence',()=>{
 const lines=[{id:'opening',start:2,end:3,text:'Ya empezó.',words:[],language:'es'}];
 const signals={...analysis.editingSignals,black:[{start:0,end:4},{start:99,end:114}]};
 expect(automaticStoryRange({...analysis,transcript:lines,editingSignals:signals},120)).toEqual({start:0,end:120});
});
it('keeps picture where there is no safe boundary evidence and rejects trimming away an entirely black movie',()=>{
 expect(automaticStoryRange({...analysis,editingSignals:undefined},120)).toEqual({start:0,end:120});
 const signals={...analysis.editingSignals,black:[{start:0,end:120}],silence:[{start:0,end:120}]};
 expect(automaticStoryRange({...analysis,editingSignals:signals},120)).toEqual({start:0,end:120});
});
