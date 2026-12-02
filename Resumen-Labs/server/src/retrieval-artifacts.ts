import {stat} from 'node:fs/promises';
import {join} from 'node:path';

const base='https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/ba1f3b0843f24bc5417d38e19c37b287d719b2f4/';
export const RETRIEVAL_ARTIFACTS=[
 {filename:'text_model_quantized.onnx',url:base+'onnx/text_model_quantized.onnx',bytes:283438275,sha256:'3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400'},
 {filename:'vision_model_quantized.onnx',url:base+'onnx/vision_model_quantized.onnx',bytes:94553333,sha256:'5f2b401c1a4fc095702a5d45348e17ad46c4f87064085365b43c6e8eaa5c0070'},
 {filename:'tokenizer.json',url:base+'tokenizer.json',bytes:34363039,sha256:'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322'},
] as const;
export const RETRIEVAL_RECIPE='siglip2-int8-rgb-bilinear224-mean3-v1';

export async function retrievalArtifactsPresent(directory:string){
 const available=await Promise.all(RETRIEVAL_ARTIFACTS.map(async artifact=>{
  try{
   const file=await stat(join(directory,artifact.filename));
   return file.isFile()&&file.size===artifact.bytes;
  }catch(error){
   if((error as NodeJS.ErrnoException).code==='ENOENT')return false;
   throw error;
  }
 }));
 return available.every(Boolean);
}
