import {it,expect} from 'vitest';
import {captionCues,captionsAss,escapeAss} from '../server/src/captions';
import type {VoiceResult} from '../server/src/voices';
const voice=(text:string)=>({segments:[{text,start:1,end:12}],duration:12}) as VoiceResult;
it('mantiene tiempos del párrafo y limita a dos líneas cortas',()=>{const cues=captionCues(voice('Una puerta se abre lentamente y una persona aparece bajo la lluvia mientras sostiene una carta.'),true);expect(cues[0].start).toBe(1);expect(cues.at(-1)?.end).toBe(12);for(const [i,c] of cues.entries()){expect(c.lines.length).toBeLessThanOrEqual(2);expect(c.lines.every(l=>Array.from(l).length<=14)).toBe(true);expect(c.end).toBeGreaterThan(c.start);if(i)expect(c.start).toBe(cues[i-1].end);}});
it('divide palabras largas y neutraliza comandos ASS',()=>{const cues=captionCues(voice('W'.repeat(80)),true,true);expect(cues.flatMap(c=>c.lines).join('')).toBe('W'.repeat(80));expect(cues.every(c=>c.lines.every(l=>l.length<=11))).toBe(true);expect(escapeAss('{\\pos(1,1)}')).toBe('｛＼pos(1,1)｝');expect(captionsAss(voice('Árbol, niño y corazón.'),true)).toContain('PlayResX: 720');});
it('no extiende subtítulos a huecos entre párrafos',()=>{const v={segments:[{text:'Hola',start:0,end:1},{text:'Otra frase',start:3,end:4}],duration:4} as VoiceResult;const c=captionCues(v,false);expect(c[0].end).toBe(1);expect(c[1].start).toBe(3);});
it('no reparte subtítulos entre acciones distintas cuando existen frases medidas',()=>{
 const v=voice('Una puerta roja. Una ventana azul.');v.segments[0].visualBeats=[{text:'Una puerta roja.',start:0,end:2,cueIds:['a'],shotIds:[],sourceRanges:[{start:10,end:15}]},{text:'Una ventana azul.',start:2,end:11,cueIds:['b'],shotIds:[],sourceRanges:[{start:30,end:45}]}];
 const cues=captionCues(v,false);expect(cues.map(c=>[c.start,c.end,c.lines.join(' ')])).toEqual([[1,3,'Una puerta roja.'],[3,12,'Una ventana azul.']]);
});
