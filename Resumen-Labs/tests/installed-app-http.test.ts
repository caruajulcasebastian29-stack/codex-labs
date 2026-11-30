import {afterEach,expect,it} from 'vitest';
import {createServer,type Server,type IncomingMessage,type ServerResponse} from 'node:http';
import type {AddressInfo} from 'node:net';
import {installedJson} from '../scripts/installed-app-http';
const servers:Server[]=[];
async function fixture(handler:(req:IncomingMessage,res:ServerResponse)=>void){const server=createServer(handler);servers.push(server);await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));return {server,base:'http://127.0.0.1:'+(server.address() as AddressInfo).port};}
afterEach(async()=>{await Promise.all(servers.splice(0).map(server=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve());})));});
it('polls delayed local responses on fresh connections and preserves JSON mutations',async()=>{
 let connections=0;const received:unknown[]=[];
 const {base,server}=await fixture((req,res)=>{expect(req.headers.connection).toBe('close');let text='';req.on('data',chunk=>text+=chunk);req.on('end',()=>{received.push({method:req.method,text});setTimeout(()=>res.end('{"job":{"status":"completed"}}'),60);});});
 server.on('connection',()=>connections++);
 for(const body of [undefined,{revision:'current'}])await expect(installedJson(base,'/api/projects/fixture/synchronization',body,AbortSignal.timeout(1000))).resolves.toEqual({job:{status:'completed'}});
 expect(connections).toBe(2);expect(received).toEqual([{method:'GET',text:''},{method:'POST',text:'{"revision":"current"}'}]);
});
it('reports a dropped mutation with route and cause without replaying it',async()=>{
 let mutations=0;const {base}=await fixture(req=>{mutations++;req.socket.destroy();});
 await expect(installedJson(base,'/api/projects/fixture/synchronization',{revision:'private-content'},AbortSignal.timeout(1000))).rejects.toMatchObject({message:'Installed application POST /api/projects/fixture/synchronization: ECONNRESET'});
 expect(mutations).toBe(1);
});
it('bounds headers and partial bodies by caller cancellation',async()=>{
 for(const partial of [false,true]){const {base}=await fixture((_req,res)=>{if(partial){res.writeHead(200);res.write('{');}});await expect(installedJson(base,'/api/health',undefined,AbortSignal.timeout(100))).rejects.toThrow('ABORT_ERR');}
});
it('rejects redirects and oversized responses',async()=>{
 for(const large of [false,true]){const {base}=await fixture((_req,res)=>{if(large)res.end(JSON.stringify({data:'x'.repeat(4*1024*1024)}));else{res.writeHead(302,{Location:'https://example.invalid'});res.end('{}');}});await expect(installedJson(base,'/api/health',undefined,AbortSignal.timeout(1000))).rejects.toThrow(large?'RESPONSE_TOO_LARGE':'302');}
});
it('rejects remote or credential-bearing origins before connecting',async()=>{
 for(const base of ['http://example.com:3711','http://user:secret@127.0.0.1:3711','http://127.0.0.1:3711/other','https://127.0.0.1:3711'])await expect(installedJson(base,'/api/health',undefined,new AbortController().signal)).rejects.toThrow('Invalid installed-application endpoint');
});
