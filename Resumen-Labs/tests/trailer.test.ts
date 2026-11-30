import {expect,it} from 'vitest';
import {literalVisualQuery,validateTrailerPhrases} from '../server/src/trailer';

const text='Un hombre busca un lugar para vivir mientras su hija camina por el jardín de la antigua casa.';
const parts=[{text:'Un hombre busca un lugar para vivir',candidates:[{id:'p0:a',text:'Un hombre'},{id:'p0:b',text:'un lugar'}]},{text:'mientras su hija camina por el jardín de la antigua casa.',candidates:[{id:'p1:a',text:'su hija'},{id:'p1:b',text:'el jardín'}]}];
it('keeps grammatical trailer phrases and their literal anchors without authoring narration or times',()=>{
 const result=validateTrailerPhrases(text,parts);expect(result.map(p=>p.text).join(' ')).toBe(text);
 expect(result[0].candidates).toEqual(parts[0].candidates);expect(result.every(p=>!('start' in p)&&!('end' in p))).toBe(true);
});
it.each([
 [parts[0]],
 [parts[1],parts[0]],
 [{...parts[0],candidates:[{id:'foreign',text:'una nave'}]},parts[1]],
 [{...parts[0],candidates:[{id:'same',text:'Un hombre'},{id:'same',text:'un lugar'}]},parts[1]],
 [{...parts[0],candidates:[{id:'partial',text:'hombre busca u'}]},parts[1]],
 [{...parts[0],endWord:7},parts[1]],
].map(value=>({value})))('rejects missing/reordered words and invented, duplicated or altered anchor references',({value})=>{
 expect(()=>validateTrailerPhrases(text,value)).toThrow();
});
it('preserves accents/punctuation and refuses a substring of a different word',()=>{
 expect(validateTrailerPhrases('Él mira su casa.',[{text:'Él mira su casa.',candidates:[{id:'only',text:'su casa.'}]}])[0].candidates[0].text).toBe('su casa.');
 expect(literalVisualQuery('Un hombre busca una casa.','hombre busca')).toBe(true);
 expect(literalVisualQuery('Un hombre busca una casa.','hombre busca un')).toBe(false);
});
