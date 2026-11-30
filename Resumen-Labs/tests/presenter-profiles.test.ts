import {expect,it} from 'vitest';
import {NarratorIntentSchema,spokenTurnText} from '../shared/src/duo';
import {PRESENTER_PROFILE_VERSION,presenterDelivery} from '../shared/src/presenter-profiles';
import {duoWritingContext,HumorBeatSchema,sceneHumorPlan} from '../server/src/duo';

it('keeps Rex intelligible at the chosen pace for every supported emotion',()=>{
 for(const intent of NarratorIntentSchema.options)for(const speed of [.75,.85,1,1.15,1.3]){
  const rex=presenterDelivery('burro',intent,speed,'comedy',true);
  const max=presenterDelivery('gato',intent,speed,'comedy',true);
  expect(rex.speed).toBeLessThanOrEqual(speed);
  expect(rex.speed).toBeGreaterThanOrEqual(.75);
  expect(max.speed).toBeLessThanOrEqual(rex.speed);
  expect(max.speed).toBeGreaterThanOrEqual(.75);
  expect(max.speed).toBeLessThanOrEqual(1.3);
 }
 expect(presenterDelivery('burro','excited',1,'comedy',true)).toEqual({speed:1,delivery:'comedy'});
 expect(presenterDelivery('gato','sarcastic',1,'comedy',true).speed).toBeLessThan(1);
});

it('preserves manual delivery and keeps vulnerable moments calm',()=>{
 for(const speaker of ['gato','burro'] as const){
  expect(presenterDelivery(speaker,'excited',1.15,'action',false)).toEqual({speed:1.15,delivery:'action'});
  for(const intent of ['sad','tender','worried'] as const){
   const delivery=presenterDelivery(speaker,intent,1,'comedy',true);
   expect(delivery.speed).toBeLessThan(1);expect(delivery.delivery).toBe('drama');
  }
 }
 expect(presenterDelivery(undefined,'excited',1,'comedy',true)).toEqual({speed:1,delivery:'comedy'});
});

it('offers scene-grounded humor without removing compatibility with saved mechanisms',()=>{
 const event={id:'scene',description:'Raúl dice que es puntual, admite que su reloj no funciona y pide la hora.'};
 for(let i=0;i<50;i++){
  const plan=sceneHumorPlan({...event,id:'scene-'+i},'bold',[],'seed');
  expect(plan.allowHumor).toBe(true);expect(plan.sceneAnchor).toBe(event.description);
  expect(plan.mechanismChoices).toHaveLength(3);
  expect(plan.mechanismChoices).not.toContain('unexpected_comparison');
  expect(plan.mechanismChoices).not.toContain('confident_misreading');
 }
 expect(HumorBeatSchema.parse({mechanism:'unexpected_comparison',premise:'Premisa guardada.',punchline:'Texto guardado.'}).mechanism).toBe('unexpected_comparison');
 const serious=sceneHumorPlan({id:'loss',description:'La familia llora la muerte de su madre.'},'bold',[],'seed');
 expect(serious.allowHumor).toBe(false);expect(serious.mechanismChoices).toEqual([]);
});

it('keeps the acting examples fictional and Rex in charge of the plot',()=>{
 const context=duoWritingContext('duo','bold',[]);
 expect(context.profileVersion).toBe(PRESENTER_PROFILE_VERSION);expect(context.profileVersion).toBe('max-rex-2');
 for(const example of context.examplesNotEvidence){
  expect(example.spokenTurns[0]).toMatchObject({speaker:'burro',kind:'story'});
  expect(example.spokenTurns.length).toBeLessThanOrEqual(6);
  expect(example.lesson).toContain('no pertenecen a la película actual');
  for(const turn of example.spokenTurns){
   if('stageDirection' in turn&&turn.stageDirection)expect(spokenTurnText([turn])).not.toContain(turn.stageDirection);
  }
 }
 const relationshipExample=context.examplesNotEvidence.find(example=>example.inventedFacts.some(fact=>fact.includes('cumpleaños')))!;
 expect(relationshipExample).toBeDefined();
 expect(relationshipExample.spokenTurns.map(turn=>turn.speaker)).toEqual(['burro','burro','gato','burro','gato']);
 expect(spokenTurnText(relationshipExample.spokenTurns)).not.toMatch(/menos reflejos que un espejo|desayunó cemento/iu);
});
