import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {expect,it,vi} from 'vitest';
import {StudyProgressDisplay} from '../client/src/SynchronizationPanel';
import type {SynchronizationState} from '../shared/src/synchronization';
const state=():SynchronizationState=>({job:{status:'running',progress:47,message:'Grupo 77: lectura 3 de 10'},result:null,stale:false,voiceReady:true,voiceRunId:'voice',duration:4000,windows:[],models:[],recommendedModel:null,studyProgress:{total:605,completed:577,pending:28,pass:2,maxPasses:2,batch:{size:10,number:77,completed:2,saved:577,phase:'reading'},current:{start:3812.2,end:3820.2,attempt:2,maxAttempts:3,stage:'model'}}});
const render=(s:SynchronizationState)=>renderToStaticMarkup(createElement(StudyProgressDisplay,{state:s}));
it('displays saved movie coverage rather than the weighted global workflow percent',()=>{
 const s=state(),html=render(s);expect(html).toContain('577 de 605');expect(html).toContain('95.4 %');expect(html).toContain('max="605" value="577"');expect(html).not.toContain('value="47"');
 s.studyProgress!.completed=578;s.studyProgress!.pending=27;expect(render(s)).toContain('max="605" value="578"');expect(render(s)).toContain('95.5 %');
});
it('shows exact retry, film range and real elapsed time without inventing inference progress',()=>{
 const clock=vi.spyOn(Date,'now').mockReturnValue(180000);try{const s=state();s.studyProgress!.current!.startedAt=new Date(60000).toISOString();const html=render(s);expect(html).toContain('63:32.20–63:40.20');expect(html).toContain('intento 2 de 3');expect(html).toContain('2 min 0 s');expect(html).toContain('no informa un porcentaje dentro de cada lectura');}finally{clock.mockRestore();}
});
it('shows a stopped lot and retains the technical JPEG detail without claiming it is still reading',()=>{
 const s=state();s.job={status:'failed',progress:47,message:'[mjpeg] Non full-range YUV; ff_frame_thread_encoder_init failed'};const html=render(s);expect(html).toContain('No se pudo crear una imagen');expect(html).toContain('Ver detalle técnico');expect(html).toContain('ff_frame_thread_encoder_init');expect(html).toContain('Último fragmento intentado');expect(html).toContain('El lote está detenido');expect(html).not.toContain('Lote en proceso');expect(html).toContain('value="577"');
});
it('labels the later script phase separately after all movie fragments are saved',()=>{
 const s=state();s.studyProgress!.completed=605;s.studyProgress!.pending=0;delete s.studyProgress!.current;s.job.progress=60;const html=render(s);expect(html).toContain('100.0 %');expect(html).toContain('Avance general del proceso: 60 %');expect(html).toContain('value="60"');
});
it('distinguishes rejected attempts from new saved observations and shows individual frame recovery',()=>{
 const s=state();s.studyProgress!.activity={attempted:10,saved:0,rejected:9,lastIssue:{start:3508,end:3516,reason:'La respuesta visual quedó incompleta.'}};s.studyProgress!.current!.frame={number:2,total:3};const html=render(s);
 expect(html).toContain('0 observaciones nuevas guardadas');expect(html).toContain('9 lecturas rechazadas');expect(html).toContain('fotograma 2 de 3');expect(html).toContain('La respuesta visual quedó incompleta.');expect(html).toContain('95.4 %');expect(html).toContain('value="577"');
});
it('shows progress within a phrase and a visible terminal failure even when the overall phase stays60percent',()=>{
 const s=state();s.studyProgress!.completed=605;s.studyProgress!.pending=0;s.job.progress=60;s.searchProgress={voiceRunId:'voice',analysisHash:'a',sourceHash:'s',phrase:1,phrases:312,query:'Un hombre entra.',checked:8,total:592,uncertain:1,stage:'verification',startedAt:new Date().toISOString(),candidate:{start:8,end:12}};let html=render(s);expect(html).toContain('frase 1 de 312');expect(html).toContain('value="8"');expect(html).toContain('max="592"');expect(html).toContain('Un hombre entra.');s.searchProgress.checked=9;expect(render(s)).toContain('value="9"');s.job.status='failed';s.job.message='';html=render(s);expect(html).toContain('La sincronización se detuvo');expect(html).toContain('El motor no dejó un mensaje');expect(html).toContain('Al retomar se reutilizan');
});
