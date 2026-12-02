import type {AnalysisResult} from '../../shared/src/types';
import type {Interval} from '../../shared/src/editing-signals';
import {intervalCoverage} from './editing-signals';

/** Limit trimming to sustained blank edges. Darkness inside the movie, or a
 * silent credit sequence that returns to a scene, cannot define its ending. */
export function automaticStoryRange(analysis: AnalysisResult, duration: number) {
 const full = {start: 0, end: duration};
 if (!analysis.editingSignals || !Number.isFinite(duration) || duration <= 0) return full;
 const signals = analysis.editingSignals;

 function blank(interval: Interval) {
  if (interval.start < 0 || interval.end > duration || interval.end - interval.start < 1) return false;
  if (analysis.transcript.some(line => line.start < interval.end && line.end > interval.start)) return false;
  return !signals.audioAvailable || intervalCoverage(signals.silence, interval.start, interval.end) >= interval.end - interval.start - 0.05;
 }

 const opening = signals.black.find(interval => interval.start <= 0.05 && blank(interval));
 const closing = signals.black.find(interval => interval.end >= duration - 0.05 && blank(interval));
 // Leave a small margin on either side of the visible picture.
 const start = opening ? Math.max(0, opening.end - 0.25) : 0;
 const end = closing ? Math.min(duration, closing.start + 0.25) : duration;
 return end - start >= Math.min(duration, 2) ? {start, end} : full;
}
