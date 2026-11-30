import {expect,it} from 'vitest';
import {NARRATOR_NAMES} from '../shared/src/duo';
import {GENRE_DIRECTION,PRESENTER_PROFILES} from '../shared/src/presenter-profiles';
import {duoWritingContext,duoNarrationIssues} from '../server/src/duo';
import {dialogueExchange,parseScriptExchange} from '../server/src/script-exchange';
import {fingerprint} from '../server/src/story';
import type {AnalysisResult,MediaProject} from '../shared/src/types';

const project={id:'movie',name:'Prueba',duration:20} as MediaProject;
const analysis:AnalysisResult={schemaVersion:1,projectId:'movie',createdAt:'today',options:{dialogue:true,audioIndex:0,language:'es',threshold:.3},dialogueStatus:'done',transcript:[{id:'first',start:1,end:3,text:'Comienza.',words:[],language:'es'},{id:'last',start:10,end:12,text:'Termina.',words:[],language:'es'}],shots:[{id:'silent',start:4,end:8},{id:'future',start:15,end:18}]};
const turn=(speaker:string)=>({speaker,kind:'story',intent:'neutral',action:'talk',text:'Comienza y termina.'});
const draft=()=>({version:1,projectId:'movie',analysisHash:fingerprint(analysis),baseRevision:null,segments:[{cueIds:['first','last'],shotIds:['silent'],turns:[turn('max'),turn('rex')]}]});

it('importa Max y Rex en las asignaciones existentes sin romper guiones antiguos',()=>{
 const data=draft(),result=parseScriptExchange(JSON.stringify(data),project,analysis,null);
 expect(result.segments[0].turns?.map(t=>NARRATOR_NAMES[t.speaker])).toEqual(['Max','Rex']);
 expect(result.segments[0].sourceRanges).toContainEqual({start:4,end:8});
 data.segments[0].turns=[turn('gato'),turn('burro')];
 expect(parseScriptExchange(JSON.stringify(data),project,analysis,null).segments).toEqual(result.segments);
 data.segments[0].shotIds=['future'];
 expect(()=>parseScriptExchange(JSON.stringify(data),project,analysis,null)).toThrow('no acompaña');
});

it('usa la misma identidad y guía por género en ambos caminos de escritura',()=>{
 const exported=dialogueExchange(project,analysis,null),local=duoWritingContext('duo','bold',[]);
 expect(PRESENTER_PROFILES.gato.name).toBe('Max');expect(PRESENTER_PROFILES.burro.name).toBe('Rex');
 expect(local.relationship).toContain('presentadores originales');
 expect(local.actingProfiles).toEqual(PRESENTER_PROFILES);expect(local.genreDirection).toEqual(GENRE_DIRECTION);
 expect(exported).toContain('speaker (max o rex)');expect(exported).toContain('max-rex-2');
 expect(exported).toContain('latino neutro-mexicano');expect(exported).toContain('toque españolado o neutro profundo');
 expect(exported).toContain('Narrador principal');expect(exported).not.toContain('sin acento mexicano');
 expect(exported).toContain(JSON.stringify(GENRE_DIRECTION,null,2));
 expect(exported).not.toContain('Gato con Botas');
});

it('detecta acotaciones de los nombres nuevos sin rechazar vocativos ni personajes reales citados',()=>{
 expect(duoNarrationIssues([{text:'Max asiente. Rex se queda mirando.'}])).toEqual(expect.arrayContaining([expect.objectContaining({code:'presenter_direction'})]));
 expect(duoNarrationIssues([{text:'Max, mira ese puente. ¿Qué opinas, Rex?'}])).toEqual([]);
 expect(duoNarrationIssues([{eventId:'e',text:'Max mira el mapa.'}],[{id:'e',description:'Max mira el mapa.',dialogues:[]}])).toEqual([]);
});
