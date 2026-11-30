import {expect,it} from 'vitest';
import {studyWindows,spokenPhrases,rankSceneWindows} from '../server/src/scene-search';
import type {StudiedWindow} from '../shared/src/synchronization';
it('covers the whole film and subdivides long shots instead of omitting silent scenes',()=>{
 const windows=studyWindows([{id:'opening',start:0,end:11},{id:'silent',start:11,end:24},{id:'ending',start:24,end:25}],25);
 expect(windows.map(w=>[w.start,w.end])).toEqual([[0,8],[8,11],[11,19],[19,24],[24,25]]);
 expect(windows.every(w=>w.sampleTimes.length===3&&w.sampleTimes.every(t=>t>=w.start&&t<w.end))).toBe(true);
 for(const invalid of [[{id:'gap',start:1,end:25}],[{id:'short',start:0,end:20}],[{id:'overlap',start:0,end:20},{id:'last',start:19,end:25}]])expect(()=>studyWindows(invalid,25)).toThrow();
});
it('keeps exactly the spoken text including punctuation when splitting actions',()=>{
 for(const text of ['¿Lo ves? Él abre la puerta. Luego entra.','No, espérate. Es el amor verdadero, amigo mío...','Una mujer observa, después saluda; luego regresa.'])expect(spokenPhrases(text).join(' ')).toBe(text);
});
it('visual evidence can rank ahead of a misleading dialogue cue from another scene',()=>{
 const windows:StudiedWindow[]=[{id:'near',shotId:'a',start:0,end:8,sampleTimes:[1,4,7],kind:'story',description:'Un hombre trabaja frente a una consola.',visibleText:'',uncertainties:[]},{id:'far',shotId:'b',start:100,end:108,sampleTimes:[101,104,107],kind:'story',description:'Una mujer abre una puerta roja.',visibleText:'',uncertainties:[]}];
 expect(rankSceneWindows('Una mujer abre la puerta roja.',windows,s=>s===0?'Una mujer abre una puerta roja.':'',{start:0,end:8})[0].id).toBe('far');
});
