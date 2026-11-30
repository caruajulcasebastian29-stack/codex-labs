import {it,expect} from 'vitest';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Components} from '../server/src/components';
import {Engine} from '../server/src/engine';

it('the native installer checks exactly the components returned by a fresh Windows API',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'native-component-contract-'));
 try{
  const components=new Components(new Engine(dir),{platform:'win32',request:async()=>new Response('{}',{status:503})});
  const actual=await components.state();
  const native=await readFile(new URL('../desktop/test-windows.ps1',import.meta.url),'utf8');
  const declaration=native.match(/\$expected = @\(([^\n]+)\)/);
  expect(declaration,'Native preparation contract is required').not.toBeNull();
  const expected=[...declaration![1].matchAll(/'([^']+)'/g)].map(match=>match[1]);
  expect(actual.supported).toBe(true);
  expect(actual.job.status).toBe('idle');
  expect(actual.items.map(item=>item.id).sort()).toEqual([...expected].sort());
  expect(new Set(actual.items.map(item=>item.id)).size).toBe(expected.length);
  expect(actual.items.every(item=>typeof item.ready==='boolean')).toBe(true);
 }finally{await rm(dir,{recursive:true,force:true});}
});
