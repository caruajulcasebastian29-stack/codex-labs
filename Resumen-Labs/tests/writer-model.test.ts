import {expect,it} from 'vitest';
import {Story,type StoryModel} from '../server/src/story';
import type {Projects} from '../server/src/projects';
import type {Analysis} from '../server/src/analysis';

async function capabilities(models:string[]){
 const model:StoryModel={models:async()=>models,generate:async()=>{throw Error('Capabilities must not run inference.');}};
 return new Story({} as Projects,{} as Analysis,model).capabilities();
}

it('recomienda el escritor instalado sin cambiar la preferencia del modelo factual de 3b',async()=>{
 const result=await capabilities(['qwen3:4b','qwen2.5vl:3b','qwen2.5:3b']);
 expect(result).toMatchObject({ready:true,recommendedModel:'qwen2.5:3b',recommendedWriterModel:'qwen3:4b'});
 expect(result.models).toEqual(['qwen2.5:3b','qwen3:4b','qwen2.5vl:3b']);
});

it.each([
 {models:['qwen2.5:3b'],expected:'qwen2.5:3b'},
 {models:['local-text','qwen2.5:3b'],expected:'qwen2.5:3b'},
 {models:['qwen2.5:3b','qwen3:4b-custom'],expected:'qwen2.5:3b'},
 {models:['qwen2.5:3b','qwen3:4b-cloud'],expected:'qwen2.5:3b'},
 {models:['local-text','qwen2.5vl:3b'],expected:'local-text'}
])('usa la recomendación anterior si no está instalado el escritor exacto (%j)',async({models,expected})=>{
 const result=await capabilities(models);
 expect(result).toMatchObject({ready:true,recommendedModel:expected,recommendedWriterModel:expected});
 expect(result.models).toEqual(expect.arrayContaining(models));
});

it('permite que qwen3:4b sea ambas recomendaciones cuando es el único modelo de texto',async()=>{
 expect(await capabilities(['qwen2.5vl:3b','qwen3:4b'])).toMatchObject({ready:true,recommendedModel:'qwen3:4b',recommendedWriterModel:'qwen3:4b'});
});

it.each([{models:[]},{models:['qwen2.5vl:3b']}])('no recomienda un escritor cuando no hay ningún modelo de texto (%j)',async({models})=>{
 const result=await capabilities(models);
 expect(result.recommendedModel).toBeNull();
 expect(result.recommendedWriterModel).toBeNull();
 expect(result.ready).toBe(models.length>0);
});
