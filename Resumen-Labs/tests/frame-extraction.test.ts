import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';
import {extractSceneFrame} from '../server/src/frame-extraction';
import {command} from '../server/src/voices';
const folders:string[]=[];afterEach(async()=>{await Promise.all(folders.splice(0).map(f=>rm(f,{recursive:true,force:true})));});
async function source(){const folder=await mkdtemp(path.join(os.tmpdir(),'scene-frame-'));folders.push(folder);const file=path.join(folder,'sparse.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=64x64:r=1:d=1','-f','lavfi','-i','color=c=red:s=64x64:r=1:d=1','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-c:v','libx264','-pix_fmt','yuv420p',file]);return {folder,file};}
it.each([{start:0,end:2,time:1.9,channel:0},{start:0,end:1,time:.9,channel:2}])('recovers a missing late frame within its own interval ($start–$end)',async row=>{
 const {folder,file}=await source(),out=path.join(folder,'frame.jpg'),run=vi.fn(command);await extractSceneFrame('ffmpeg',file,row,row.time,out,new AbortController().signal,run);expect(run).toHaveBeenCalledTimes(2);
 const b=await readFile(out);expect(b[0]).toBe(255);const rgb=execFileSync('ffmpeg',['-v','error','-i',out,'-vf','scale=1:1','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1']);expect(rgb[row.channel]).toBeGreaterThan(220);expect([...rgb].filter((_v,i)=>i!==row.channel).every(v=>v<30)).toBe(true);
},15000);
it('rejects successful exits with no output instead of attempting to publish a missing file',async()=>{
 const folder=await mkdtemp(path.join(os.tmpdir(),'scene-empty-'));folders.push(folder);const out=path.join(folder,'missing.jpg'),run=vi.fn(async()=> '');
 await expect(extractSceneFrame('ffmpeg','source.mp4',{start:0,end:2},1,out,new AbortController().signal,run)).rejects.toThrow('sin producir una imagen');expect(run).toHaveBeenCalledTimes(2);await expect(readFile(out)).rejects.toMatchObject({code:'ENOENT'});
});
it('never substitutes a frame from outside an entirely missing source interval',async()=>{
 const {folder,file}=await source();await expect(extractSceneFrame('ffmpeg',file,{start:3,end:4},3.5,path.join(folder,'missing.jpg'),new AbortController().signal)).rejects.toThrow('decodificación del fragmento');
},15000);
