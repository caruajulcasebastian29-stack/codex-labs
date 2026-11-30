import {afterEach,expect,it,vi} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {VisualEvidence} from '../server/src/visual-evidence';
import {OllamaSemanticModel} from '../server/src/semantic-model';
const folders:string[]=[];
afterEach(async()=>{for(const f of folders.splice(0))await rm(f,{recursive:true,force:true});});
async function frames(){const folder=await mkdtemp(path.join(os.tmpdir(),'evidence-strip-'));folders.push(folder);const images=[];for(const [i,color] of ['0xff0000','0x00ff00','0x0000ff'].entries()){const f=path.join(folder,i+'.png');execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i',`color=c=${color}:s=160x90`,'-frames:v','1','-threads:v','1',f]);images.push((await readFile(f)).toString('base64'));}return {folder,images};}
it('preserves all three actual frames in chronological equal-sized panels and reuses the packed evidence',async()=>{
 const {folder,images}=await frames();let calls=0;const packer=new VisualEvidence(async()=>{calls++;return 'ffmpeg';}),signal=new AbortController().signal,packed=await packer.pack(images,signal);expect(await packer.pack(images,signal)).toBe(packed);expect(calls).toBe(1);const file=path.join(folder,'packed.jpg');await writeFile(file,Buffer.from(packed,'base64'));const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=width,height,pix_fmt,color_range','-of','json',file],{encoding:'utf8'}));expect(probe.streams[0]).toMatchObject({width:1152,height:216,pix_fmt:'yuvj420p',color_range:'pc'});const rgb=execFileSync('ffmpeg',['-v','error','-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{maxBuffer:4*1024*1024});for(let frame=0;frame<3;frame++){const offset=(108*1152+frame*384+192)*3;expect(rgb[offset+frame]).toBeGreaterThan(235);for(let channel=0;channel<3;channel++)if(channel!==frame)expect(rgb[offset+channel]).toBeLessThan(25);}
});
it('sends exactly one source window and one filmstrip in each independent vision request',async()=>{
 const {images}=await frames();let ordinal=0;
 const request=vi.fn(async(...args:any[])=>args[0]==='show'?{capabilities:['vision']}:{done:true,message:{content:JSON.stringify({windows:[{id:ordinal++?'b':'a',kind:'story',description:'Fotogramas de prueba.',visibleText:'',uncertainties:[]}]})}}),model=new OllamaSemanticModel(request,async()=> 'ffmpeg');
 const inputs=[{id:'a',start:0,end:3,sampleTimes:[0,1,2],images},{id:'b',start:3,end:6,sampleTimes:[3,4,5],images:[...images].reverse()}];
 await model.describe('local',inputs,new AbortController().signal);
 const calls=request.mock.calls.filter(c=>c[0]==='chat');expect(calls).toHaveLength(2);
 for(const [i,call] of calls.entries()){
  const body=call[1];expect(body.messages[1].images).toHaveLength(1);expect(body.messages[1].content).toContain('horizontal-panels-left-to-right');expect(body.messages[1].content).toContain('"panel":3,"time":'+(i?5:2));expect(body.messages[1].content).not.toContain('"id":"'+(i?'a':'b')+'"');expect(body.options.num_ctx).toBe(4096);
 }
 expect(calls[0][1].messages[1].images[0]).not.toBe(calls[1][1].messages[1].images[0]);expect(inputs[0].images).toHaveLength(3);
});
it('passes a single frame intact and respects cancellation before packing',async()=>{
 const ffmpeg=vi.fn(async()=> 'ffmpeg'),packer=new VisualEvidence(ffmpeg);expect(await packer.pack(['single-frame'],new AbortController().signal)).toBe('single-frame');expect(ffmpeg).not.toHaveBeenCalled();const controller=new AbortController();controller.abort();await expect(packer.pack(['a','b'],controller.signal)).rejects.toThrow();
});
