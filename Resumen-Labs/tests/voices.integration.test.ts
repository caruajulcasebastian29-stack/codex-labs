import {it,expect} from 'vitest';
import {mkdtemp,mkdir,rm,copyFile,writeFile,readFile} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {randomUUID} from 'node:crypto';
import {Engine} from '../server/src/engine';import {Voices,PiperProvider,command,narrationSrt} from '../server/src/voices';import type {Projects} from '../server/src/projects';import type {Scripts,ScriptResult} from '../server/src/script';
it.skipIf(process.env.RUN_VOICE_TEST!=='1')('genera narración española con Piper real y comprueba señal no silenciosa',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'voice-real-'));let voices:Voices|undefined;
 try{await mkdir(path.join(dir,'p'));const engine=new Engine(dir),provider=new PiperProvider(engine);expect(await provider.ready()).toBe(true);const voice=(await provider.list()).find(v=>v.id==='es_ES-davefx-medium~0');expect(voice).toBeDefined();
 const script:ScriptResult={version:1,projectId:'p',revision:randomUUID(),sourceHash:'demo',createdAt:'2026',reviewedAt:'2026',options:{model:'none',format:'youtube',targetSeconds:30,wordsPerMinute:160,sourceHash:'demo',eventIds:['a','b']},segments:[{id:'a',eventId:'a',text:'Al llegar al puente, Ana encuentra el camino cerrado. Entonces escucha una advertencia que cambia sus planes.',start:20,end:25,evidence:['l1'],edited:false},{id:'b',eventId:'b',text:'Decide regresar al pueblo. Antes de irse, guarda la carta para descubrir quién la dejó allí.',start:40,end:48,evidence:['l2'],edited:false}]};
 const projects={get:async()=>({duration:90}),folder:()=>path.join(dir,'p')} as unknown as Projects;const scripts={state:async()=>({job:{status:'completed'},result:script,stale:false})} as unknown as Scripts;voices=new Voices(engine,projects,scripts,provider);await voices.start('p',{revision:script.revision,voice:voice!.id,speed:1,overrides:[]});let state=await voices.state('p');for(let i=0;i<600&&state.job.status==='running';i++){await new Promise(r=>setTimeout(r,100));state=await voices.state('p');}expect(state.job.status,state.job.message).toBe('completed');const r=state.result!;expect(r.duration).toBeGreaterThan(5);expect(r.segments[0].end).toBe(r.segments[1].start);const file=await voices.media('p',r.runId);const levels=await command('ffmpeg',['-v','error','-i',file,'-af','astats=metadata=1:reset=0,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-','-f','null','-'],new AbortController().signal);const values=[...levels.matchAll(/RMS_level=(-?[\d.]+)/g)].map(m=>Number(m[1]));expect(values.some(n=>n>-50&&n<0)).toBe(true);
 expect(r.options.delivery).toBe('storyteller');
 const saved=await readFile(path.join(dir,'p','voice.json')),audio=await readFile(file);
 const sampleText='La puerta estaba abierta. ¿Entrar o pedir ayuda? Ana guardó la carta y decidió esperar.';
 const action=await voices.preview('p',{voice:voice!.id,speed:1,delivery:'action',text:sampleText});
 expect(action.duration).toBeGreaterThan(2);expect(action.duration).toBeLessThan(60);
 const actionFile=await voices.previewMedia('p',action.previewId),actionAudio=await readFile(actionFile);
 const suspense=await voices.preview('p',{voice:voice!.id,speed:1,delivery:'suspense',text:sampleText});
 expect(suspense.duration).toBeGreaterThan(action.duration);
 const suspenseFile=await voices.previewMedia('p',suspense.previewId);
 expect(await readFile(path.join(dir,'p','voice.json'))).toEqual(saved);expect(await readFile(file)).toEqual(audio);
 expect((await voices.state('p')).result).toEqual(r);
 if(process.env.VOICE_DEMO_DIR){await mkdir(process.env.VOICE_DEMO_DIR,{recursive:true});await copyFile(file,path.join(process.env.VOICE_DEMO_DIR,'Narracion-de-prueba.wav'));await writeFile(path.join(process.env.VOICE_DEMO_DIR,'Narracion-de-prueba.srt'),narrationSrt(r));await writeFile(path.join(process.env.VOICE_DEMO_DIR,'Muestra-accion.wav'),actionAudio);await copyFile(suspenseFile,path.join(process.env.VOICE_DEMO_DIR,'Muestra-suspenso.wav'));await writeFile(path.join(process.env.VOICE_DEMO_DIR,'duracion.json'),JSON.stringify({duration:r.duration,segments:r.segments,previews:{action,suspense}},null,2));}
 }finally{voices?.shutdown();await rm(dir,{recursive:true,force:true});}
},90000);
