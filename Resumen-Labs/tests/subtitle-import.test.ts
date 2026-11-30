import {it,expect} from 'vitest';
import {parseSrt} from '../server/src/subtitle-import';
it('permite voces solapadas y conserva ambas sin inventar tiempos de palabra',()=>{
 const r=parseSrt('1\n00:00:01,000 --> 00:00:03,000\n- Hola.\n\n2\n00:00:02,000 --> 00:00:04,000\n- Buenas.\n',5);
 expect(r.map(s=>[s.start,s.end,s.text,s.words])).toEqual([[1,3,'- Hola.',[]],[2,4,'- Buenas.',[]]]);
});
it.each(['','1\n00:60:00,000 --> 00:61:01,000\nMal','1\n00:00:03,000 --> 00:00:01,000\nMal','1\n00:00:00,000 --> 00:00:01,000\n','1\n00:00:01,000 --> 00:00:02,000\nSí\n\n2\n00:00:00,000 --> 00:00:01,000\nDesordenado'])('rechaza archivos incompletos o tiempos ambiguos sin ocultar fragmentos',content=>{expect(()=>parseSrt(content,10)).toThrow();});
