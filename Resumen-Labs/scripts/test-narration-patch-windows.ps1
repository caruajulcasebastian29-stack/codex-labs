[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BaseInstaller,
    [Parameter(Mandatory=$true)][string]$RepairInstaller,
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$PatchInstaller,
    [Parameter(Mandatory=$true)][string]$ReportPath,
    [string]$SamplesDirectory='',
    [int]$Port=3734,
    [switch]$KeepTestDirectory
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$started=[DateTime]::UtcNow
$report=[ordered]@{schemaVersion=1;kind='windows-narration-application-patch';success=$false;deliveryMode='signed-application-bridge';windowsExecutionVerified=$false;nativeBridgeApplyVerified=$false;privateImportApplyVerified=$false;privateBundleReadyVerified=$false;dataPreserved=$false;transcriberUnchanged=$false;synthesisHelperIncluded=$false;targetedTestsVerified=$false;voiceSynthesisVerified=$false;previewPreservesNarration=$false;voiceModelDownloadsPerformed=$false;asrModelDownloadsPerformed=$false;ollamaDownloadsPerformed=$false;humanListeningPerformed=$false;narrativeQualityVerified=$false;realFilmResumeVerified=$false;validationScope='Real Windows 0.8.2 to signed application-only 0.8.3 bridge, four synthetic checkpoints and exact user/tool/transcriber preservation. Two short fictional Spanish Piper previews with different delivery profiles are measured, not rated by a human. No Whisper or Ollama model weights and no film-quality claim.';startedAt=$started.ToString('o');checks=@();samples=@();voicePreparation=@()}
$testRoot=$null;$launcher=$null;$dataDirectory=$null;$currentStep='prerequisites'
$base='http://127.0.0.1:'+$Port
$preserved=@{}
$sourceDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$originalPath=$env:PATH

function Check([string]$Name,[scriptblock]$Action) {
    $script:currentStep=$Name;$begin=[DateTime]::UtcNow
    try { & $Action;$script:report.checks+=@{name=$Name;status='passed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds} }
    catch { $script:report.checks+=@{name=$Name;status='failed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds};throw }
}
function Wait-For([scriptblock]$Condition,[int]$Seconds,[string]$Message) {
    $until=[DateTime]::UtcNow.AddSeconds($Seconds)
    do { if(& $Condition) { return };Start-Sleep -Milliseconds 500 } while([DateTime]::UtcNow -lt $until)
    throw $Message
}
function Health { return Invoke-RestMethod -Uri ($script:base+'/api/health') -TimeoutSec 3 }
function Post-Json([string]$Path,$Body,[int]$Timeout=30) {
    # Windows PowerShell otherwise encodes non-ASCII request bodies with its legacy code page.
    $bytes=[Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Depth 8 -Compress))
    return Invoke-RestMethod -Uri ($script:base+$Path) -Method Post -ContentType 'application/json; charset=utf-8' -Body $bytes -TimeoutSec $Timeout
}
function Run-Exe([string]$Path,[string]$Arguments,[int]$TimeoutMs) {
    $process=Start-Process -FilePath $Path -ArgumentList $Arguments -PassThru;$null=$process.Handle
    if(-not $process.WaitForExit($TimeoutMs)) { & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null;throw 'The owned preparation or patch executable exceeded its deadline.' }
    $process.WaitForExit()
    if($null -eq $process.ExitCode -or $process.ExitCode -ne 0) { throw ('The owned executable failed with exit code '+$process.ExitCode+'.') }
}
function Save-Preserved([string]$Path,[string]$Content) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))|Out-Null
    [IO.File]::WriteAllText($Path,$Content,(New-Object Text.UTF8Encoding($false)))
    $script:preserved[$Path]=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Assert-Preserved {
    foreach($path in $script:preserved.Keys) { if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $script:preserved[$path]) { throw 'The test changed preserved user or checkpoint material.' } }
    foreach($relative in $script:toolHashes.Keys) { if((Get-FileHash -LiteralPath (Join-Path $script:installDirectory $relative) -Algorithm SHA256).Hash -ne $script:toolHashes[$relative]) { throw ('The application-only patch unexpectedly replaced '+$relative+'.') } }
}
function Prepare-Voice([string]$Voice,[int]$Seconds) {
    $begin=[DateTime]::UtcNow;$entry=[ordered]@{voice=$Voice;success=$false}
    try {
        $startedJob=Post-Json '/api/voices/prepare' @{voice=$Voice}
        if($startedJob.job.status -ne 'running') { throw 'The selected voice did not start a preparation job.' }
        $until=[DateTime]::UtcNow.AddSeconds($Seconds)
        do {
            $state=Invoke-RestMethod -Uri ($script:base+'/api/components') -TimeoutSec 30
            if($state.job.status -eq 'completed') { $entry.success=$true;break }
            if($state.job.status -in @('failed','cancelled','interrupted')) { throw ([string]$state.job.message) }
            if([DateTime]::UtcNow -ge $until) { throw 'The bounded voice preparation deadline expired.' }
            Start-Sleep -Seconds 2
        } while($true)
        $capabilities=Invoke-RestMethod -Uri ($script:base+'/api/voices/capabilities') -TimeoutSec 45
        if(-not $capabilities.ready -or -not (@($capabilities.voices|Where-Object {$_.id -eq ($Voice+'~0')}).Count)) { throw 'The prepared voice is missing from the real Piper capabilities.' }
        $entry.success=$true
        return $true
    } catch {
        $entry.success=$false;$entry.error=([string]$_.Exception.Message).Substring(0,[Math]::Min(1500,([string]$_.Exception.Message).Length))
        try { $null=Post-Json '/api/components/cancel' @{};Wait-For { try { return (Invoke-RestMethod -Uri ($script:base+'/api/components') -TimeoutSec 15).job.status -ne 'running' } catch { return $false } } 20 'The bounded voice job did not stop.' } catch { }
        return $false
    } finally { $entry.elapsedMs=[long]([DateTime]::UtcNow-$begin).TotalMilliseconds;$script:report.voicePreparation+=@($entry) }
}
function Measure-Preview([string]$Voice,[string]$Delivery,[string]$Text,[string]$Name) {
    $preview=Post-Json ('/api/projects/'+$script:projectId+'/voice/preview') @{voice=($Voice+'~0');speed=1;delivery=$Delivery;text=$Text} 120
    if($preview.previewId -notmatch '^[a-fA-F0-9-]{36}$' -or $preview.duration -le 0 -or $preview.duration -gt 45 -or $preview.voice -ne ($Voice+'~0') -or $preview.delivery -ne $Delivery) { throw 'The real preview endpoint did not return the requested bounded sample.' }
    $file=Join-Path $script:SamplesDirectory $Name
    Invoke-WebRequest -UseBasicParsing -Uri ($script:base+'/api/projects/'+$script:projectId+'/voice/preview/'+$preview.previewId) -OutFile $file -TimeoutSec 30|Out-Null
    if((Get-Item -LiteralPath $file).Length -gt 5MB) { throw 'The short preview exceeded its bounded artifact size.' }
    $ffprobe=Join-Path $script:installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'
    $raw=& $ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,channels,duration_ts,time_base -of json $file
    if($LASTEXITCODE -ne 0) { throw 'Installed FFprobe could not read the preview.' }
    $stream=($raw|ConvertFrom-Json).streams[0]
    if($stream.codec_name -ne 'pcm_s16le' -or $stream.sample_rate -ne '48000' -or $stream.channels -ne 1 -or $stream.time_base -ne '1/48000' -or $stream.duration_ts -le 0) { throw 'The preview is not nonempty 48 kHz mono PCM audio.' }
    $duration=[double]$stream.duration_ts/48000
    if([Math]::Abs($duration-[double]$preview.duration) -gt 0.001) { throw 'The preview API duration differs from its measured sample count.' }
    $ffmpeg=Join-Path $script:installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'
    $levels=(& $ffmpeg -v error -nostdin -i $file -af 'astats=metadata=1:reset=0,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-' -f null -) -join "`n"
    if($LASTEXITCODE -ne 0) { throw 'Installed FFmpeg could not measure the preview signal.' }
    $values=@([regex]::Matches($levels,'RMS_level=(-?[\d.]+)')|ForEach-Object {[double]::Parse($_.Groups[1].Value,[Globalization.CultureInfo]::InvariantCulture)})
    $audible=@($values|Where-Object {$_ -gt -60 -and $_ -lt 0})
    if($audible.Count -eq 0) { throw 'The real Piper preview contains no measured non-silent signal.' }
    $script:report.samples+=@{filename=$Name;voice=($Voice+'~0');delivery=$Delivery;text=$Text;duration=$duration;sampleRate=48000;channels=1;codec='pcm_s16le';rmsPeakDb=($audible|Measure-Object -Maximum).Maximum;bytes=(Get-Item -LiteralPath $file).Length;sha256=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
}

try {
    Check 'Real Windows and exact previously verified preparation executables' {
        if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'This validation requires a real Windows x64 worker.' }
        $script:BaseInstaller=(Resolve-Path -LiteralPath $BaseInstaller).Path;$script:RepairInstaller=(Resolve-Path -LiteralPath $RepairInstaller).Path
        $script:Bundle=(Resolve-Path -LiteralPath $Bundle).Path;$script:PatchInstaller=(Resolve-Path -LiteralPath $PatchInstaller).Path
        $report.baseInstallerSha256=(Get-FileHash -LiteralPath $BaseInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.repairInstallerSha256=(Get-FileHash -LiteralPath $RepairInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.bundleSha256=(Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.patchInstallerSha256=(Get-FileHash -LiteralPath $PatchInstaller -Algorithm SHA256).Hash.ToLowerInvariant();$report.patchInstallerBytes=(Get-Item -LiteralPath $PatchInstaller).Length
        if($report.baseInstallerSha256 -ne 'a4ecff4b619a114e488f2d86438a5499c5b3387bc4b6da7808a907257b60aadf' -or $report.repairInstallerSha256 -ne 'a083e5f86d7cce61977e3643280080e3669e6a221f4c1b6d76b963d6fe9919d3') { throw 'A preparation executable differs from its pinned previously verified bytes.' }
        $metadata=Get-Content -LiteralPath ($PatchInstaller+'.metadata.json') -Raw -Encoding UTF8|ConvertFrom-Json
        if($metadata.kind -ne 'resumen-labs-private-update-exe' -or $metadata.version -ne '0.8.3' -or $metadata.sha256 -ne $report.patchInstallerSha256 -or $metadata.bundleSha256 -ne $report.bundleSha256 -or $metadata.downloadsModels -ne $false) { throw 'Bridge metadata does not match the exact signed 0.8.3 package and executable.' }
        $report.bridgeSourceCommit=$metadata.sourceCommit
        if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The isolated validation port is already occupied.' }
    }
    $testRoot=Join-Path ([IO.Path]::GetTempPath()) ('resumen-narration-patch-'+[Guid]::NewGuid().ToString('N'))
    $installDirectory=Join-Path $testRoot 'Installed app with spaces';$dataDirectory=Join-Path $testRoot 'Existing projects with spaces'
    [IO.Directory]::CreateDirectory($dataDirectory)|Out-Null
    if(-not $SamplesDirectory) { $SamplesDirectory=Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($ReportPath))) 'narration-samples' }
    $SamplesDirectory=[IO.Path]::GetFullPath($SamplesDirectory);[IO.Directory]::CreateDirectory($SamplesDirectory)|Out-Null
    $launchScript=Join-Path $installDirectory 'launch.ps1';$runtimePath=Join-Path $dataDirectory ('desktop-runtime-'+$Port+'.json')
    $launchArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+$launchScript+'" -DataDirectory "'+$dataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray'
    Check 'Prepare the exact existing 0.8.2 application without AI models' {
        Run-Exe $BaseInstaller ('/S /D='+$installDirectory) 360000
        $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru;$null=$script:launcher.Handle
        Wait-For { try { return (Health).version -eq '0.8.0' } catch { return $false } } 90 'The pinned base application did not start.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The initial launcher did not record ownership.'
        Run-Exe $RepairInstaller ('/S /PORT='+$Port) 180000
        Wait-For { try { $health=Health;return $health.ready -eq $true -and $health.version -eq '0.8.2' } catch { return $false } } 90 'The verified transcription repair did not prepare 0.8.2.'
    }
    Check 'Run focused narration tests with the installed FFmpeg' {
        $env:PATH=(Join-Path $installDirectory 'runtimes\ffmpeg\bin')+';'+$originalPath
        Push-Location $sourceDirectory
        try {
            & npm.cmd test -- tests/editorial.test.ts tests/script.test.ts tests/voices.test.ts tests/voice-delivery.test.ts tests/narration-api.test.ts tests/voice-preparation.test.ts tests/component-voice-preparation.test.ts --maxWorkers=1
            if($LASTEXITCODE -ne 0) { throw 'Focused editorial, script, voice and preparation tests failed.' }
        } finally { Pop-Location }
        $report.targetedTestsVerified=$true
    }
    Check 'Seed four interrupted checkpoints, manual narration and a model sentinel' {
        $script:projectId=[Guid]::NewGuid().ToString();$project=Join-Path $dataDirectory ('projects\'+$projectId);$stamp=[DateTime]::UtcNow.ToString('o')
        Save-Preserved (Join-Path $project 'project.json') (@{id=$projectId;name='Narration preservation fixture';originalName='fixture.mp4';sourceMediaId='source.mp4';duration=7200;resolution=@{width=320;height=180};fps=24;currentStage=3;createdAt=$stamp;updatedAt=$stamp;schemaVersion=1;sizeBytes=1;videoCodec='h264';container='mp4';audioTracks=@()}|ConvertTo-Json -Depth 5)
        Save-Preserved (Join-Path $project 'manual-notes.txt') 'Preserve manual narration corrections and project notes.'
        Save-Preserved (Join-Path $project 'voice.json') (@{version=1;projectId=$projectId;runId=[Guid]::NewGuid().ToString();scriptRevision=[Guid]::NewGuid().ToString();createdAt=$stamp;options=@{revision=[Guid]::NewGuid().ToString();voice='es_ES-davefx-medium~0';speed=1;overrides=@()};duration=1;segments=@();reused=0}|ConvertTo-Json -Depth 6)
        Save-Preserved (Join-Path $dataDirectory 'models\existing-model-sentinel.bin') 'Synthetic preservation bytes; not a loaded model.'
        Save-Preserved (Join-Path $project 'processing-job.json') (@{status='interrupted';phase='dialogue';progress=33;message='Synthetic preservation fixture';blockIndex=5;totalBlocks=12;completedBlocks=4;reusedBlocks=0;updatedAt=$stamp}|ConvertTo-Json)
        foreach($index in 1..4) { Save-Preserved (Join-Path $project ('.processing\patch-preservation\block-'+$index+'.json')) (@{fixture=$true;index=$index;start=($index-1)*600;end=$index*600;status='completed';manual='Preserve exact checkpoint bytes'}|ConvertTo-Json) }
        $script:toolHashes=@{}
        foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe','launch.ps1','apply-update.ps1','update-tools.mjs','app\server\python\transcribe.py')) { $script:toolHashes[$relative]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash }
        $script:before=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        $script:beforeServer=Get-Process -Id $before.serverPid -ErrorAction Stop;$null=$script:beforeServer.Handle
        $script:beforeCode=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    }
    Check 'Record optional API signature-import proof without API apply' {
        try {
            $imported=Invoke-RestMethod -Uri ($base+'/api/updates/import') -Method Post -ContentType 'application/octet-stream' -InFile $Bundle -TimeoutSec 60
            $report.privateBundleReadyVerified=$imported.job.status -eq 'ready' -and $imported.availableVersion -eq '0.8.3'
            if(-not $report.privateBundleReadyVerified) { $report.privateImportProofError='The baseline did not mark the optional import ready.' }
        } catch { $report.privateImportProofError='Optional baseline import was unavailable; native delivery is tested independently.' }
    }
    Check 'Apply the exact native signed bridge and restart the installed engine as 0.8.3' {
        Run-Exe $PatchInstaller ('/S /PORT='+$Port) 180000
        Wait-For { try { $health=Health;return $health.ready -eq $true -and $health.version -eq '0.8.3' } catch { return $false } } 90 'The native patch did not restart version 0.8.3.'
        $health=Health;$current=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if($health.app -ne 'Resumen Labs' -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory) -or $current.serverPid -eq $before.serverPid -or -not $beforeServer.WaitForExit(1000) -or (Get-Process -Id $current.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'The native patch did not replace its owned engine and retain its data directory.' }
        $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.3' -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -eq $beforeCode) { throw 'Updated application code and installation metadata were not published.' }
        $helper=Join-Path $installDirectory 'app\server\python\synthesize_voice.py'
        # Git may check out Python with CRLF on Windows; the signed Linux payload retains LF.
        # Package and executable byte hashes remain exact; normalize only this source-text comparison.
        $installedHelper=[IO.File]::ReadAllText($helper).Replace("`r`n","`n")
        $sourceHelper=[IO.File]::ReadAllText((Join-Path $sourceDirectory 'server\python\synthesize_voice.py')).Replace("`r`n","`n")
        if($installedHelper -cne $sourceHelper) { throw 'The installed signed payload is missing the current synthesis helper.' }
        $report.synthesisHelperIncluded=$true;$report.nativeBridgeApplyVerified=$true;$report.updatedVersion=$health.version
    }
    Check 'Preserve exact user, checkpoint, runtime and transcriber bytes' {
        Assert-Preserved
        $progress=Invoke-RestMethod -Uri ($base+'/api/projects/'+$projectId+'/processing') -TimeoutSec 15
        if($progress.job.status -ne 'interrupted' -or $progress.job.completedBlocks -ne 4 -or $progress.job.blockIndex -ne 5) { throw 'Saved four-block interrupted progress is no longer available.' }
        $report.dataPreserved=$true;$report.transcriberUnchanged=$true;$report.preservedCheckpointFiles=4
    }
    Check 'Prepare real Piper voices through the production engine without ASR or Ollama models' {
        if(-not (Prepare-Voice 'es_ES-davefx-medium' 420)) { throw 'The first real Piper voice could not be prepared; inspect voicePreparation in the report.' }
        $report.voiceModelDownloadsPerformed=$true
        $script:secondVoice='es_ES-davefx-medium'
        if(Prepare-Voice 'es_AR-daniela-high' 150) { $script:secondVoice='es_AR-daniela-high' }
        $report.distinctVoicesPrepared=$(if($secondVoice -eq 'es_AR-daniela-high'){2}else{1})
        foreach($relative in @('models\small','models\ollama','runtimes\ollama')) { if(Test-Path -LiteralPath (Join-Path $dataDirectory $relative)) { throw 'Unexpected ASR or Ollama model/runtime preparation occurred.' } }
    }
    Check 'Synthesize and measure two short real preview profiles while preserving saved narration' {
        Measure-Preview 'es_ES-davefx-medium' 'storyteller' 'Lucía abre la carta. Al otro lado del puente, una luz le indica el camino. ¿Quién la dejó allí?' 'Narracion-0.8.3-cuentacuentos.wav'
        Measure-Preview $secondVoice 'comedy' 'Bruno llega con un plan perfecto. Solo olvida una cosa: la llave sigue dentro.' 'Narracion-0.8.3-comedia.wav'
        if($report.samples.Count -ne 2 -or $report.samples[0].sha256 -eq $report.samples[1].sha256) { throw 'Two distinct real preview artifacts were not produced.' }
        Assert-Preserved
        $report.voiceSynthesisVerified=$true;$report.previewPreservesNarration=$true
    }
    $report.success=$true;$report.windowsExecutionVerified=$true
} catch {
    $report.failedStep=$currentStep
    $text=([string]$_.Exception.Message) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
    $report.error=$text.Substring(0,[Math]::Min(2500,$text.Length))
    if($env:LOCALAPPDATA) {
        $report.bridgeDiagnostics=@{}
        foreach($name in @('last-private-update.ini','last-private-update-executor.log')) {
            try { $path=Join-Path $env:LOCALAPPDATA ('ResumenLabs\InstallerCache\'+$name);if((Test-Path -LiteralPath $path) -and (Get-Item -LiteralPath $path).LastWriteTimeUtc -ge $started) { $text=[IO.File]::ReadAllText($path);$report.bridgeDiagnostics[$name]=$text.Substring([Math]::Max(0,$text.Length-6000)) } } catch { }
        }
    }
    Write-Warning $report.error
} finally {
    $env:PATH=$originalPath
    if($testRoot) {
        try {
            try { $null=Post-Json '/api/components/cancel' @{} 10 } catch { }
            if(Test-Path -LiteralPath $launchScript) {
                $stop=Start-Process -FilePath 'powershell.exe' -ArgumentList ($launchArguments+' -Stop') -WindowStyle Hidden -PassThru;$null=$stop.Handle
                if(-not $stop.WaitForExit(20000)) { throw 'The owned validation engine did not acknowledge shutdown.' }
                $stop.WaitForExit();if($stop.ExitCode -ne 0) { throw 'The owned launcher rejected shutdown.' }
                Wait-For { return -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) } 20 'The owned validation engine did not stop.'
            }
        } catch { $report.cleanupError='The owned validation application did not stop normally.';$report.success=$false }
        if($launcher -and -not $launcher.HasExited) { & taskkill.exe /PID $launcher.Id /T /F 2>$null|Out-Null }
        if(-not $KeepTestDirectory -and (Test-Path -LiteralPath $testRoot)) { Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $report.finishedAt=[DateTime]::UtcNow.ToString('o');$report.elapsedMs=[long]([DateTime]::UtcNow-$started).TotalMilliseconds
    $target=[IO.Path]::GetFullPath($ReportPath);[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))|Out-Null
    [IO.File]::WriteAllText($target,($report|ConvertTo-Json -Depth 12),(New-Object Text.UTF8Encoding($false)))
}
if(-not $report.success) { exit 1 }
exit 0
