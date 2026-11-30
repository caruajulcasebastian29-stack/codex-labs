[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BaseInstaller,
    [Parameter(Mandatory=$true)][string]$RepairInstaller,
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$ReportPath,
    [string]$PatchInstaller='',
    [int]$Port=3732,
    [switch]$KeepTestDirectory
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$started=[DateTime]::UtcNow
$report=[ordered]@{schemaVersion=1;kind='windows-transcription-application-patch';success=$false;windowsExecutionVerified=$false;privateImportApplyVerified=$false;dataPreserved=$false;transcriberUnchanged=$false;obsoleteProbeErrorRemoved=$false;modelDownloadsPerformed=$false;aiInferencePerformed=$false;realFilmResumeVerified=$false;narrativeQualityVerified=$false;validationScope='Actual installed Windows 0.8.1 to signed private 0.8.2 update through the existing import/apply API. Four synthetic checkpoint files, interrupted job metadata, manual edits, a synthetic model sentinel, installed runtimes and Python transcriber bytes are preserved. This is not a full-film resume or Whisper inference test.';startedAt=$started.ToString('o');checks=@()}
$testRoot=$null
$launcher=$null
$dataDirectory=$null
$currentStep='prerequisites'
$base='http://127.0.0.1:'+$Port
$preserved=@{}
$report.deliveryMode=$(if($PatchInstaller){'signed-application-bridge'}else{'private-api'})
$report.nativeBridgeApplyVerified=$false
if($PatchInstaller) { $report.validationScope='Actual installed Windows 0.8.1 to signed private 0.8.2 update: the production API verifies/imports the file, then an explicitly selected application-only bridge applies it. API apply is not claimed. Four synthetic checkpoints, interrupted job metadata, manual edits, a model sentinel, installed runtimes and Python transcriber bytes are preserved. No model inference or full-film resume is evaluated.' }

function Check([string]$Name,[scriptblock]$Action) {
    $script:currentStep=$Name;$begin=[DateTime]::UtcNow
    try { & $Action;$script:report.checks+=@{name=$Name;status='passed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds} }
    catch { $script:report.checks+=@{name=$Name;status='failed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds};throw }
}
function Wait-For([scriptblock]$Condition,[int]$Seconds,[string]$Message) {
    $until=[DateTime]::UtcNow.AddSeconds($Seconds)
    do { if(& $Condition) { return };Start-Sleep -Milliseconds 300 } while([DateTime]::UtcNow -lt $until)
    throw $Message
}
function Health { return Invoke-RestMethod -Uri ($script:base+'/api/health') -TimeoutSec 3 }
function Run-Exe([string]$Path,[string]$Arguments,[int]$TimeoutMs) {
    $process=Start-Process -FilePath $Path -ArgumentList $Arguments -PassThru;$null=$process.Handle
    if(-not $process.WaitForExit($TimeoutMs)) { & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null;throw 'The owned preparation installer exceeded its deadline.' }
    $process.WaitForExit()
    if($null -eq $process.ExitCode -or $process.ExitCode -ne 0) { throw ('The pinned preparation installer failed with exit code '+$process.ExitCode+'.') }
}
function Save-Preserved([string]$Path,[string]$Content) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))|Out-Null
    [IO.File]::WriteAllText($Path,$Content,(New-Object Text.UTF8Encoding($false)))
    $script:preserved[$Path]=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Record-PowerShellSpawnMatrix {
    $directory=Join-Path $script:testRoot 'PowerShell startup matrix with spaces'
    [IO.Directory]::CreateDirectory($directory)|Out-Null
    $tiny=Join-Path $directory 'Marker script with spaces.ps1'
    $content=@'
param([Parameter(Mandatory=$true)][string]$OutputMarker)
[IO.File]::WriteAllText($OutputMarker,'ran')
Write-Output 'done'
[Console]::WriteLine('Actual command line: '+[Environment]::CommandLine)
'@
    [IO.File]::WriteAllText($tiny,$content,(New-Object Text.UTF8Encoding($true)))
    $reportFile=[IO.Path]::GetFullPath($script:ReportPath)
    $prefix=Join-Path ([IO.Path]::GetDirectoryName($reportFile)) ([IO.Path]::GetFileNameWithoutExtension($reportFile))
    $executable=Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $configuration=@{executable=$executable;script=$tiny;directory=$directory;cwd=(Join-Path $script:installDirectory 'app');result=($prefix+'.spawn-matrix.json')}
    $config=Join-Path $directory 'matrix.json';$program=Join-Path $directory 'matrix.mjs'
    [IO.File]::WriteAllText($config,($configuration|ConvertTo-Json),(New-Object Text.UTF8Encoding($false)))
    $javascript=@'
import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import path from 'node:path';
const c=JSON.parse(readFileSync(process.argv[2],'utf8'));
const matrix={kind:'tiny-powershell-startup-diagnostic-not-patch-success',node:process.version,nodeArchitecture:process.arch,nodeExecutable:process.execPath,executable:c.executable,cwd:c.cwd,cases:[]};
const modes=[{detached:true,windowsHide:true},{detached:true,windowsHide:false},{detached:false,windowsHide:true},{detached:false,windowsHide:false},{detached:false,windowsHide:false,inherit:true},{detached:true,windowsHide:true,stdinPipe:true}];
for(let i=0;i<modes.length;i++){
 const mode=modes[i],marker=path.join(c.directory,`marker-${i}.txt`);
 const args=['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-WindowStyle','Hidden','-File',c.script,'-OutputMarker',marker];
 const result={...mode,stdio:mode.inherit?'inherit':mode.stdinPipe?'pipe,pipe,pipe':'ignore,pipe,pipe',arguments:args,marker,startedAt:new Date().toISOString(),stdout:'',stderr:''};
 const begin=Date.now();
 await new Promise(resolve=>{
  const child=spawn(c.executable,args,{cwd:c.cwd,detached:mode.detached,windowsHide:mode.windowsHide,stdio:mode.inherit?'inherit':[mode.stdinPipe?'pipe':'ignore','pipe','pipe']});
  child.stdin?.end();
  result.spawnargs=child.spawnargs;
  child.stdout?.on('data',b=>{result.stdout=(result.stdout+b.toString()).slice(-4000);});
  child.stderr?.on('data',b=>{result.stderr=(result.stderr+b.toString()).slice(-4000);});
  let finished=false;
  const finish=()=>{if(finished)return;finished=true;clearTimeout(timer);result.elapsedMs=Date.now()-begin;result.markerWritten=existsSync(marker)&&readFileSync(marker,'utf8')==='ran';matrix.cases.push(result);writeFileSync(c.result,JSON.stringify(matrix,null,2));resolve();};
  const timer=setTimeout(()=>{result.timedOut=true;child.kill();finish();},1500);
  child.once('error',e=>{result.spawnError=e.message;finish();});
  child.once('close',(code,signal)=>{result.exitCode=code;result.signal=signal;finish();});
 });
}
'@
    [IO.File]::WriteAllText($program,$javascript,(New-Object Text.UTF8Encoding($false)))
    $node=Join-Path $script:installDirectory 'runtimes\node\node.exe'
    $parent=Start-Process -FilePath $node -ArgumentList ('"'+$program+'" "'+$config+'"') -WorkingDirectory $directory -WindowStyle Hidden -RedirectStandardOutput ($prefix+'.matrix-host-stdout.log') -RedirectStandardError ($prefix+'.matrix-host-stderr.log') -PassThru
    $null=$parent.Handle
    if(-not $parent.WaitForExit(15000)) { & taskkill.exe /PID $parent.Id /T /F 2>$null|Out-Null;throw 'The bounded tiny-script spawn matrix did not finish.' }
    if(-not (Test-Path -LiteralPath $configuration.result)) { throw 'The PowerShell startup matrix produced no diagnostic result.' }
    $script:report.powerShellSpawnMatrix=Get-Content -LiteralPath $configuration.result -Raw -Encoding UTF8|ConvertFrom-Json
    $nativeMarker=Join-Path $directory 'native-marker.txt'
    $nativeArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$tiny+'" -OutputMarker "'+$nativeMarker+'"'
    $native=Start-Process -FilePath $executable -ArgumentList $nativeArguments -WorkingDirectory $configuration.cwd -WindowStyle Hidden -RedirectStandardOutput ($prefix+'.native-control-stdout.log') -RedirectStandardError ($prefix+'.native-control-stderr.log') -PassThru
    $null=$native.Handle
    $completed=$native.WaitForExit(3000)
    if(-not $completed) { & taskkill.exe /PID $native.Id /T /F 2>$null|Out-Null }
    $script:report.powerShellNativeControl=@{arguments=$nativeArguments;executable=$executable;completed=$completed;exitCode=$(if($completed){$native.ExitCode}else{$null});markerWritten=((Test-Path -LiteralPath $nativeMarker) -and [IO.File]::ReadAllText($nativeMarker) -eq 'ran')}
    foreach($stream in @('stdout','stderr')) {
        $hostPath=$prefix+'.matrix-host-'+$stream+'.log';$nativePath=$prefix+'.native-control-'+$stream+'.log'
        if(Test-Path -LiteralPath $hostPath) { $text=[IO.File]::ReadAllText($hostPath);$script:report.powerShellSpawnMatrix|Add-Member -NotePropertyName ('host'+$stream) -NotePropertyValue ($text.Substring([Math]::Max(0,$text.Length-4000))) }
        if(Test-Path -LiteralPath $nativePath) { $text=[IO.File]::ReadAllText($nativePath);$script:report.powerShellNativeControl[$stream]=$text.Substring([Math]::Max(0,$text.Length-4000)) }
    }
    $script:report.powerShellExecutableSha256=(Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant()
}
function Collect-ApplyFailureDiagnostics {
    $details=[ordered]@{capturedAt=[DateTime]::UtcNow.ToString('o')}
    $handoff=$null
    foreach($name in @('handoff.json','status.json')) {
        $path=Join-Path $script:dataDirectory ('updates\'+$name)
        if(Test-Path -LiteralPath $path) {
            try {
                $value=Get-Content -LiteralPath $path -Raw -Encoding UTF8|ConvertFrom-Json
                $details[$name]=$value
                if($name -eq 'handoff.json') { $handoff=$value }
            } catch { $details[$name+'Unreadable']=$true }
        }
    }
    $worker=Join-Path $script:installDirectory 'apply-update.ps1'
    if(Test-Path -LiteralPath $worker) {
        $details.workerSha256=(Get-FileHash -LiteralPath $worker -Algorithm SHA256).Hash.ToLowerInvariant()
        $bytes=[IO.File]::ReadAllBytes($worker)
        $details.workerInitialBytes=[BitConverter]::ToString($bytes,0,[Math]::Min(8,$bytes.Length))
    }
    try { $health=Health;$details.activeEngine=@{app=$health.app;version=$health.version;ready=$health.ready;dataDirectory=$health.system.dataDirectory} } catch { $details.healthUnavailable=$true }
    if(Test-Path -LiteralPath $script:runtimePath) { try { $details.runtime=Get-Content -LiteralPath $script:runtimePath -Raw|ConvertFrom-Json } catch { } }
    $workerAlive=$false
    if($handoff -and $handoff.workerPid) {
        $process=Get-Process -Id $handoff.workerPid -ErrorAction SilentlyContinue
        $workerAlive=$null -ne $process
        $details.detachedWorkerAlive=$workerAlive
        if($workerAlive) {
            $identity=Get-CimInstance Win32_Process -Filter ('ProcessId = '+[int]$handoff.workerPid) -ErrorAction SilentlyContinue
            if($identity -and $identity.CommandLine -and $identity.CommandLine.IndexOf($worker,[StringComparison]::OrdinalIgnoreCase) -ge 0) { $details.ownedWorker=@{pid=$process.Id;executable=$identity.ExecutablePath;commandLine=$identity.CommandLine} }
        }
    }
    if(-not $workerAlive) {
        $owned=@(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue|Where-Object {$_.CommandLine -and $_.CommandLine.IndexOf($worker,[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine.IndexOf($script:dataDirectory,[StringComparison]::OrdinalIgnoreCase) -ge 0})
        if($owned.Count) { $workerAlive=$true;$details.ownedWorkersWithoutHandoff=@($owned|Select-Object ProcessId,ExecutablePath,CommandLine) }
    }
    $script:report.applyFailureDiagnostics=$details
    if($workerAlive) { $details.consoleProbeSkipped='The original applying worker is still alive; a second worker was not started.';return }
    $releasePath=Join-Path $script:dataDirectory 'updates\release.json'
    if(-not (Test-Path -LiteralPath $releasePath)) { $details.consoleProbeSkipped='No verified release was prepared.';return }
    $release=Get-Content -LiteralPath $releasePath -Raw -Encoding UTF8|ConvertFrom-Json
    $manifest=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$release.manifest))|ConvertFrom-Json
    $hash=[string]$manifest.package.sha256
    if($hash -notmatch '^[a-fA-F0-9]{64}$') { throw 'The diagnostic package path does not have a verified SHA256 identity.' }
    $packageDirectory=Join-Path $script:dataDirectory ('updates\packages\'+$hash)
    $arguments=@('-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-WindowStyle','Hidden','-File',$worker,'-InstallDir',$script:installDirectory,'-DataDirectory',$script:dataDirectory,'-Port',[string]$script:Port,'-PackagePath',(Join-Path $packageDirectory 'application.zip'),'-EnvelopePath',(Join-Path $packageDirectory 'release.json'),'-NoTray')
    $reportFile=[IO.Path]::GetFullPath($script:ReportPath)
    $prefix=Join-Path ([IO.Path]::GetDirectoryName($reportFile)) ([IO.Path]::GetFileNameWithoutExtension($reportFile))
    $configuration=@{executable=(Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe');arguments=$arguments;cwd=(Join-Path $script:installDirectory 'app');stdout=($prefix+'.worker-stdout.log');stderr=($prefix+'.worker-stderr.log');result=($prefix+'.worker-replay.json')}
    $details.consoleProbeExecutable=$configuration.executable
    $details.consoleProbeArguments=$arguments
    $details.consoleProbeWorkingDirectory=$configuration.cwd
    $details.consoleProbeParentWorkingDirectory=$script:testRoot
    $configPath=Join-Path $script:testRoot 'diagnostic-worker-config.json'
    $probePath=Join-Path $script:testRoot 'diagnostic-worker-spawn.mjs'
    [IO.File]::WriteAllText($configPath,($configuration|ConvertTo-Json -Depth 6),(New-Object Text.UTF8Encoding($false)))
    $probe=@'
import {spawn} from 'node:child_process';
import {readFileSync,writeFileSync,createWriteStream} from 'node:fs';
const c=JSON.parse(readFileSync(process.argv[2],'utf8'));
const result={mode:'diagnostic-replay-only-not-production-api-success',sameExecutableAndArguments:true,executable:c.executable,arguments:c.arguments,cwd:c.cwd,detached:false,stdio:'ignore,pipe,pipe instead of production ignore,ignore,ignore',mayApplySignedFixturePatch:true,startedAt:new Date().toISOString()};
const out=createWriteStream(c.stdout),err=createWriteStream(c.stderr);
const child=spawn(c.executable,c.arguments,{cwd:c.cwd,windowsHide:true,detached:false,stdio:['ignore','pipe','pipe']});
result.spawnargs=child.spawnargs;
child.stdout.pipe(out);child.stderr.pipe(err);
let finished=false;
const finish=()=>{if(finished)return;finished=true;clearTimeout(timer);result.finishedAt=new Date().toISOString();writeFileSync(c.result,JSON.stringify(result,null,2));};
const timer=setTimeout(()=>{result.timedOut=true;finish();child.stdout.destroy();child.stderr.destroy();child.unref();},45000);
child.once('spawn',()=>{result.workerPid=child.pid;});
child.once('error',e=>{result.spawnError=e.message;finish();out.end();err.end();});
child.once('close',(code,signal)=>{result.exitCode=code;result.signal=signal;finish();});
'@
    [IO.File]::WriteAllText($probePath,$probe,(New-Object Text.UTF8Encoding($false)))
    $node=Join-Path $script:installDirectory 'runtimes\node\node.exe'
    $probeProcess=Start-Process -FilePath $node -ArgumentList ('"'+$probePath+'" "'+$configPath+'"') -WorkingDirectory $script:testRoot -WindowStyle Hidden -PassThru
    $null=$probeProcess.Handle
    if(-not $probeProcess.WaitForExit(55000)) { $details.consoleProbeTimedOut=$true;return }
    if(Test-Path -LiteralPath $configuration.result) { $details.consoleProbe=Get-Content -LiteralPath $configuration.result -Raw|ConvertFrom-Json }
    foreach($stream in @('stdout','stderr')) {
        $path=$configuration[$stream]
        if(Test-Path -LiteralPath $path) {
            $text=[IO.File]::ReadAllText($path) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
            $details['consoleProbe'+$stream]=$text.Substring([Math]::Max(0,$text.Length-6000))
        }
    }
    try { $health=Health;$details.engineAfterDiagnostic=@{version=$health.version;ready=$health.ready} } catch { }
}

try {
    Check 'Real Windows and exact previously verified preparation artifacts' {
        if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'This patch validation requires a real Windows x64 worker.' }
        $script:BaseInstaller=(Resolve-Path -LiteralPath $BaseInstaller).Path
        $script:RepairInstaller=(Resolve-Path -LiteralPath $RepairInstaller).Path
        $script:Bundle=(Resolve-Path -LiteralPath $Bundle).Path
        if($PatchInstaller) {
            $script:PatchInstaller=(Resolve-Path -LiteralPath $PatchInstaller).Path
            $report.patchInstallerSha256=(Get-FileHash -LiteralPath $PatchInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
            $report.patchInstallerBytes=(Get-Item -LiteralPath $PatchInstaller).Length
        }
        $report.baseInstallerSha256=(Get-FileHash -LiteralPath $BaseInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.repairInstallerSha256=(Get-FileHash -LiteralPath $RepairInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.bundleSha256=(Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant()
        if($PatchInstaller) {
            $metadata=Get-Content -LiteralPath ($PatchInstaller+'.metadata.json') -Raw -Encoding UTF8|ConvertFrom-Json
            if($metadata.kind -ne 'resumen-labs-private-update-exe' -or $metadata.version -ne '0.8.2' -or $metadata.sha256 -ne $report.patchInstallerSha256 -or $metadata.bundleSha256 -ne $report.bundleSha256 -or $metadata.downloadsModels -ne $false) { throw 'The bridge metadata does not match the exact signed 0.8.2 package and executable being tested.' }
            $report.bridgeSourceCommit=$metadata.sourceCommit
        }
        if($report.baseInstallerSha256 -ne 'a4ecff4b619a114e488f2d86438a5499c5b3387bc4b6da7808a907257b60aadf' -or $report.repairInstallerSha256 -ne 'bd62480bbc4e779bc7703835a58c6df6dcc52de2747e614a47a5d932d6585f85') { throw 'A preparation executable differs from its pinned previously verified bytes.' }
        if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The isolated patch-validation port is already occupied.' }
    }
    $testRoot=Join-Path ([IO.Path]::GetTempPath()) ('resumen-transcription-patch-'+[Guid]::NewGuid().ToString('N'))
    $installDirectory=Join-Path $testRoot 'Installed app with spaces'
    $dataDirectory=Join-Path $testRoot 'Existing projects with spaces'
    [IO.Directory]::CreateDirectory($dataDirectory)|Out-Null
    $launchScript=Join-Path $installDirectory 'launch.ps1'
    $runtimePath=Join-Path $dataDirectory ('desktop-runtime-'+$Port+'.json')
    $launchArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+$launchScript+'" -DataDirectory "'+$dataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray'
    Check 'Prepare the existing verified 0.8.1 application without models' {
        Run-Exe $BaseInstaller ('/S /D='+$installDirectory) 600000
        $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru;$null=$script:launcher.Handle
        Wait-For { try { return (Health).version -eq '0.8.0' } catch { return $false } } 90 'The pinned base application did not start.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The initial launcher did not record ownership.'
        Run-Exe $RepairInstaller ('/S /PORT='+$Port) 240000
        Wait-For { try { return (Health).ready -eq $true -and (Health).version -eq '0.8.1' } catch { return $false } } 90 'The verified repair executable did not prepare version 0.8.1.'
    }
    Check 'Preserve four interrupted checkpoint fixtures and existing private tools' {
        $script:projectId=[Guid]::NewGuid().ToString();$project=Join-Path $dataDirectory ('projects\'+$projectId);$stamp=[DateTime]::UtcNow.ToString('o')
        $metadata=@{id=$projectId;name='Four-checkpoint preservation fixture';originalName='fixture.mp4';sourceMediaId='source.mp4';duration=7200;resolution=@{width=320;height=180};fps=24;currentStage=3;createdAt=$stamp;updatedAt=$stamp;schemaVersion=1;sizeBytes=1;videoCodec='h264';container='mp4';audioTracks=@()}
        Save-Preserved (Join-Path $project 'project.json') ($metadata|ConvertTo-Json -Depth 5)
        Save-Preserved (Join-Path $project 'manual-notes.txt') 'Preserve manual narration corrections and project notes.'
        Save-Preserved (Join-Path $dataDirectory 'models\existing-model-sentinel.bin') 'Synthetic preservation bytes; not a loaded model.'
        $job=@{status='interrupted';phase='dialogue';progress=33;message='Synthetic checkpoint fixture: four blocks retained before block five';blockIndex=5;totalBlocks=12;completedBlocks=4;reusedBlocks=0;updatedAt=$stamp}
        Save-Preserved (Join-Path $project 'processing-job.json') ($job|ConvertTo-Json)
        foreach($index in 1..4) { Save-Preserved (Join-Path $project ('.processing\patch-preservation\block-'+$index+'.json')) (@{fixture=$true;index=$index;start=($index-1)*600;end=$index*600;status='completed';manual='Preserve exact checkpoint bytes'}|ConvertTo-Json) }
        $script:toolHashes=@{}
        foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe','launch.ps1','apply-update.ps1','update-tools.mjs','app\server\python\transcribe.py')) { $script:toolHashes[$relative]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash }
        $script:before=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        $script:beforeServer=Get-Process -Id $before.serverPid -ErrorAction Stop;$null=$script:beforeServer.Handle
        $script:beforeCode=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    }
    Check 'Import the signed 0.8.2 file through the existing private-update API' {
        $state=Invoke-RestMethod -Uri ($base+'/api/updates') -TimeoutSec 15
        if(-not $state.supported -or $state.distribution -ne 'private-file' -or $state.currentVersion -ne '0.8.1') { throw 'The existing application cannot accept its private update file.' }
        $imported=Invoke-RestMethod -Uri ($base+'/api/updates/import') -Method Post -ContentType 'application/octet-stream' -InFile $Bundle -TimeoutSec 60
        if($imported.job.status -ne 'ready' -or $imported.availableVersion -ne '0.8.2') { throw ('The private file was not accepted and verified: '+$imported.job.message) }
        $report.privateBundleReadyVerified=$true
    }
    if(-not $PatchInstaller) { Check 'Record the bounded tiny-script PowerShell startup matrix before applying' { Record-PowerShellSpawnMatrix } }
    Check 'Apply through the explicitly selected delivery path and restart the installed engine as 0.8.2' {
        $applyStarted=[DateTime]::UtcNow
        if($PatchInstaller) { Run-Exe $PatchInstaller ('/S /PORT='+$Port) 240000 }
        else {
            $report.apiApplyRequested=$true
            $applying=Invoke-RestMethod -Uri ($base+'/api/updates/apply') -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 30
            if($applying.job.status -notin @('applying','completed')) { throw 'The existing private-update API did not start its applying worker.' }
        }
        Wait-For {
            if(-not $PatchInstaller -and ([DateTime]::UtcNow-$applyStarted).TotalSeconds -ge 6) {
                $status=Get-Content -LiteralPath (Join-Path $dataDirectory 'updates\status.json') -Raw -Encoding UTF8|ConvertFrom-Json
                if($status.status -eq 'failed') { throw ('The applying worker reported failure: '+$status.message) }
                $handoffPath=Join-Path $dataDirectory 'updates\handoff.json'
                if(Test-Path -LiteralPath $handoffPath) {
                    $handoff=Get-Content -LiteralPath $handoffPath -Raw|ConvertFrom-Json
                    if($status.status -eq 'applying' -and -not $status.workerPid -and -not (Get-Process -Id $handoff.workerPid -ErrorAction SilentlyContinue)) { throw 'The detached PowerShell worker exited before its first progress record; collecting its exact-command diagnostic replay.' }
                }
            }
            try { return (Health).ready -eq $true -and (Health).version -eq '0.8.2' } catch { return $false }
        } 120 'The private application patch did not restart version 0.8.2.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The updated launcher did not record ownership.'
        $health=Health;$current=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if($health.app -ne 'Resumen Labs' -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory) -or $current.serverPid -eq $before.serverPid -or -not $beforeServer.WaitForExit(1000) -or (Get-Process -Id $current.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'The patch did not replace its owned engine while retaining the existing data directory.' }
        $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.2' -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -eq $beforeCode) { throw 'The new version did not publish changed application code and metadata.' }
        if($PatchInstaller) { $report.nativeBridgeApplyVerified=$true } else { $report.privateImportApplyVerified=$true }
        $report.updatedVersion=$health.version
    }
    Check 'Checkpoint, manual, model, runtime and transcriber bytes survive the application-only update' {
        foreach($path in $preserved.Keys) { if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $preserved[$path]) { throw 'The application-only patch changed preserved user or checkpoint material.' } }
        foreach($relative in $toolHashes.Keys) { if((Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash -ne $toolHashes[$relative]) { throw ('The application-only patch unexpectedly replaced '+$relative+'.') } }
        $progress=Invoke-RestMethod -Uri ($base+'/api/projects/'+$projectId+'/processing') -TimeoutSec 15
        if($progress.job.status -ne 'interrupted' -or $progress.job.completedBlocks -ne 4 -or $progress.job.blockIndex -ne 5) { throw 'Saved four-block interrupted progress is no longer available.' }
        $code=[IO.File]::ReadAllText((Join-Path $installDirectory 'app\server\src\main.mjs'))
        if($code.Contains('Falta Python, faster-whisper o el modelo local.')) { throw 'The patched bundle still contains the obsolete generic preparation error.' }
        $report.dataPreserved=$true;$report.transcriberUnchanged=$true;$report.obsoleteProbeErrorRemoved=$true;$report.preservedCheckpointFiles=4
    }
    $report.success=$true;$report.windowsExecutionVerified=$true
} catch {
    $report.failedStep=$currentStep
    $text=([string]$_.Exception.Message) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
    $report.error=$text.Substring(0,[Math]::Min(2500,$text.Length))
    if($dataDirectory) { $status=Join-Path $dataDirectory 'updates\status.json';if(Test-Path -LiteralPath $status) { try { $report.updateStatus=Get-Content -LiteralPath $status -Raw|ConvertFrom-Json } catch { } } }
    if($report.apiApplyRequested) { try { Collect-ApplyFailureDiagnostics } catch { $report.applyDiagnosticError=[string]$_.Exception.Message } }
    if($PatchInstaller -and $env:LOCALAPPDATA) {
        $report.bridgeDiagnostics=@{}
        foreach($name in @('last-private-update.ini','last-private-update-executor.log')) {
            try {
                $path=Join-Path $env:LOCALAPPDATA ('ResumenLabs\InstallerCache\'+$name)
                if((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).LastWriteTimeUtc -ge $started) { $text=[IO.File]::ReadAllText($path);$report.bridgeDiagnostics[$name]=$text.Substring([Math]::Max(0,$text.Length-6000)) }
            } catch { }
        }
    }
    Write-Warning $report.error
} finally {
    if($testRoot) {
        try {
            if(Test-Path -LiteralPath $launchScript) {
                $stop=Start-Process -FilePath 'powershell.exe' -ArgumentList ($launchArguments+' -Stop') -WindowStyle Hidden -PassThru;$null=$stop.Handle
                if(-not $stop.WaitForExit(20000)) { throw 'The owned patch engine did not acknowledge shutdown.' }
                $stop.WaitForExit();if($stop.ExitCode -ne 0) { throw 'The owned launcher rejected shutdown.' }
                Wait-For { return -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) } 20 'The owned patch engine did not stop.'
            }
        } catch { $report.cleanupError='The owned patch-validation application did not stop normally.';$report.success=$false }
        if($launcher -and -not $launcher.HasExited) { & taskkill.exe /PID $launcher.Id /T /F 2>$null|Out-Null }
        if(-not $KeepTestDirectory -and (Test-Path -LiteralPath $testRoot)) { Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $report.finishedAt=[DateTime]::UtcNow.ToString('o');$report.elapsedMs=[long]([DateTime]::UtcNow-$started).TotalMilliseconds
    $target=[IO.Path]::GetFullPath($ReportPath);[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))|Out-Null
    [IO.File]::WriteAllText($target,($report|ConvertTo-Json -Depth 10),(New-Object Text.UTF8Encoding($false)))
}
if(-not $report.success) { exit 1 }
exit 0
