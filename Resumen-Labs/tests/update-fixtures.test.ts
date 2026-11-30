import {afterEach,expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {compareVersions,verifyAndExtractUpdate,verifyEnvelope} from '../server/src/update-package';

const repository=fileURLToPath(new URL('../../',import.meta.url));
const fixtures=path.join(repository,'.github/update-fixtures');
const temporary:string[]=[];
afterEach(async()=>{await Promise.all(temporary.splice(0).map(directory=>rm(directory,{recursive:true,force:true})));});

it('authenticates the actual historical Windows fixtures without changing the production trust key',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'resumen-signed-baseline-'));temporary.push(directory);
 const catalog=JSON.parse(await readFile(path.join(repository,'Resumen-Labs/desktop/runtime-catalog.json'),'utf8'));
 const versions=['0.8.0','0.8.1','0.8.2'];
 for(const [index,name] of ['baseline-0.8.0','candidate-0.8.1','broken-0.8.2'].entries()){
  const packagePath=index===0?path.join(repository,'site/published/updates/app-0.8.0.zip'):path.join(fixtures,name+'.rlpkg');
  const destination=path.join(directory,name);
  const verified=await verifyAndExtractUpdate(packagePath,path.join(fixtures,name+'.json'),destination);
  expect(verified.manifest.version).toBe(versions[index]);
  const pkg=JSON.parse(await readFile(path.join(destination,'package.json'),'utf8'));
  expect(pkg.version).toBe(versions[index]);
  const baselineCatalog=JSON.parse(await readFile(path.join(destination,'desktop/runtime-catalog.json'),'utf8'));
  for(const component of ['node','ffmpeg'])expect(baselineCatalog.components[component].version).toBe(catalog.components[component].version);
  const entry=await readFile(path.join(destination,'server/src/main.mjs'),'utf8');
  if(index===2)expect(entry).toContain('Intentional signed failed-start fixture');
 }
 expect(compareVersions(versions[1],versions[0])).toBe(1);
 expect(compareVersions(versions[2],versions[1])).toBe(1);
});

it('keeps the historical candidate older than the current app and rejects a forged future version',async()=>{
 const pkg=JSON.parse(await readFile(path.join(repository,'Resumen-Labs/package.json'),'utf8'));
 const envelope=JSON.parse(await readFile(path.join(fixtures,'candidate-0.8.1.json'),'utf8'));
 const candidate=verifyEnvelope(envelope);
 expect(compareVersions(candidate.version,pkg.version)).toBe(-1);
 const altered={...envelope,manifest:Buffer.from(JSON.stringify({...candidate,version:'99.0.0'})).toString('base64')};
 expect(()=>verifyEnvelope(altered)).toThrow();
});

it.skipIf(process.platform!=='win32')('parses both Windows update checks before preparing any models',()=>{
 for(const name of ['test-updates-windows.ps1','test-windows.ps1']){
  const script=path.join(repository,'Resumen-Labs/desktop',name).replace(/'/g,"''");
  const command=`$tokens=$null;$errors=$null;$null=[System.Management.Automation.Language.Parser]::ParseFile('${script}',[ref]$tokens,[ref]$errors);if($errors.Count){$errors|ForEach-Object{$_.ToString()};exit 1}`;
  expect(execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',command],{encoding:'utf8',timeout:15000,windowsHide:true})).toBe('');
 }
});
