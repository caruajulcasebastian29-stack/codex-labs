import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect} from 'vitest';import {LocalScriptRetrieval,rankVisualVectors} from '../server/src/script-retrieval';import {parseEditingText,EditingScriptInput} from '../shared/src/script-editing';
it('ranks semantic vectors without treating the highest similarity as an acceptance',()=>{const query=Array(768).fill(0);query[0]=1;const wrong=[...query],other=Array(768).fill(0);other[1]=1;expect(rankVisualVectors(query,[{id:'other',vector:other},{id:'wrong-but-similar',vector:wrong}])).toEqual([{id:'wrong-but-similar',score:1},{id:'other',score:0}]);expect(()=>rankVisualVectors([1],[])).toThrow();});
it('preserves a long sentence with a legacy speaker label without arbitrary word cuts',()=>{const words=Array.from({length:70},(_,i)=>'palabra'+i).join(' '),units=parseEditingText('REX: '+words);expect(units.map(u=>u.text).join(' ')).toBe(words);expect(units).toHaveLength(1);expect(units[0].speaker).toBeUndefined();expect(units[0].visualQuery).toBe('');expect(EditingScriptInput.safeParse({text:units.map(u=>u.text).join('\n\n'),units}).success).toBe(false);units[0].visualQuery='una imagen concreta';expect(EditingScriptInput.safeParse({text:units.map(u=>u.text).join('\n\n'),units}).success).toBe(true);});

it('directs users to preparation when retrieval model files are missing or incomplete',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'retrieval-preflight-'));
 try{
  const retrieval=new LocalScriptRetrieval('python',directory);
  const expected={status:409,message:expect.stringContaining('Preparar búsqueda inteligente local')};
  await expect(retrieval.assertPrepared()).rejects.toMatchObject(expected);
  for(const name of ['text_model_quantized.onnx','vision_model_quantized.onnx','tokenizer.json']){
   await writeFile(join(directory,name),'incomplete');
  }
  await expect(retrieval.assertPrepared()).rejects.toMatchObject(expected);
 }finally{await rm(directory,{recursive:true,force:true});}
});
