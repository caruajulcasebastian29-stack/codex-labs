import {request} from 'node:http';

/** One fresh loopback connection per check; never replay a mutation. */
export async function installedJson<T>(base:string,route:string,body:unknown,signal:AbortSignal):Promise<T>{
 const url=new URL(base);
 if(url.protocol!=='http:'||!['127.0.0.1','localhost'].includes(url.hostname)||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.port||Number(url.port)<1024||!route.startsWith('/api/')||/[\r\n#?]/.test(route))throw Error('Invalid installed-application endpoint.');
 const method=body===undefined?'GET':'POST',payload=body===undefined?undefined:Buffer.from(JSON.stringify(body));
 const label=method+' '+route;
 return new Promise((resolve,reject)=>{
  let settled=false;
  const fail=(error:unknown)=>{
   if(settled)return;settled=true;
   const code=(error as NodeJS.ErrnoException)?.code;
   const safeCode=typeof code==='string'&&/^[A-Z0-9_]{1,60}$/.test(code)?code:(error as Error)?.name==='TimeoutError'?'TIMEOUT':'CONNECTION_FAILED';
   reject(new Error(`Installed application ${label}: ${safeCode}`,{cause:error}));
  };
  const outgoing=request({hostname:url.hostname,port:url.port,path:route,method,agent:false,signal,headers:{Connection:'close',Accept:'application/json',...(payload?{'Content-Type':'application/json','Content-Length':payload.length}:{})}},response=>{
   const chunks:Buffer[]=[];let bytes=0;
   response.on('data',(chunk:Buffer)=>{bytes+=chunk.length;if(bytes>4*1024*1024){fail(Object.assign(new Error(),{code:'RESPONSE_TOO_LARGE'}));response.destroy();outgoing.destroy();}else chunks.push(chunk);});
   response.once('error',fail);
   response.once('aborted',()=>fail(Object.assign(new Error(),{code:'TRUNCATED_RESPONSE'})));
   response.once('end',()=>{
    if(settled)return;
    if(!response.complete){fail(Object.assign(new Error(),{code:'TRUNCATED_RESPONSE'}));return;}
    let value:any;try{value=JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));}catch{fail(Object.assign(new Error(),{code:'INVALID_JSON'}));return;}
    settled=true;
    if((response.statusCode??0)<200||(response.statusCode??0)>=300){reject(new Error(`Installed application ${label} failed (${response.statusCode}): ${String(value?.error||'request rejected').slice(0,1200)}`));return;}
    resolve(value as T);
   });
  });
  outgoing.once('error',fail);outgoing.end(payload);
 });
}
