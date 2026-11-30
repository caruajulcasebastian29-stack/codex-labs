/** Technical citation check with real local inference and synthetic dialogue.
 * This is deliberately not a movie-comprehension or narrative-quality test.
 */
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {Continuity, emptyContinuityMemory} from '../server/src/continuity';
import {OllamaStoryModel, fingerprint, type StoryBlock} from '../server/src/story';
import type {AnalysisResult, TranscriptSegment} from '../shared/src/types';

const reportPath = path.resolve(process.argv[2] || 'validation/story-citations-real.json');
const catalog = JSON.parse(await readFile(new URL('../desktop/runtime-catalog.json', import.meta.url), 'utf8'));
const modelName: string = process.argv[3] || catalog.models.story;
const startedAt = new Date().toISOString(), started = performance.now();
const report: Record<string, unknown> = {
  schemaVersion: 1,
  kind: 'real-local-story-citation-technical-check',
  startedAt,
  success: false,
  model: modelName,
  realDialogueCitationsVerified: false,
  globalReferenceCheckVerified: false,
  syntheticInput: true,
  narrativeQualityVerified: false,
  scope: 'Real Ollama inference through production Continuity using synthetic Spanish dialogue. Checks allowed evidence IDs and original timestamps across narrative windows and processing blocks, then global audit/integration references and revelation order. Does not evaluate ASR, a movie, semantic faithfulness or narrative quality.'
};
const line = (id: string, start: number, text: string): TranscriptSegment => ({id, start, end: start + 3, text, words: [], language: 'es'});
const source = (start: number, transcript: TranscriptSegment[]): AnalysisResult => ({
  schemaVersion: 1, projectId: 'technical-real-citations', createdAt: startedAt,
  options: {dialogue: true, audioIndex: 0, language: 'es', threshold: .3},
  shots: [{id: `technical-shot-${start}`, start, end: start + 600}], transcript, dialogueStatus: 'done'
});
const inputs = [
  source(0, [
    line('work-1-line-101', 5, 'Ana dice: el puente está cerrado y necesitamos otra ruta.'),
    line('work-1-line-102', 12, 'Luis responde: revisemos el mapa antes de salir.'),
    line('work-1-line-201', 95, 'Ana dice: encontré un camino junto al río.'),
    line('work-1-line-202', 102, 'Luis responde: llevaremos una linterna para cruzarlo.')
  ]),
  source(600, [
    line('work-2-line-301', 605, 'Luis dice: la linterna se quedó sin batería.'),
    line('work-2-line-302', 612, 'Ana responde: esperaremos aquí hasta que amanezca.')
  ])
];

function verify(blocks: StoryBlock[], input: AnalysisResult, start: number) {
  const analyzed = blocks.filter(block => block.status === 'analyzed');
  for (const block of analyzed) {
    // These fixture windows do not subdivide: each has two short utterances.
    const allowed = input.transcript.filter(l => (l.start + l.end) / 2 >= block.start && (l.start + l.end) / 2 < block.end);
    const lookup = new Map(allowed.map(l => [l.id, l]));
    if (!lookup.size || !block.events.length) throw Error('The real model did not extract an event from a nonempty technical dialogue window.');
    for (const event of block.events) {
      if (!event.evidence.length || event.evidence.some(id => !lookup.has(id))) throw Error('The real model cited dialogue outside its current narrative window.');
      const refs = event.evidence.map(id => lookup.get(id)!);
      if (event.start !== Math.min(...refs.map(l => l.start)) || event.end !== Math.max(...refs.map(l => l.end))) throw Error('The real model result lost the absolute original dialogue timestamps.');
    }
  }
  return {processingStart: start, analyzedWindows: analyzed.length, events: analyzed.flatMap(block => block.events.map(event => ({description: event.description, evidence: event.evidence, start: event.start, end: event.end})))};
}

try {
  const model = new OllamaStoryModel(), continuity = new Continuity(model);
  const digest = await model.identity(modelName);
  if (!digest) throw Error('The real local model has no available identity.');
  report.modelDigest = digest;
  const signal = AbortSignal.timeout(480000);
  let memory = emptyContinuityMemory();
  const results = [];
  const blocks: StoryBlock[] = [];
  for (let index = 0; index < inputs.length; index++) {
    const start = index * 600;
    const result = await continuity.analyze(modelName, inputs[index], 1200, memory, signal, {start, end: start + 600});
    results.push(verify(result.blocks, inputs[index], start));
    blocks.push(...result.blocks);
    memory = result.memory;
    if (index === 0 && !memory.events.some(event => event.evidence.includes('work-1-line-101') || event.evidence.includes('work-1-line-102'))) throw Error('No previous-block event was available to exercise continuity.');
  }
  if (results[0].analyzedWindows < 2 || results[1].analyzedWindows < 1) throw Error('The real citation check did not exercise all required narrative windows and processing blocks.');
  const combined: AnalysisResult = {...inputs[0], shots: inputs.flatMap(input => input.shots), transcript: inputs.flatMap(input => input.transcript)};
  const story = await continuity.integrate(modelName, combined, blocks, memory, signal);
  const global = story.globalMap;
  const known = new Map<string, StoryBlock['events'][number]>(blocks.flatMap(block => block.events.map((event, i) => [`${block.id}:event-${i + 1}`, event] as const)));
  const knownLines = new Set(combined.transcript.map(line => line.id));
  if (story.sourceHash !== fingerprint(combined) || !global) throw Error('Global integration lost the original combined evidence identity.');
  const validIds = (ids: string[]) => ids.every(id => known.has(id));
  if (global.orderedEventIds.length !== known.size || new Set(global.orderedEventIds).size !== known.size || !validIds(global.orderedEventIds) || !validIds(global.selectedEventIds) || new Set(global.selectedEventIds).size !== global.selectedEventIds.length || global.assessments.some(item => !known.has(item.eventId)) || global.connections.some(item => !validIds([item.from, item.to])) || global.conflicts.some(item => !validIds(item.eventIds)) || global.duplicates.some(item => !validIds([item.eventId, item.duplicateOf])) || global.omissions.some(item => item.evidence.some(id => !knownLines.has(id)))) throw Error('Global integration contains references outside the original events or dialogue.');
  for (const ids of [global.orderedEventIds, global.selectedEventIds]) {
    if (ids.some((id, i) => i > 0 && known.get(id)!.end < known.get(ids[i - 1])!.end)) throw Error('Global integration brought a later revelation ahead of an earlier one.');
  }
  report.globalReferenceCheck = {sourceHash: story.sourceHash, eventCount: known.size, selectedEventIds: global.selectedEventIds, assessmentCount: global.assessments.length, omissionsCount: global.omissions.length, uncertainEventCount: [...known.values()].filter(event => event.uncertain).length};
  report.globalReferenceCheckVerified = true;
  if (await model.identity(modelName) !== digest) throw Error('The real model changed during the citation check.');
  report.results = results;
  report.realDialogueCitationsVerified = true;
  report.success = true;
} catch (error) {
  report.error = (error instanceof Error ? error.message : String(error)).replace(/https?:\/\/\S+/g, '[remote URL]').slice(0, 1500);
  process.exitCode = 1;
} finally {
  report.finishedAt = new Date().toISOString();
  report.elapsedMs = Math.round(performance.now() - started);
  await mkdir(path.dirname(reportPath), {recursive: true});
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
