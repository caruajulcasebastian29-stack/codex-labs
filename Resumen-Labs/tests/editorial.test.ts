import {it,expect} from 'vitest';
import {paragraphBudgets,editorialReview,narrationIssues,narrationPolicy} from '../server/src/editorial';
import type {GlobalStoryMap} from '../server/src/continuity';
const events=[{id:'a',description:'Inicio',evidence:['l1'],start:0,end:5},{id:'b',description:'Giro',evidence:['l2'],start:100,end:110},{id:'c',description:'Final',evidence:['l3'],start:200,end:210}];
const global:GlobalStoryMap={version:1,orderedEventIds:['a','b','c'],selectedEventIds:['a','b','c'],assessments:[{eventId:'a',importance:1,role:'inicio'},{eventId:'b',importance:5,role:'giro'},{eventId:'c',importance:4,role:'desenlace'}],duplicates:[],connections:[],conflicts:[],omissions:[],notes:[]};
it('asigna más espacio a hechos importantes conservando presupuesto y mínimo',()=>{
  const budget=paragraphBudgets(events,160,global);
  expect(budget.reduce((sum,b)=>sum+b.targetWords,0)).toBe(160);
  expect(budget[1].targetWords).toBeGreaterThan(budget[0].targetWords);
  expect(budget[2].targetWords).toBeGreaterThan(budget[0].targetWords);
  expect(budget.every(b=>b.targetWords>=8)).toBe(true);
  expect(paragraphBudgets([],160,global)).toEqual([]);
});
it('las comprobaciones automáticas no certifican calidad narrativa ni revisión humana',()=>{
  const review=editorialReview(events,events.map(e=>({text:e.description,evidence:e.evidence})),paragraphBudgets(events,160,global),global);
  expect(review.status).toBe('requires_human_review');
  expect(review.globalPlanUsed).toBe(true);
  expect(review.checks.find(c=>c.id==='source_ids')?.status).toBe('structural_pass');
  expect(review.checks.find(c=>c.id==='fidelity')?.status).toBe('needs_review');
  expect(review.checks.find(c=>c.id==='images')?.status).toBe('needs_review');
});
it('señala textos repetidos y ausencia de integración global',()=>{
  const review=editorialReview(events,[{text:'Algo ocurre.',evidence:['l1']},{text:'Algo ocurre.',evidence:['l2']}],paragraphBudgets(events,160));
  expect(review.globalPlanUsed).toBe(false);
  expect(review.checks.find(c=>c.id==='duplicates')?.status).toBe('needs_review');
  expect(review.warnings).toHaveLength(2);
});
it('detecta lenguaje de informe dentro del párrafo sin confundir atribuciones de personajes',()=>{
 expect(narrationIssues([{text:'Marta llega tarde y se menciona que perdió el autobús.'},{text:'Alguien asegura que el acceso está cerrado.'}])).toEqual([expect.objectContaining({paragraph:1,code:'report_voice'})]);
 expect(narrationPolicy.join(' ')).toContain('No contradigas a un personaje si solo tienes su afirmación');
});
it('avisa sobre secuencias mecánicas y suspenso genérico sin aprobar la calidad',()=>{
 const texts=['Luego llega.','Después llama.','Entonces espera: todo cambiaría.'].map(text=>({text,evidence:['l1']}));
 const review=editorialReview(events,texts,paragraphBudgets(events,160));
 expect(review.deliveryReview?.issues.filter(issue=>issue.code==='mechanical_sequence')).toHaveLength(3);
 expect(review.deliveryReview?.issues).toContainEqual(expect.objectContaining({paragraph:3,code:'stock_teaser'}));
 expect(review.status).toBe('requires_human_review');expect(review.checks.find(check=>check.id==='rhythm')?.status).toBe('needs_review');
});
