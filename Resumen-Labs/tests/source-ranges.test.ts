import {it,expect} from 'vitest';
import {mergeRanges} from '../server/src/source-ranges';
it('une solapamientos y contactos, conserva huecos y no modifica la entrada',()=>{const r=[{start:10,end:12},{start:1,end:3},{start:2,end:5},{start:5,end:6}];const copy=structuredClone(r);expect(mergeRanges(r)).toEqual([{start:1,end:6},{start:10,end:12}]);expect(r).toEqual(copy);});
it('rechaza referencias sin tiempos válidos',()=>{for(const ranges of [[],[{start:NaN,end:4}],[{start:2,end:1}],[{start:-1,end:3}]])expect(()=>mergeRanges(ranges)).toThrow();});
