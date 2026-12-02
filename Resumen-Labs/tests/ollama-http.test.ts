import {afterEach,describe,expect,it,vi} from 'vitest';
import {createServer,type Server,type ServerResponse,type IncomingMessage} from 'node:http';
import type {AddressInfo} from 'node:net';
import {createOllamaClientForTests,OllamaHttpError} from '../server/src/ollama-http';

const servers:Server[]=[];
async function fixture(handler:(req:IncomingMessage,res:ServerResponse)=>void){
 const server=createServer(handler);servers.push(server);
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
 return {server,client:createOllamaClientForTests((server.address() as AddressInfo).port)};
}
afterEach(async()=>{await Promise.all(servers.splice(0).map(server=>new Promise<void>((resolve,reject)=>{server.closeAllConnections();server.close(error=>error?reject(error):resolve());})));});

describe('bounded native local Ollama transport',()=>{
 it('waits for delayed headers within its configured deadline and sends JSON only to the fixed local route',async()=>{
  let received:unknown;
  const {client}=await fixture((req,res)=>{
   expect(req.url).toBe('/api/chat');expect(req.method).toBe('POST');
   expect(req.headers['content-type']).toBe('application/json');
   const chunks:Buffer[]=[];req.on('data',chunk=>chunks.push(chunk));
   req.on('end',()=>{received=JSON.parse(Buffer.concat(chunks).toString('utf8'));setTimeout(()=>res.end('{"done":true,"message":{"content":"respuesta"}}'),80);});
  });
  await expect(client('chat',{model:'local',stream:false},undefined,1000)).resolves.toEqual({done:true,message:{content:'respuesta'}});
  expect(received).toEqual({model:'local',stream:false});
 });

 it('closes the actual connection when the total deadline expires before headers',async()=>{
  let announce!:(req:IncomingMessage)=>void;
  const accepted=new Promise<IncomingMessage>(resolve=>{announce=resolve;});
  const {client}=await fixture((req,_res)=>announce(req));
  // Control only the deadline clock. TCP acceptance and socket closure remain
  // real I/O, so scheduler delays cannot expire the request before the fixture
  // has observed the connection whose destruction this test must verify.
  vi.useFakeTimers({toFake:['setTimeout','clearTimeout']});
  try{
   let settled=false;
   const result=client('generate',{prompt:'private prompt'},undefined,150).catch(error=>{settled=true;return error;});
   const req=await accepted;const closed=new Promise<void>(resolve=>req.socket.once('close',()=>resolve()));
   vi.advanceTimersByTime(149);await Promise.resolve();expect(settled).toBe(false);
   vi.advanceTimersByTime(1);const error=await result;
   expect(error).toBeInstanceOf(OllamaHttpError);expect(error.code).toBe('OLLAMA_TIMEOUT');
   expect(error.cause.code).toBe('ETIMEDOUT');expect(error.message).not.toContain('private prompt');
   await closed;
  }finally{vi.useRealTimers();}
 });

 it('closes the actual connection on caller cancellation during a partial body',async()=>{
  let announce!:(req:IncomingMessage)=>void;
  const accepted=new Promise<IncomingMessage>(resolve=>{announce=resolve;});
  const {client}=await fixture((req,res)=>{res.writeHead(200,{'Content-Type':'application/json'});res.write('{"done":');announce(req);});
  const abort=new AbortController();const result=client('chat',{images:['private image']},abort.signal,1000).catch(error=>error);
  const req=await accepted;const closed=new Promise<void>(resolve=>req.socket.once('close',()=>resolve()));abort.abort();
  const error=await result;expect(error.code).toBe('OLLAMA_CANCELLED');expect(error.cause.code).toBe('ABORT_ERR');
  await closed;
 });

 it('does not connect for an already cancelled request or a disallowed endpoint',async()=>{
  let connections=0;const {client,server}=await fixture((_req,res)=>res.end('{}'));
  server.on('connection',()=>connections++);
  const abort=new AbortController();abort.abort();
  await expect(client('tags',undefined,abort.signal)).rejects.toMatchObject({code:'OLLAMA_CANCELLED'});
  for(const endpoint of ['../generate','http://example.com','generate?url=x','pull'])await expect(client(endpoint)).rejects.toMatchObject({code:'OLLAMA_INVALID_ENDPOINT'});
  expect(connections).toBe(0);
 });

 it('rejects local HTTP failures without including backend contents',async()=>{
  const {client}=await fixture((_req,res)=>{res.writeHead(500);res.end('secret prompt and model response');});
  const error=await client('generate',{}).catch(error=>error);
  expect(error.code).toBe('OLLAMA_HTTP_500');expect(error.message).toContain('HTTP 500');
  expect(error.message).not.toContain('secret');expect(error.cause.message).not.toContain('secret');
 });

 it('recognizes the local repeat-limit HTTP 500 without treating other 500s as recoverable',async()=>{
  const {client}=await fixture((_req,res)=>{
   res.writeHead(500,{'Content-Type':'application/json'});
   res.end(JSON.stringify({error:'prediction aborted, token repeat limit reached'}));
  });
  await expect(client('chat',{})).rejects.toMatchObject({code:'OLLAMA_TOKEN_REPEAT'});
 });

 it('rejects redirects without contacting their destination',async()=>{
  let destinationHits=0;const destination=await fixture((_req,res)=>{destinationHits++;res.end('{}');});
  const target=(destination.server.address() as AddressInfo).port;
  const {client}=await fixture((_req,res)=>{res.writeHead(302,{Location:`http://127.0.0.1:${target}/private`});res.end();});
  await expect(client('version')).rejects.toMatchObject({code:'OLLAMA_REDIRECT_REJECTED'});
  expect(destinationHits).toBe(0);
 });

 it('rejects complete HTTP responses containing truncated JSON without exposing their text',async()=>{
  const {client}=await fixture((_req,res)=>res.end('{"private-model-response":'));
  const error=await client('generate',{}).catch(error=>error);
  expect(error.code).toBe('OLLAMA_INVALID_JSON');expect(error.message).not.toContain('private-model-response');
 });

 it('rejects an interrupted response instead of accepting its prefix',async()=>{
  const {client}=await fixture((_req,res)=>{
   res.writeHead(200,{'Content-Type':'application/json','Content-Length':'1000'});res.write('{"done":true}');
   setTimeout(()=>res.destroy(),30);
  });
  await expect(client('ps')).rejects.toMatchObject({code:'OLLAMA_TRUNCATED_RESPONSE'});
 });

 it.each([true,false])('bounds response size with a declared length: %s',async declared=>{
  const size=2*1024*1024+1;
  const {client}=await fixture((_req,res)=>{
   res.writeHead(200,declared?{'Content-Length':String(size)}:{});res.end(Buffer.alloc(size,32));
  });
  await expect(client('tags')).rejects.toMatchObject({code:'OLLAMA_RESPONSE_TOO_LARGE'});
 });

 it('rejects excessive request data before opening a connection',async()=>{
  let connections=0;const {client,server}=await fixture((_req,res)=>res.end('{}'));server.on('connection',()=>connections++);
  await expect(client('chat',{images:['a'.repeat(16*1024*1024)]})).rejects.toMatchObject({code:'OLLAMA_REQUEST_TOO_LARGE'});
  expect(connections).toBe(0);
 });

 it('keeps a bounded actionable error when the local model server is absent',async()=>{
  const {client,server}=await fixture((_req,res)=>res.end('{}'));
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));servers.splice(servers.indexOf(server),1);
  await expect(client('version',undefined,undefined,1000)).rejects.toMatchObject({code:'ECONNREFUSED',cause:{code:'ECONNREFUSED'}});
 });

 it('rejects invalid or unbounded deadlines before opening a connection',async()=>{
  let connections=0;const {client,server}=await fixture((_req,res)=>res.end('{}'));server.on('connection',()=>connections++);
  for(const timeout of [0,-1,NaN,Infinity,1200001])await expect(client('version',undefined,undefined,timeout)).rejects.toMatchObject({code:'OLLAMA_INVALID_TIMEOUT'});
  expect(connections).toBe(0);
 });
});
