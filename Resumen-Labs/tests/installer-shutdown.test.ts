import {it,expect,afterEach} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

const native=it.skipIf(process.platform!=='win32');
const quote=(value:string)=>"'"+value.replaceAll("'","''")+"'";
const temporary:string[]=[];
afterEach(()=>{temporary.splice(0).forEach(folder=>rmSync(folder,{recursive:true,force:true}));});
function powershell(body:string,cwd?:string){
 const source=path.resolve('desktop/bootstrap.ps1');
 const setup=[
  "$ErrorActionPreference='Stop'",
  'Set-StrictMode -Version 2',
  'foreach($name in @("Microsoft.PowerShell.Utility","Microsoft.PowerShell.Management")){Import-Module -Name "$PSHOME\\Modules\\$name\\$name.psd1" -Force -ErrorAction Stop}',
  '$tokens=$null;$errors=$null',
  '$ast=[System.Management.Automation.Language.Parser]::ParseFile('+quote(source)+',[ref]$tokens,[ref]$errors)',
  'if($errors.Count){throw ($errors|Out-String)}',
  '$ast.FindAll({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst]},$false)|ForEach-Object{Invoke-Expression $_.Extent.Text}',
  "$installRoot=Join-Path ([IO.Path]::GetTempPath()) ('Resumen test '+[Guid]::NewGuid().ToString('N'))",
 ].join('\n');
 return execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(setup+'\n'+body,'utf16le').toString('base64')],{cwd,encoding:'utf8',timeout:15000,windowsHide:true});
}

native('compiles the command-line parser when the installer working directory contains a native System.dll',()=>{
 const folder=mkdtempSync(path.join(tmpdir(),'resumen-nsis-shadow-'));temporary.push(folder);
 writeFileSync(path.join(folder,'System.dll'),'NATIVE NSIS PLUGIN: NOT A DOTNET ASSEMBLY');
 expect(powershell(`
 $args1=@(Get-ResumenCommandArguments 'powershell.exe -NoLogo -File "C:\\Program Files\\Resumen Labs\\launch.ps1"')
 if($args1.Count -ne 4 -or $args1[3] -ne 'C:\\Program Files\\Resumen Labs\\launch.ps1'){throw 'The native parser did not compile independently of the NSIS System.dll.'}
 `,folder)).toBe('');
},20000);

native('parses the actual Windows argv and distinguishes an executed launcher from quoted mentions',()=>{
 expect(powershell(`
 $launcher=Join-Path $installRoot 'launch.ps1'
 $data=Join-Path ([IO.Path]::GetTempPath()) 'Custom data with spaces'
 $args1=@(Get-ResumenCommandArguments ('powershell.exe -NoLogo -File "'+$launcher+'" -NoBrowser -NoTray -DataDirectory "'+$data+'" -Port 4817'))
 $target=Get-ResumenLauncherTarget $args1 $installRoot
 if(-not $target -or $target.DataDirectory -ne $data -or $target.Port -ne 4817){throw 'The real launcher identity was not parsed.'}
 $args2=@(Get-ResumenCommandArguments ('powershell.exe -Command "Write-Output '' '+$launcher+' ''; Start-Sleep 60"'))
 if(Get-ResumenLauncherTarget $args2 $installRoot){throw 'A quoted mention was mistaken for a running application.'}
 foreach($mode in @('-Com','-Co','-Enc')){
  if(Get-ResumenLauncherTarget @('powershell.exe',$mode,'Write-Output','-File',$launcher) $installRoot){throw 'A command abbreviation was mistaken for a running application.'}
 }
 foreach($other in @(($launcher+'.bak'),(Join-Path $installRoot 'Other installation\\launch.ps1'))){
  if(Get-ResumenLauncherTarget @('powershell.exe','-File',$other) $installRoot){throw 'Another file was mistaken for this launcher.'}
 }
 if(Get-ResumenLauncherTarget @('powershell.exe','-File',$launcher,'-Port','invalid') $installRoot){throw 'Invalid port accepted.'}
 `)).toBe('');
},20000);

native('keeps command-line colon values and the default data/port consistent with the launcher stop protocol',()=>{
 expect(powershell(`
 $launcher=Join-Path $installRoot 'launch.ps1'
 $data=Join-Path ([IO.Path]::GetTempPath()) 'Explicit data'
 $target=Get-ResumenLauncherTarget @('powershell.exe','-File',$launcher,('-DataDirectory:'+$data),'-Port:4818') $installRoot
 if(-not $target -or $target.DataDirectory -ne $data -or $target.Port -ne 4818){throw 'Colon arguments were not preserved.'}
 $env:RESUMEN_DATA_DIR=$data
 $target=Get-ResumenLauncherTarget @('powershell.exe','-File',$launcher) $installRoot
 if(-not $target -or $target.DataDirectory -ne $data -or $target.Port -ne 3711){throw 'Default launcher parameters differ.'}
 `)).toBe('');
},20000);

native('requests the real native stop event for the selected installation and preserves other installation events',()=>{
 expect(powershell(`
 $target=[pscustomobject]@{DataDirectory=(Join-Path $installRoot 'Data');Port=4819}
 function EventName([string]$root){
  $digest=[Security.Cryptography.SHA256]::Create()
  try{$identity=[Text.Encoding]::UTF8.GetBytes(($root.ToLowerInvariant()+'|'+$target.DataDirectory.ToLowerInvariant()+'|'+$target.Port));$key=([BitConverter]::ToString($digest.ComputeHash($identity))).Replace('-','').Substring(0,24)}finally{$digest.Dispose()}
  return 'Local\\ResumenLabs-Stop-'+$key
 }
 $own=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,(EventName $installRoot))
 $other=[Threading.EventWaitHandle]::new($false,[Threading.EventResetMode]::ManualReset,(EventName ($installRoot+'-other')))
 try{
  function Assert-NotCancelled {}
  function Write-State {}
  $script:reads=0
  function Get-ResumenInstallationProcesses {
   $script:reads++
   if($script:reads -eq 1){return [pscustomobject]@{Launchers=@($target);Engines=@([pscustomobject]@{ProcessId=123})}}
   return [pscustomobject]@{Launchers=@();Engines=@()}
  }
  Close-ResumenForInstallation 0
  if(-not $own.WaitOne(0)){throw 'The owned application was not asked to stop.'}
  if($other.WaitOne(0)){throw 'An unrelated installation was asked to stop.'}
 }finally{$own.Dispose();$other.Dispose()}
 `)).toBe('');
},20000);
