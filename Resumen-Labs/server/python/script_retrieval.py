"""Local SigLIP2 candidate retrieval. Similarity is NEVER visual acceptance.

A single bounded JSON-lines worker loads verified ONNX weights once per job.
No downloads, arbitrary code, pickle, torch or cloud access in this process.
"""
import argparse,base64,hashlib,json,os,sys
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer
FILES={"text_model_quantized.onnx":"3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400","vision_model_quantized.onnx":"5f2b401c1a4fc095702a5d45348e17ad46c4f87064085365b43c6e8eaa5c0070","tokenizer.json":"cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322"}
def emit(value):print(json.dumps(value,separators=(",",":"),allow_nan=False),flush=True)
def normalized(array):
    value=np.asarray(array,dtype=np.float32)
    if value.ndim!=2 or value.shape[0]!=1 or value.shape[1]!=768 or not np.isfinite(value).all():raise ValueError("El índice devolvió un vector inválido.")
    norm=float(np.linalg.norm(value))
    if norm<=0:raise ValueError("Vector vacío.")
    return (value[0]/norm).tolist()
def main():
    args=argparse.ArgumentParser();args.add_argument('--model-dir',required=True);directory=args.parse_args().model_dir
    if ort.__version__!='1.31.1':raise ValueError('Repara el entorno privado ONNX.')
    for name,expected in FILES.items():
        file=os.path.join(directory,name)
        if os.path.islink(file):raise ValueError('Modelo enlazado no válido.')
        with open(file,'rb') as stream:actual=hashlib.file_digest(stream,'sha256').hexdigest()
        if actual!=expected:raise ValueError('El modelo de búsqueda no coincide con su hash: '+name)
    options=ort.SessionOptions();options.intra_op_num_threads=2;options.inter_op_num_threads=1;options.log_severity_level=3
    vision=ort.InferenceSession(os.path.join(directory,'vision_model_quantized.onnx'),sess_options=options,providers=['CPUExecutionProvider'])
    text=ort.InferenceSession(os.path.join(directory,'text_model_quantized.onnx'),sess_options=options,providers=['CPUExecutionProvider'])
    tokenizer=Tokenizer.from_file(os.path.join(directory,'tokenizer.json'));tokenizer.no_truncation();tokenizer.enable_padding(length=64,pad_id=0,pad_token='<pad>')
    emit({'ready':True,'method':'siglip2-int8','dimension':768})
    while True:
        raw=sys.stdin.buffer.readline(2*1024*1024+1)
        if not raw:break
        if len(raw)>2*1024*1024:raise ValueError('La solicitud excede el límite.')
        op=None
        try:
            request=json.loads(raw);op=request.get('op')
            if op=='text':
                query=request.get('query')
                if not isinstance(query,str) or not 1<=len(query)<=400 or '\0' in query:raise ValueError('La búsqueda visual no es válida.')
                encoded=tokenizer.encode(query)
                if len(encoded.ids)>64:raise ValueError('La indicación visual supera 64 tokens. Acórtala sin modificar la narración.')
                outputs=text.run(['pooler_output'],{'input_ids':np.array([encoded.ids],dtype=np.int64)})
                emit({'vector':normalized(outputs[0])})
            elif op=='images':
                images=request.get('rgb')
                if not isinstance(images,list) or not 1<=len(images)<=3:raise ValueError('Faltan imágenes de la ventana.')
                vectors=[]
                for image in images:
                    data=base64.b64decode(image,validate=True)
                    if len(data)!=224*224*3:raise ValueError('El fotograma RGB no mide 224×224.')
                    pixels=np.frombuffer(data,dtype=np.uint8).reshape(224,224,3).astype(np.float32).transpose(2,0,1)[None]/127.5-1
                    vectors.append(vision.run(['pooler_output'],{'pixel_values':pixels})[0])
                emit({'vector':normalized(np.mean(vectors,axis=0))})
            else:raise ValueError('Operación de búsqueda desconocida.')
        except Exception as error:emit({'error':str(error)[:500],'queryInvalid':op=='text' and isinstance(error,ValueError)})
if __name__=='__main__':
    try:main()
    except Exception as error:emit({'fatal':str(error)[:700]});sys.exit(1)
