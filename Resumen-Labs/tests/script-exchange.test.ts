import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,mkdir,readFile,writeFile,rm,readdir} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import path from 'node:path';import os from 'node:os';import request from 'supertest';
import {Engine} from '../server/src/engine';import {createApp} from '../server/src/app';
import {dialogueExchange,parseScriptExchange} from '../server/src/script-exchange';
import {fingerprint} from '../server/src/story';import {presenterDelivery,PRESENTER_PROFILE_VERSION} from '../shared/src/presenter-profiles';
import type {AnalysisResult,MediaProject} from '../shared/src/types';
let directory:string;
beforeEach(async()=>{directory=await mkdtemp(path.join(os.tmpdir(),'script-exchange-'));});afterEach(async()=>{await rm(directory,{recursive:true,force:true});});
const project={id:'movie',name:'Película de prueba',duration:12} as MediaProject;
const analysis=():AnalysisResult=>({schemaVersion:1,projectId:'movie',createdAt:'today',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},shots:[{id:'shot-1',start:0,end:6},{id:'shot-2',start:6,end:12}],transcript:[{id:'cue-1',start:1,end:3,text:'Se cerró la puerta.',words:[],language:'es'},{id:'cue-2',start:8,end:10,text:'La llave está aquí.',words:[],language:'es'}],dialogueStatus:'done'});
const draft=(a=analysis(),id=project.id)=>({version:1,profileVersion:PRESENTER_PROFILE_VERSION,projectId:id,analysisHash:fingerprint(a),baseRevision:null as string|null,segments:[{cueIds:['cue-1'],shotIds:['shot-1'],turns:[{speaker:'gato',kind:'story',intent:'confident',action:'talk',text:'La puerta está cerrada.'},{speaker:'burro',kind:'sketch',intent:'curious',action:'gesture',text:'Muy bien. ¿Y ahora cómo la abren?'}]}]});
it('exporta todos los diálogos, incluidos los últimos de un documento largo, con personalidades persistentes',()=>{
 const a=analysis();a.transcript=Array.from({length:3000},(_,i)=>({...a.transcript[0],id:'line-'+i,text:'Texto completo '+i+' '+'á'.repeat(100)}));
 const text=dialogueExchange(project,a,null);expect(Buffer.byteLength(text)).toBeGreaterThan(32000);for(const line of a.transcript)expect(text).toContain(JSON.stringify({id:line.id,start:line.start,end:line.end,text:line.text}));expect(text).toContain('FIN DE LA EXPORTACIÓN COMPLETA');expect(text).toContain('PERSONALIDADES');
});
it('conserva texto, personajes, dirección y planos, sin necesitar mapa local',()=>{const a=analysis(),d=draft(a),r=parseScriptExchange('```json\n'+JSON.stringify(d)+'\n```',project,a,null);expect(r.sourceBasis).toBe('analysis');expect(r.reviewedAt).toBeNull();expect(r.segments[0].turns?.map(({id,...t})=>t)).toEqual(d.segments[0].turns);expect(r.segments[0].sourceRanges).toEqual([{start:0,end:6}]);});
it.each(['movie','hash','cue','shot','order','partial','action'])('rechaza %s incompatible o incompleto',kind=>{const a=analysis(),d=draft(a);if(kind==='movie')d.projectId='another';if(kind==='hash')d.analysisHash='a'.repeat(64);if(kind==='cue')d.segments[0].cueIds=['foreign'];if(kind==='shot')d.segments[0].shotIds=['shot-2'];if(kind==='action')d.segments[0].turns[0].action='execute';if(kind==='order')d.segments=[{...d.segments[0],cueIds:['cue-2'],shotIds:[]},d.segments[0]];const text=JSON.stringify(d);expect(()=>parseScriptExchange(kind==='partial'?text.slice(0,-10):text,project,a,null)).toThrow();});
it('rechaza un reemplazo basado en una revisión anterior',()=>{expect(()=>parseScriptExchange(JSON.stringify(draft()),project,analysis(),'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')).toThrow(/cambió/);});
it('conserva contraste entre personajes sin acelerar automáticamente a Rex ni superar la velocidad elegida',()=>{expect(presenterDelivery('burro','excited',1,'comedy',true).speed).toBeGreaterThan(presenterDelivery('gato','sarcastic',1,'comedy',true).speed);expect(presenterDelivery('burro','excited',1,'comedy',true).speed).toBeLessThanOrEqual(1);expect(presenterDelivery('burro','tender',1,'comedy',true)).toEqual({speed:.94,delivery:'drama'});expect(presenterDelivery('burro','excited',1.3,'comedy',true).speed).toBeLessThanOrEqual(1.3);expect(presenterDelivery('gato','sad',.75,'comedy',true).speed).toBe(.75);expect(presenterDelivery('burro','excited',1,'comedy',false)).toEqual({speed:1,delivery:'comedy'});});
it('conserva acotaciones separadas de las palabras que se locutan',()=>{
 const a=analysis(),d=draft(a);
 Object.assign(d.segments[0].turns[1],{stageDirection:'Pausa el video y mira al compañero en silencio.'});
 const r=parseScriptExchange(JSON.stringify(d),project,a,null);
 expect(r.segments[0].turns?.[1].stageDirection).toBe('Pausa el video y mira al compañero en silencio.');
 expect(r.segments[0].text).not.toContain('Pausa el video');
 Object.assign(d.segments[0].turns[1],{stageDirection:'x'.repeat(401)});
 expect(()=>parseScriptExchange(JSON.stringify(d),project,a,null)).toThrow(/formato/);
});
it('distingue la guía actual de respuestas antiguas sin perder compatibilidad con los guiones guardados',()=>{
 const a=analysis(),d=draft(a);
 expect(parseScriptExchange(JSON.stringify(d),project,a,null).importedProfileVersion).toBe(PRESENTER_PROFILE_VERSION);
 const {profileVersion:_profile,...legacy}=d;
 expect(parseScriptExchange(JSON.stringify(legacy),project,a,null).importedProfileVersion).toBe('max-rex-1');
 expect(()=>parseScriptExchange(JSON.stringify({...d,profileVersion:'max-rex-0'}),project,a,null)).toThrow(/estilo anterior/);
});
it('HTTP acepta más de 32 KB, conserva historial y permite voz sin Ollama; cambiar diálogos lo invalida',async()=>{
 const file=path.join(directory,'source.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=32x32:d=12:r=1','-c:v','libx264',file]);const bytes=await readFile(file),app=createApp(new Engine(path.join(directory,'data')));
 const imported=await request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name','test.mp4').set('X-File-Size',String(bytes.length)).send(bytes);expect(imported.status).toBe(201);const id=imported.body.id,base='/api/projects/'+id,folder=path.join(directory,'data','projects',id),a={...analysis(),projectId:id};await writeFile(path.join(folder,'analysis.json'),JSON.stringify(a));
 const d=draft(a,id);d.segments=Array.from({length:24},(_,i)=>({...d.segments[0],turns:[{...d.segments[0].turns[0],text:'Texto '+i+' '+('narración '.repeat(200))}]}));const text=JSON.stringify(d);expect(Buffer.byteLength(text)).toBeGreaterThan(32000);
 Object.assign(d.segments[0].turns[0],{stageDirection:'Rex pausa la película y mira a Max.'});
 const first=await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(JSON.stringify(d));expect(first.status,first.text).toBe(200);expect(first.body.segments.at(-1).text).toBe(d.segments.at(-1)!.turns[0].text.trim());expect((await request(app).get(base+'/script')).body.stale).toBe(false);
 expect((await request(app).get(base+'/script/text')).text).toContain('(Rex pausa la película y mira a Max.)');
 expect(JSON.stringify((await request(app).get(base+'/voice')).body.paragraphs)).not.toContain('Rex pausa la película');
 expect((await request(app).post(base+'/script/review').send({revision:first.body.revision})).status).toBe(200);expect((await request(app).get(base+'/voice')).body.scriptReady).toBe(true);
 const before=(await request(app).get(base+'/script')).body.result;expect((await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(text)).status).toBe(409);
 d.baseRevision=before.revision;d.segments=d.segments.slice(0,1);const second=await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(JSON.stringify(d));expect(second.status,second.text).toBe(200);
 const backup=JSON.parse(await readFile(path.join(folder,'script-history',before.revision+'.json'),'utf8'));expect(backup).toEqual(before);
 const restored=await request(app).post(base+'/script/restore').send({revision:before.revision});expect(restored.status,restored.text).toBe(200);expect(restored.body.segments).toEqual(before.segments);
 a.transcript[0].text='La puerta sigue abierta.';await writeFile(path.join(folder,'analysis.json'),JSON.stringify(a));expect((await request(app).get(base+'/script')).body.stale).toBe(true);expect((await request(app).get(base+'/voice')).body.scriptReady).toBe(false);
});

it('vincula cada frase a sus propios planos sin mezclar las fuentes de la escena',()=>{
 const a=analysis(),d=draft(a);d.segments[0].cueIds=['cue-1','cue-2'];d.segments[0].shotIds=['shot-1','shot-2'];
 Object.assign(d.segments[0].turns[0],{text:'Cierra la puerta. Encuentra la llave.',visualBeats:[{text:'Cierra la puerta.',cueIds:['cue-1'],shotIds:['shot-1']},{text:'Encuentra la llave.',cueIds:['cue-2'],shotIds:['shot-2']}]});
 const result=parseScriptExchange(JSON.stringify(d),project,a,null),scene=result.segments[0],turn=scene.turns![0],beats=scene.visualBindings![turn.id];
 expect(beats.map(b=>b.sourceRanges)).toEqual([[{start:0,end:6}],[{start:6,end:12}]]);
 expect(beats[0].sourceRanges).not.toEqual(scene.sourceRanges);
 const exported=dialogueExchange(project,a,result.revision,result);expect(exported).toContain('GUION ACTUAL PARA CONSERVAR Y VINCULAR');expect(exported).toContain('Cierra la puerta. Encuentra la llave.');expect(exported).toContain('visualBeats');
});
it.each(['missing-text','reordered','foreign-cue','foreign-shot','timestamp','fake-verified'])('rechaza un mapa visual %s sin admitir tiempos o verificaciones inventados',kind=>{
 const a=analysis(),d=draft(a),beat:any={text:d.segments[0].turns[0].text,cueIds:['cue-1'],shotIds:['shot-1']};
 if(kind==='missing-text')beat.text='La puerta.';if(kind==='reordered')beat.text='cerrada está puerta La.';if(kind==='foreign-cue')beat.cueIds=['cue-2'];if(kind==='foreign-shot')beat.shotIds=['shot-2'];if(kind==='timestamp')beat.start=9;if(kind==='fake-verified')beat.verified=true;
 Object.assign(d.segments[0].turns[0],{visualBeats:[beat]});expect(()=>parseScriptExchange(JSON.stringify(d),project,a,null)).toThrow();
});
it('exporta solo descripciones visuales actuales aprobadas, sin convertir sugerencias del modelo en evidencia',()=>{
 const a=analysis(),hash=fingerprint(a),records:any[]=[{shotId:'shot-1',sourceHash:hash,reviewedAt:'today',reviewedText:'Cierra la puerta roja.'},{shotId:'shot-2',sourceHash:hash,reviewedAt:null,description:'Sugerencia sin revisar.'},{shotId:'shot-2',sourceHash:'old',reviewedAt:'today',reviewedText:'Descripción antigua.'},{shotId:'foreign',sourceHash:hash,reviewedAt:'today',reviewedText:'Plano ajeno.'}];
 const block=dialogueExchange(project,a,null,undefined,records);expect(block).toContain('DESCRIPCIONES VISUALES REVISADAS (1)');expect(block).toContain('Cierra la puerta roja.');for(const text of ['Sugerencia sin revisar.','Descripción antigua.','Plano ajeno.'])expect(block).not.toContain(text);
});

it('normalizes legacy scripts to dialogue and lets a thematic trailer precede an earlier chronological body',()=>{
 const a=analysis(),d=draft(a),first=d.segments[0];
 const data={...d,segments:[
  {...first,section:'trailer',cueIds:['cue-2'],shotIds:['shot-2']},
  {...first,section:'trailer',cueIds:['cue-1'],shotIds:['shot-1']},
  {...first},
  {...first,section:'dialogue',cueIds:['cue-2'],shotIds:['shot-2']},
 ]};
 const result=parseScriptExchange(JSON.stringify(data),project,a,null);
 expect(result.segments.map(s=>[s.section,s.start])).toEqual([['trailer',8],['trailer',1],['dialogue',1],['dialogue',8]]);
 expect(parseScriptExchange(JSON.stringify(d),project,a,null).segments[0].section).toBe('dialogue');
 expect(parseScriptExchange(JSON.stringify({...d,segments:[data.segments[0]]}),project,a,null).segments[0].section).toBe('trailer');
});

it('rejects trailers after dialogue and retains chronological validation within the dialogue body',()=>{
 const a=analysis(),d=draft(a),first=d.segments[0];
 for(const segments of [
  [{...first},{...first,section:'trailer'}],
  [{...first,section:'trailer'},{...first,section:'dialogue'},{...first,section:'trailer'}],
  [{...first,section:'trailer'},{...first,section:'dialogue',cueIds:['cue-2'],shotIds:['shot-2']},{...first,section:'dialogue'}],
 ])expect(()=>parseScriptExchange(JSON.stringify({...d,segments}),project,a,null)).toThrow(/TRAILER|orden/);
 for(const section of ['TRAILER','intro','',null,1])expect(()=>parseScriptExchange(JSON.stringify({...d,segments:[{...first,section}]}),project,a,null)).toThrow(/formato/);
});

it('round-trips saved sections and trailer queries without losing words or inventing source times',()=>{
 const a=analysis(),d=draft(a),first=d.segments[0];
 const intro={...first,section:'trailer',turns:[{...first.turns[0],text:'La puerta está cerrada.',visualBeats:[{text:'La puerta está cerrada.',visualQuery:'puerta está cerrada.',cueIds:['cue-1'],shotIds:['shot-1']}]}]};
 const result=parseScriptExchange(JSON.stringify({...d,segments:[intro,{...first}]}),project,a,null),turn=result.segments[0].turns![0];
 expect(turn.visualBeats?.[0].visualQuery).toBe('puerta está cerrada.');
 expect(result.segments[0].visualBindings?.[turn.id][0]).toMatchObject({text:turn.text,visualQuery:'puerta está cerrada.',cueIds:['cue-1'],shotIds:['shot-1'],sourceRanges:[{start:0,end:6}]});
 const exported=dialogueExchange(project,a,result.revision,result);
 expect(exported).toContain('ESTRUCTURA: TRAILER Y DIÁLOGOS');expect(exported).toContain('section (trailer o dialogue)');expect(exported).toContain('En dialogue no se admite visualQuery');
 const block=exported.split('GUION ACTUAL PARA CONSERVAR Y VINCULAR\n')[1],saved=JSON.parse(block.slice(block.indexOf('{'),block.lastIndexOf('}')+1));
 expect(saved.segments.map((s:{section:string})=>s.section)).toEqual(['trailer','dialogue']);
 const roundTrip=parseScriptExchange(JSON.stringify(saved),project,a,result.revision);
 expect(roundTrip.segments.map(s=>s.section)).toEqual(['trailer','dialogue']);expect(roundTrip.segments.map(s=>s.text)).toEqual(result.segments.map(s=>s.text));
 expect(roundTrip.segments[0].turns?.[0].visualBeats).toEqual(turn.visualBeats);
});

it('trailer sections still reject foreign movie references and dialogue sections reject visualQuery',()=>{
 const a=analysis(),d=draft(a),first=d.segments[0],mapped={...first.turns[0],visualBeats:[{text:first.turns[0].text,visualQuery:'puerta está cerrada.',cueIds:['cue-1'],shotIds:['shot-1']}]};
 for(const section of [undefined,'dialogue'])expect(()=>parseScriptExchange(JSON.stringify({...d,segments:[{...first,section,turns:[mapped]}]}),project,a,null)).toThrow(/TRAILER/);
 for(const update of [{cueIds:['foreign']},{shotIds:['foreign']}])expect(()=>parseScriptExchange(JSON.stringify({...d,segments:[{...first,section:'trailer',...update}]}),project,a,null)).toThrow(/no pertenece|no acompaña/);
});

it('TXT labels trailer and conversation once, keeps those labels out of speech and leaves legacy TXT unchanged',async()=>{
 const file=path.join(directory,'source.mp4');execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=blue:s=32x32:d=12:r=1','-c:v','libx264',file]);
 const bytes=await readFile(file),app=createApp(new Engine(path.join(directory,'data')));
 const imported=await request(app).post('/api/projects/import').set('Content-Type','application/octet-stream').set('X-File-Name','test.mp4').set('X-File-Size',String(bytes.length)).send(bytes);expect(imported.status).toBe(201);
 const id=imported.body.id,base='/api/projects/'+id,folder=path.join(directory,'data','projects',id),a={...analysis(),projectId:id};await writeFile(path.join(folder,'analysis.json'),JSON.stringify(a));
 const d=draft(a,id),first=d.segments[0],data={...d,segments:[{...first,section:'trailer'},{...first,section:'trailer'},first]};
 const inserted=await request(app).post(base+'/script/import').set('Content-Type','text/plain').send(JSON.stringify(data));expect(inserted.status,inserted.text).toBe(200);
 const saved=await readFile(path.join(folder,'script.json'),'utf8'),txt=(await request(app).get(base+'/script/text')).text;
 expect(txt.match(/^TRAILER$/gm)).toHaveLength(1);expect(txt.match(/^CONVERSACIÓN$/gm)).toHaveLength(1);
 expect(txt.indexOf('\nTRAILER\n')).toBeLessThan(txt.indexOf('\n1. '));expect(txt.indexOf('\nCONVERSACIÓN\n')).toBeLessThan(txt.indexOf('\n3. '));
 expect(txt).toContain(first.turns[0].text);expect(txt).toContain(first.turns[1].text);
 const speech=(await request(app).get(base+'/voice')).body.paragraphs;expect(speech.map((p:{text:string})=>p.text)).toEqual(data.segments.flatMap(s=>s.turns.map(t=>t.text)));
 expect(speech.every((p:{text:string})=>!p.text.includes('TRAILER')&&!p.text.includes('CONVERSACIÓN'))).toBe(true);expect(await readFile(path.join(folder,'script.json'),'utf8')).toBe(saved);
 // Reopen an actual pre-section saved format; TXT must preserve its original layout.
 const legacy=JSON.parse(saved);legacy.segments=legacy.segments.slice(2);delete legacy.segments[0].section;await writeFile(path.join(folder,'script.json'),JSON.stringify(legacy));
 const oldTxt=(await request(app).get(base+'/script/text')).text;expect(oldTxt).not.toMatch(/^(TRAILER|CONVERSACIÓN)$/m);expect(oldTxt).toContain('\n\n1. MAX (');
 const bodyOnly={...legacy,segments:legacy.segments.map((s:object)=>({...s,section:'dialogue'}))};await writeFile(path.join(folder,'script.json'),JSON.stringify(bodyOnly));
 expect((await request(app).get(base+'/script/text')).text).toBe(oldTxt);
});
