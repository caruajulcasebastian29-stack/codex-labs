import {it,expect} from 'vitest';
import {mkdtemp,writeFile,rm,readdir,utimes} from 'node:fs/promises';
import path from 'node:path';import os from 'node:os';
import {renderKey,pruneCache} from '../server/src/render-cache';
import type {MontageClip,MontageSettings} from '../server/src/montage';
const clip={id:'a',sourceStart:2,frames:90,frameStart:0,text:'Texto',paragraphId:'p',evidenceStart:1,evidenceEnd:6} satisfies MontageClip;
const settings={format:'youtube',resolution:'720',fit:'contain'} satisfies MontageSettings;
it('la clave detecta cambios visuales y conserva imágenes al cambiar texto o subtítulos',()=>{const key=renderKey('source','encoder',clip,settings);expect(renderKey('source','encoder',{...clip,text:'Otro',frameStart:900}, {...settings,captions:'large'})).toBe(key);expect(renderKey('new-source','encoder',clip,settings)).not.toBe(key);expect(renderKey('source','new-encoder',clip,settings)).not.toBe(key);expect(renderKey('source','encoder',{...clip,frames:89},settings)).not.toBe(key);expect(renderKey('source','encoder',clip,{...settings,format:'tiktok'})).not.toBe(key);});
it('limita espacio y elimina primero los archivos antiguos sin tocar otros archivos',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'cache-'));try{const a='a'.repeat(64)+'.mp4',b='b'.repeat(64)+'.mp4';await writeFile(path.join(dir,a),'123456');await writeFile(path.join(dir,b),'123456');await writeFile(path.join(dir,'notes.txt'),'keep');await utimes(path.join(dir,a),new Date(0),new Date(0));await pruneCache(dir,7,1000);expect((await readdir(dir)).sort()).toEqual([b,'notes.txt'].sort());await pruneCache(dir,100,0);expect(await readdir(dir)).toEqual(['notes.txt']);}finally{await rm(dir,{recursive:true,force:true});}});
