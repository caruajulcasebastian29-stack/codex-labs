import {spawn} from 'node:child_process';

export const LOCAL_NLP_TIMEOUT_MS=180000;

export async function runLocalNlp(python:string,helper:string,stdin:string,signal:AbortSignal,timeoutMs:number=LOCAL_NLP_TIMEOUT_MS):Promise<string>{
 signal.throwIfAborted();
 return new Promise((resolve,reject)=>{
  const child=spawn(python,[helper],{windowsHide:true,stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8',OMP_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1'}});
  const output:Buffer[]=[],errors:Buffer[]=[];let size=0,errorSize=0,done=false;
  const finish=(error?:Error)=>{if(done)return;done=true;clearTimeout(timer);signal.removeEventListener('abort',abort);error?reject(error):resolve(Buffer.concat(output).toString('utf8'));};
  const stop=(error:Error)=>{child.kill('SIGKILL');finish(error);};
  const abort=()=>stop(signal.reason instanceof Error?signal.reason:Error('Estudio cancelado. La narración se conserva.'));
  const timer=setTimeout(()=>stop(Error('El analizador local excedió el plazo. Revisa su preparación; la narración se conserva.')),timeoutMs);
  signal.addEventListener('abort',abort,{once:true});
  child.stdout.on('data',(bytes:Buffer)=>{size+=bytes.length;if(size>32768){stop(Error('El analizador local devolvió demasiados datos.'));return;}output.push(bytes);});
  child.stderr.on('data',(bytes:Buffer)=>{if(errorSize<4096){errors.push(bytes.subarray(0,4096-errorSize));errorSize+=bytes.length;}});
  child.once('error',error=>finish(error));
  child.once('close',code=>finish(code===0?undefined:Error('No se pudo analizar el guion. Pulsa «Preparar sincronización de imágenes». '+Buffer.concat(errors).toString('utf8').slice(-700))));
  child.stdin.on('error',()=>{});child.stdin.end(stdin);if(signal.aborted)abort();
 });
}
