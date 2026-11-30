export type SourceRange={start:number;end:number};
/** Merge overlap only: never fill gaps between cited moments. */
export function mergeRanges(ranges:SourceRange[]):SourceRange[]{
 if(!ranges.length||ranges.some(r=>!Number.isFinite(r.start)||!Number.isFinite(r.end)||r.start<0||r.end<=r.start))throw Error('Hay referencias sin tiempos válidos. Vuelve a analizar la historia.');
 const sorted=ranges.map(r=>({...r})).sort((a,b)=>a.start-b.start||a.end-b.end),out:SourceRange[]=[];
 for(const range of sorted){const last=out.at(-1);if(last&&range.start<=last.end)last.end=Math.max(last.end,range.end);else out.push(range);}
 return out;
}
