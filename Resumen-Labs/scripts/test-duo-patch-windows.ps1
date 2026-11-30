[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BaseInstaller,
    [Parameter(Mandatory=$true)][string]$RepairInstaller,
    [Parameter(Mandatory=$true)][string]$BaselineInstaller,
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$PatchInstaller,
    [Parameter(Mandatory=$true)][string]$ReportPath,
    [string]$SamplesDirectory='',
    [int]$Port=3735,
    [switch]$RunStoryModelPilot,
    [switch]$KeepTestDirectory
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$started=[DateTime]::UtcNow
$report=[ordered]@{schemaVersion=1;kind='windows-duo-application-patch';success=$false;deliveryMode='signed-application-bridge';baselineVersion='0.8.3';updatedVersion=$null;windowsExecutionVerified=$false;nativeBridgeApplyVerified=$false;privateImportApplyVerified=$false;privateBundleReadyVerified=$false;dataPreserved=$false;transcriberUnchanged=$false;synthesisHelperIncluded=$false;targetedTestsVerified=$false;voiceSynthesisVerified=$false;distinctVoicesPrepared=0;duoTimelineVerified=$false;duoCacheReuseVerified=$false;voiceModelDownloadsPerformed=$false;asrModelDownloadsPerformed=$false;ollamaDownloadsPerformed=$false;realOllamaGenerationVerified=$false;humanListeningPerformed=$false;narrativeQualityVerified=$false;realFilmResumeVerified=$false;validationScope='Windows real: actualización nativa solo de aplicación 0.8.3 a 0.8.8, conservación exacta de cuatro checkpoints y archivos existentes. Dos voces Piper reales narran cuatro turnos de ficción anotada; se miden muestras, señal y caché. El piloto Ollama usa dos acontecimientos de ficción seleccionados, nunca una película completa. Se exige al menos un comentario o sketch y ausencia de las incidencias presenter_direction y repeated_sentence. Sin evaluación humana de voz, humor o calidad narrativa.';startedAt=$started.ToString('o');checks=@();samples=@();outputFiles=@();voicePreparation=@();modelPilot=[ordered]@{requested=[bool]$RunStoryModelPilot;success=$false;status='not_requested';deliveryReviewVerified=$false;presenterDirectionsAbsent=$false;repeatedSentencesAbsent=$false;commentOrSketchPresent=$false;commentOrSketchTurns=0;scope='Pequeña ficción anotada manualmente; dos acontecimientos seleccionados y un tercero futuro excluido. No es una prueba con una película.'}}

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
    $bytes=[Text.Encoding]::UTF8.GetBytes(($Body|ConvertTo-Json -Depth 12 -Compress))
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
function Get-Api([string]$Path,[int]$Timeout=30) { return Invoke-RestMethod -Uri ($script:base+$Path) -TimeoutSec $Timeout }
function Wait-ProjectJob([string]$Path,[int]$Seconds,[scriptblock]$Observe=$null) {
    $until=[DateTime]::UtcNow.AddSeconds($Seconds)
    $pollTimeouts=0;$polls=0
    do {
        if([DateTime]::UtcNow -ge $until) { throw ('El trabajo agotó el plazo de '+$Seconds+' segundos.') }
        if($Observe) { & $Observe }
        $remaining=[int][Math]::Ceiling(($until-[DateTime]::UtcNow).TotalSeconds)
        if($remaining -le 0) { throw ('El trabajo agotó el plazo de '+$Seconds+' segundos.') }
        try {
            $polls++
            $state=Get-Api $Path ([Math]::Min(30,$remaining))
        } catch {
            # A busy CPU runner may miss one status response while inference is
            # still running. Retry only transport timeouts, never HTTP errors or
            # terminal job failures, and keep the original overall deadline.
            $errorObject=$_.Exception
            while($errorObject.InnerException -and $errorObject -isnot [Net.WebException]) { $errorObject=$errorObject.InnerException }
            if($errorObject -isnot [Net.WebException] -or $errorObject.Status -ne [Net.WebExceptionStatus]::Timeout) { throw }
            $pollTimeouts++
            if($script:report.modelPilot.status -eq 'generating') {
                $script:report.modelPilot.statusPollTimeouts=$pollTimeouts
                $script:report.modelPilot.statusPollAttempts=$polls
            }
            continue
        }
        if($script:report.modelPilot.status -eq 'generating') {
            $script:report.modelPilot.statusPollTimeouts=$pollTimeouts
            $script:report.modelPilot.statusPollAttempts=$polls
            $script:report.modelPilot.lastObservedJob=$state.job
        }
        if($state.job.status -eq 'completed') { return $state }
        if($state.job.status -in @('failed','cancelled','interrupted')) { throw ([string]$state.job.message) }
        if([DateTime]::UtcNow -ge $until) { throw ('El trabajo agotó el plazo de '+$Seconds+' segundos.') }
        Start-Sleep -Seconds 2
    } while($true)
}
function Record-Output([string]$Name,[string]$Kind) {
    $file=Join-Path $script:SamplesDirectory $Name
    $script:report.outputFiles+=@{filename=$Name;kind=$Kind;bytes=(Get-Item -LiteralPath $file).Length;sha256=(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant()}
}
function Measure-Audio([string]$File,[string]$Name,[long]$ExpectedSamples=0,[int]$MaxSeconds=90) {
    if((Get-Item -LiteralPath $File).Length -gt 12MB) { throw 'El audio de ficción excedió el tamaño acotado.' }
    $ffprobe=Join-Path $script:installDirectory 'runtimes/ffmpeg/bin/ffprobe.exe'
    $raw=& $ffprobe -v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,channels,duration_ts,time_base -of json $File
    if($LASTEXITCODE -ne 0) { throw 'FFprobe instalado no pudo leer el audio real.' }
    $stream=($raw|ConvertFrom-Json).streams[0]
    if($stream.codec_name -ne 'pcm_s16le' -or $stream.sample_rate -ne '48000' -or $stream.channels -ne 1 -or $stream.time_base -ne '1/48000' -or $stream.duration_ts -le 0) { throw 'El audio debe ser PCM mono de 48 kHz con muestras reales.' }
    $samples=[long]$stream.duration_ts;$duration=[double]$samples/48000
    if($duration -gt $MaxSeconds -or ($ExpectedSamples -gt 0 -and [Math]::Abs($samples-$ExpectedSamples) -gt 1)) { throw 'La duración medida no coincide con la línea de tiempo o excede su límite.' }
    $ffmpeg=Join-Path $script:installDirectory 'runtimes/ffmpeg/bin/ffmpeg.exe'
    $levels=(& $ffmpeg -v error -nostdin -i $File -af 'astats=metadata=1:reset=0,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-' -f null -) -join "`n"
    if($LASTEXITCODE -ne 0) { throw 'FFmpeg instalado no pudo medir la señal.' }
    $values=@([regex]::Matches($levels,'RMS_level=(-?[\d.]+)')|ForEach-Object {[double]::Parse($_.Groups[1].Value,[Globalization.CultureInfo]::InvariantCulture)})
    $audible=@($values|Where-Object {$_ -gt -60 -and $_ -lt 0})
    if($audible.Count -eq 0) { throw 'La síntesis Piper no contiene señal medible por encima del umbral.' }
    return @{filename=$Name;duration=$duration;samples=$samples;sampleRate=48000;channels=1;codec='pcm_s16le';rmsPeakDb=($audible|Measure-Object -Maximum).Maximum;bytes=(Get-Item -LiteralPath $File).Length;sha256=(Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash.ToLowerInvariant()}
}
function Seed-Fiction([string]$Id,[switch]$WithScript) {
    $mode='sources';if($WithScript) { $mode='script' }
    $raw=& (Join-Path $script:installDirectory 'runtimes/node/node.exe') $script:fixtureWriter $script:dataDirectory $Id $mode
    if($LASTEXITCODE -ne 0) { throw 'No se pudo crear la ficción de prueba acotada.' }
    return ($raw|ConvertFrom-Json)
}
function Capture-PilotRuntime($Pilot,[string]$Stage,[switch]$Force) {
    # Fixed local metadata only: no prompts, response bodies, headers, command
    # lines or environment dumps. Keep observations from before a runner exits.
    $now=[DateTime]::UtcNow
    if(-not $Force -and $script:pilotLastRuntimeCapture -and ($now-$script:pilotLastRuntimeCapture).TotalSeconds -lt 30) { return $null }
    $script:pilotLastRuntimeCapture=$now
    $details=[ordered]@{stage=$Stage;checkedAt=$now.ToString('o');writerModel='qwen3:4b'}
    try {
        $memory=Get-CimInstance Win32_OperatingSystem -OperationTimeoutSec 5 -ErrorAction Stop
        $details.memory=@{totalPhysicalBytes=[long]$memory.TotalVisibleMemorySize*1KB;availablePhysicalBytes=[long]$memory.FreePhysicalMemory*1KB;totalVirtualBytes=[long]$memory.TotalVirtualMemorySize*1KB;availableVirtualBytes=[long]$memory.FreeVirtualMemory*1KB}
    } catch { $details.memoryUnavailable=$true }
    foreach($endpoint in @('version','tags','ps')) {
        try {
            $metadata=Invoke-RestMethod -UseBasicParsing -Uri ('http://127.0.0.1:11434/api/'+$endpoint) -TimeoutSec 5 -ErrorAction Stop
            if($endpoint -eq 'version') { $version=[string]$metadata.version;$details.ollamaVersion=$version.Substring(0,[Math]::Min(100,$version.Length)) }
            elseif($endpoint -eq 'tags') {
                $details.writerModelTags=@($metadata.models|Where-Object {$_.name -eq 'qwen3:4b' -or $_.model -eq 'qwen3:4b'}|Select-Object -First 1|Select-Object name,model,digest,size)
                $details.legacyStoryModelPresent=@($metadata.models|Where-Object {$_.name -eq 'qwen2.5:3b' -or $_.model -eq 'qwen2.5:3b'}).Count -gt 0
            } else { $details.loadedWriterModels=@($metadata.models|Where-Object {$_.name -eq 'qwen3:4b' -or $_.model -eq 'qwen3:4b'}|Select-Object -First 1|Select-Object name,model,digest,size,size_vram,context_length,expires_at) }
        } catch { $details[$endpoint+'Unavailable']=$true }
    }
    try {
        $ownedRoot=[IO.Path]::GetFullPath((Join-Path $script:dataDirectory 'runtimes\ollama'))+[IO.Path]::DirectorySeparatorChar
        $details.ownedOllamaProcesses=@(Get-CimInstance Win32_Process -Filter "Name = 'ollama.exe' OR Name = 'ollama_llama_server.exe'" -OperationTimeoutSec 5 -ErrorAction Stop|Where-Object {$_.ExecutablePath -and ([string]$_.ExecutablePath).StartsWith($ownedRoot,[StringComparison]::OrdinalIgnoreCase)}|Select-Object -First 8|ForEach-Object {@{pid=[int]$_.ProcessId;parentPid=[int]$_.ParentProcessId;workingSetBytes=[long]$_.WorkingSetSize;peakWorkingSetBytes=[long]$_.PeakWorkingSetSize*1KB}})
    } catch { $details.processMemoryUnavailable=$true }
    $Pilot.runtimeObservations=@(@($Pilot.runtimeObservations|Where-Object {$null -ne $_})+@($details)|Select-Object -Last 64)
    return $details
}
function Capture-PilotFailureLog($Pilot) {
    try {
        $log=Join-Path $script:dataDirectory 'logs\ollama-error.log'
        if(Test-Path -LiteralPath $log -PathType Leaf) {
            $lines=@(Get-Content -LiteralPath $log -Tail 120 -ErrorAction Stop|Where-Object {$_ -match '(?i)out of memory|not enough (?:system )?memory|requires more.*memory|memory.*(?:required|available|free|total)|allocat|runner.*(?:exit|fail)|error|panic' -and $_ -notmatch '(?i)prompt|response|env=|authorization|password|token|api[_ -]?key|https?_proxy'}|Select-Object -Last 24)
            $tail=(($lines -join "`n") -replace 'https?://\S+','[remote URL]') -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
            $Pilot.ownedOllamaMemoryErrorTail=$tail.Substring([Math]::Max(0,$tail.Length-6000))
        }
    } catch { $Pilot.ownedOllamaMemoryErrorLogUnavailable=$true }
}
function Capture-PilotOutput($Pilot,$Result) {
    $Pilot.actualOutputAvailable=$null -ne $Result;$Pilot.actualSegments=@();$Pilot.actualEditorialIssues=@();$Pilot.actualOutputLimits=@{maxSegments=2;maxSpokenCharactersPerSegment=4000;maxTurnsPerSegment=24;scope='Solo la ficción de este piloto; captura anterior a las comprobaciones de calidad de CI.'}
    if($null -eq $Result) { return }
    $Pilot.actualSegmentCount=@($Result.segments).Count
    $Pilot.actualEditorialIssues=@($Result.editorial.deliveryReview.issues|Select-Object -First 24|ForEach-Object {$message=[string]$_.message;@{paragraph=$_.paragraph;code=[string]$_.code;message=$message.Substring(0,[Math]::Min(500,$message.Length))}})
    foreach($segment in @($Result.segments|Select-Object -First 2)) {
        $remaining=4000;$turns=@()
        foreach($turn in @($segment.turns|Select-Object -First 24)) {
            if($remaining -le 0) { break }
            $text=[string]$turn.text;$length=[Math]::Min($remaining,$text.Length)
            $turns+=@{id=[string]$turn.id;speaker=[string]$turn.speaker;kind=[string]$turn.kind;intent=[string]$turn.intent;action=[string]$turn.action;text=$text.Substring(0,$length);textTruncated=$length -lt $text.Length}
            $remaining-=$length
        }
        $entry=[ordered]@{eventId=[string]$segment.eventId;evidence=@($segment.evidence|Select-Object -First 8);turns=$turns;actualTurnCount=@($segment.turns).Count;spokenCharactersCaptured=4000-$remaining;spokenTextTruncated=@($segment.turns).Count -gt $turns.Count -or @($turns|Where-Object {$_.textTruncated}).Count -gt 0}
        if($turns.Count -eq 0) { $text=[string]$segment.text;$length=[Math]::Min(4000,$text.Length);$entry.text=$text.Substring(0,$length);$entry.spokenCharactersCaptured=$length;$entry.spokenTextTruncated=$length -lt $text.Length }
        $Pilot.actualSegments+=@($entry)
    }
}
function Assert-PilotNarration($ScriptResult,$VoiceResult,$Cast) {
    $expected=@($ScriptResult.segments|ForEach-Object {
        $parent=$_
        foreach($turn in @($parent.turns)) { @{id=([string]$parent.id+':'+[string]$turn.id);parentId=$parent.id;speaker=$turn.speaker;kind=$turn.kind;text=$turn.text;sourceStart=$parent.start;sourceEnd=$parent.end;sourceRanges=$parent.sourceRanges} }
    })
    if($expected.Count -lt 2 -or @($expected.speaker|Select-Object -Unique).Count -ne 2 -or @($VoiceResult.segments).Count -ne $expected.Count -or $VoiceResult.scriptRevision -ne $ScriptResult.revision) { throw 'La voz integrada no corresponde a la versión y los turnos del guion real.' }
    $total=[long]0
    for($index=0;$index -lt $expected.Count;$index++) {
        $turn=$expected[$index];$spoken=$VoiceResult.segments[$index]
        if($spoken.id -cne $turn.id -or $spoken.parentId -cne $turn.parentId -or $spoken.text -cne $turn.text -or $spoken.speaker -ne $turn.speaker -or $spoken.kind -ne $turn.kind -or $spoken.voice -ne $Cast[$turn.speaker] -or $spoken.sourceStart -ne $turn.sourceStart -or $spoken.sourceEnd -ne $turn.sourceEnd -or ($spoken.sourceRanges|ConvertTo-Json -Compress) -cne ($turn.sourceRanges|ConvertTo-Json -Compress) -or $spoken.samples -le 0 -or [Math]::Abs($spoken.start-([double]$total/48000)) -gt 0.000001) { throw 'Un turno integrado cambió su texto, identidad, voz, fuentes o inicio medido.' }
        $total+=[long]$spoken.samples
        if([Math]::Abs($spoken.end-([double]$total/48000)) -gt 0.000001) { throw 'La voz integrada tiene un hueco o solapamiento.' }
    }
    if($VoiceResult.duration -le 0 -or $VoiceResult.duration -gt 90 -or [Math]::Abs($VoiceResult.duration-([double]$total/48000)) -gt 0.000001) { throw 'La duración integrada no coincide con las muestras o excede noventa segundos.' }
    return $total
}
function Assert-PilotMontage($Plan,$VoiceResult) {
    if($Plan.voiceRunId -ne $VoiceResult.runId -or $Plan.totalFrames -ne [Math]::Ceiling($VoiceResult.duration*30) -or [Math]::Abs($Plan.duration-$VoiceResult.duration) -gt 0.000001) { throw 'El montaje no utiliza la narración integrada completa.' }
    $frames=0
    foreach($clip in @($Plan.clips)) {
        $turn=@($VoiceResult.segments|Where-Object {$_.id -ceq $clip.paragraphId})
        if($turn.Count -ne 1 -or $clip.text -cne $turn[0].text -or $clip.frames -le 0 -or $clip.frameStart -ne $frames) { throw 'El montaje perdió un turno o tiene huecos.' }
        $end=$clip.sourceStart+$(if($clip.freeze){1.0/30}else{$clip.frames/30.0})
        $ranges=@($turn[0].sourceRanges)
        if($ranges.Count -eq 0) { $ranges=@(@{start=$turn[0].sourceStart;end=$turn[0].sourceEnd}) }
        if(@($ranges|Where-Object {$clip.sourceStart -ge $_.start-0.000001 -and $end -le $_.end+0.000001}).Count -eq 0) { throw 'El montaje usa imágenes ajenas a las fuentes de su turno.' }
        $frames+=$clip.frames
    }
    if($frames -ne $Plan.totalFrames -or @($Plan.clips.paragraphId|Select-Object -Unique).Count -ne @($VoiceResult.segments).Count) { throw 'El montaje no cubre todos los turnos y fotogramas.' }
}
function Invoke-IntegratedPilot {
    $integration=[ordered]@{success=$false;scope='Salida real de Ollama hacia dos voces Piper y MP4 de patrones técnicos. No evalúa fidelidad semántica, actuación ni imágenes de una película.';sourceKind='generated-test-pattern';humanReviewPerformed=$false;reviewMode='automated-fixture-approval';scriptTextPreserved=$false;voiceTimelineVerified=$false;montageSourcesVerified=$false;videoVerified=$false}
    $script:report.integratedPilot=$integration
    $id=$script:pilotProjectId;$original=$script:pilotScript
    if(-not $id -or -not $original) { throw 'Falta la salida real de Ollama para la prueba integrada.' }
    $integration.originalScriptRevision=$original.revision
    $integration.originalScriptSha256=(Get-FileHash -LiteralPath (Join-Path $script:SamplesDirectory 'Duo-0.8.8-piloto-ollama.json') -Algorithm SHA256).Hash.ToLowerInvariant()
    # This isolated fixture approval only unlocks the voice/montage APIs. It is
    # explicitly NOT a human editorial review or an acceptance of the writing.
    $reviewed=Post-Json ('/api/projects/'+$id+'/script/review') @{revision=$original.revision}
    if(($reviewed.segments|ConvertTo-Json -Depth 20 -Compress) -cne ($original.segments|ConvertTo-Json -Depth 20 -Compress)) { throw 'La aprobación técnica alteró el texto real de Ollama.' }
    $integration.scriptTextPreserved=$true;$integration.technicallyApprovedRevision=$reviewed.revision
    $null=Post-Json ('/api/projects/'+$id+'/voice') @{revision=$reviewed.revision;voice=$script:report.cast.gato;cast=$script:report.cast;speed=1;delivery='comedy';overrides=@()}
    $voiceState=Wait-ProjectJob ('/api/projects/'+$id+'/voice') 240
    if($voiceState.stale) { throw 'La voz integrada está desactualizada.' }
    $voice=$voiceState.result;$samples=Assert-PilotNarration $reviewed $voice $script:report.cast
    $name='Duo-0.8.8-piloto-ollama.wav';$audio=Join-Path $script:SamplesDirectory $name
    Invoke-WebRequest -UseBasicParsing -Uri ($script:base+'/api/projects/'+$id+'/voice/audio/'+$voice.runId) -OutFile $audio -TimeoutSec 30|Out-Null
    $integration.audio=Measure-Audio $audio $name $samples
    Record-Output $name 'real-ollama-to-piper-audio'
    $integration.voiceTimelineVerified=$true;$integration.turns=@($voice.segments).Count;$integration.voiceRunId=$voice.runId
    $name='Duo-0.8.8-piloto-ollama-narracion-medida.json'
    [IO.File]::WriteAllText((Join-Path $script:SamplesDirectory $name),($voice|ConvertTo-Json -Depth 20),(New-Object Text.UTF8Encoding($false)))
    Record-Output $name 'real-ollama-to-piper-timeline'
    $name='Duo-0.8.8-piloto-ollama.srt';$subtitles=Join-Path $script:SamplesDirectory $name
    Invoke-WebRequest -UseBasicParsing -Uri ($script:base+'/api/projects/'+$id+'/voice/subtitles') -OutFile $subtitles -TimeoutSec 30|Out-Null
    $srt=[IO.File]::ReadAllText($subtitles)
    if([regex]::Matches($srt,' --> ').Count -ne @($voice.segments).Count) { throw 'Los subtítulos integrados no cubren los turnos.' }
    foreach($turn in $voice.segments) { if(-not $srt.Contains([string]$turn.text)) { throw 'Los subtítulos integrados cambiaron el texto pronunciado.' } }
    Record-Output $name 'real-ollama-to-piper-subtitles'
    $ffmpeg=Join-Path $script:installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'
    $ffprobe=Join-Path $script:installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'
    $source=Join-Path $script:dataDirectory ('projects/'+$id+'/source.mp4')
    & $ffmpeg -v error -nostdin -y -f lavfi -i 'testsrc2=size=320x180:rate=24:duration=90' -an -c:v libx264 -preset veryfast -crf 28 -pix_fmt yuv420p -threads 2 $source
    if($LASTEXITCODE -ne 0) { throw 'No se pudo crear el video técnico de la prueba integrada.' }
    $integration.syntheticSourceSha256=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
    # Repetition is explicit because the tiny fiction provides only a few
    # seconds of cited ranges. It never grants access to the excluded future.
    $plan=Post-Json ('/api/projects/'+$id+'/montage/prepare') @{format='youtube';resolution='720';fit='contain';captions='standard';repetition='allow'}
    Assert-PilotMontage $plan $voice
    $approved=Post-Json ('/api/projects/'+$id+'/montage/review') @{revision=$plan.revision}
    Assert-PilotMontage $approved $voice
    $integration.montageSourcesVerified=$true;$integration.imageRepetitionExplicitlyAllowed=$true
    $null=Post-Json ('/api/projects/'+$id+'/montage/render') @{revision=$approved.revision}
    $rendered=Wait-ProjectJob ('/api/projects/'+$id+'/montage') 240
    if($rendered.stale -or $rendered.resultStale -or $rendered.result.voiceRunId -ne $voice.runId -or $rendered.result.planRevision -ne $approved.revision) { throw 'El video integrado no corresponde a su narración y cortes actuales.' }
    $name='Duo-0.8.8-piloto-ollama-montaje.mp4';$video=Join-Path $script:SamplesDirectory $name
    Invoke-WebRequest -UseBasicParsing -Uri ($script:base+'/api/projects/'+$id+'/montage/video/'+$rendered.result.runId) -OutFile $video -TimeoutSec 30|Out-Null
    $raw=& $ffprobe -v error -show_entries 'format=duration:stream=codec_type,codec_name,width,height,duration,sample_rate,nb_frames' -of json $video
    if($LASTEXITCODE -ne 0) { throw 'FFprobe no pudo medir el video integrado.' }
    $probe=($raw -join "`n")|ConvertFrom-Json;$picture=@($probe.streams|Where-Object {$_.codec_type -eq 'video'});$sound=@($probe.streams|Where-Object {$_.codec_type -eq 'audio'})
    if($picture.Count -ne 1 -or $sound.Count -ne 1 -or $picture[0].codec_name -ne 'h264' -or $picture[0].width -ne 1280 -or $picture[0].height -ne 720 -or [long]$picture[0].nb_frames -ne $approved.totalFrames -or $sound[0].codec_name -ne 'aac' -or [int]$sound[0].sample_rate -ne 48000 -or [Math]::Abs([double]$probe.format.duration-$voice.duration) -gt .08 -or [Math]::Abs([double]$sound[0].duration-$voice.duration) -gt .08 -or (Get-Item -LiteralPath $video).Length -gt 12MB) { throw 'El video integrado no cumple resolución, audio, fotogramas, duración o tamaño.' }
    Record-Output $name 'real-ollama-to-piper-technical-montage'
    $integration.videoVerified=$true;$integration.videoProbe=$probe
    $name='Duo-0.8.8-piloto-ollama-montaje.json'
    [IO.File]::WriteAllText((Join-Path $script:SamplesDirectory $name),(@{scope=$integration.scope;sourceKind=$integration.sourceKind;reviewMode=$integration.reviewMode;humanReviewPerformed=$false;plan=$approved;result=$rendered.result;probe=$probe}|ConvertTo-Json -Depth 20),(New-Object Text.UTF8Encoding($false)))
    Record-Output $name 'real-ollama-to-piper-technical-montage-plan'
    $integration.success=$true
}

function Invoke-StoryPilot {
    $pilot=$script:report.modelPilot;$pilot.status='preparing';$begin=[DateTime]::UtcNow
    try {
        $pilot.preparedComponent='writer-model';$pilot.requestedModel='qwen3:4b';$pilot.runtimeObservations=@()
        $null=Capture-PilotRuntime $pilot 'before-writer-preparation' -Force
        Capture-PilotOutput $pilot $null
        $id=[Guid]::NewGuid().ToString();$null=Seed-Fiction $id
        $source=Get-Api ('/api/projects/'+$id+'/script');$selected=@('block-1:event-1','block-1:event-2')
        $analysis=Get-Content -LiteralPath (Join-Path $script:dataDirectory ('projects/'+$id+'/analysis.json')) -Raw -Encoding UTF8|ConvertFrom-Json
        $pilot.sourceEvents=@($source.sources|Where-Object {$_.id -in $selected}|Select-Object -First 2|ForEach-Object {
            $event=$_;$description=[string]$event.description
            $facts=@($analysis.transcript|Where-Object {$_.id -in @($event.evidence)}|Select-Object -First 8|ForEach-Object {$text=[string]$_.text;@{id=[string]$_.id;text=$text.Substring(0,[Math]::Min(1200,$text.Length));start=$_.start;end=$_.end}})
            [ordered]@{id=[string]$event.id;description=$description.Substring(0,[Math]::Min(1200,$description.Length));evidence=@($event.evidence|Select-Object -First 8);facts=$facts;start=$event.start;end=$event.end}
        })
        if(-not $source.sourceReady -or @($source.sources).Count -ne 3) { throw 'La ficción anotada no ofrece sus tres fuentes esperadas.' }
        $pilot.selectedEventIds=$selected;$pilot.excludedFutureEventId='block-1:event-3'
        $sourceFile=Join-Path $script:SamplesDirectory 'Duo-0.8.8-fuentes-ficcion.json'
        Copy-Item -LiteralPath (Join-Path $script:dataDirectory ('projects/'+$id+'/story.json')) -Destination $sourceFile
        Record-Output 'Duo-0.8.8-fuentes-ficcion.json' 'annotated-fiction-sources'
        $script:report.ollamaDownloadsPerformed=$true
        $null=Post-Json '/api/components/prepare' @{name='writer-model'}
        $until=[DateTime]::UtcNow.AddSeconds(900)
        do {
            $null=Capture-PilotRuntime $pilot 'writer-preparation'
            $components=Get-Api '/api/components' 30
            if($components.job.status -eq 'completed') { break }
            if($components.job.status -in @('failed','cancelled','interrupted')) { throw ([string]$components.job.message) }
            if([DateTime]::UtcNow -ge $until) { throw 'El modelo local no terminó su preparación en quince minutos.' }
            Start-Sleep -Seconds 3
        } while($true)
        $pilot.preparationElapsedMs=[long]([DateTime]::UtcNow-$begin).TotalMilliseconds
        $capabilities=Get-Api '/api/story/capabilities' 45
        $model=[string]$capabilities.recommendedWriterModel
        if(-not $capabilities.ready -or $model -ne 'qwen3:4b' -or $model -notin @($capabilities.models)) { throw 'El motor instalado no detectó qwen3:4b como escritor local recomendado.' }
        $beforeGeneration=Capture-PilotRuntime $pilot 'before-generation' -Force
        $pilot.writerModelOnlyPrepared=$beforeGeneration.legacyStoryModelPresent -eq $false -and @($beforeGeneration.writerModelTags).Count -eq 1
        $pilot.writerModelDigestBefore=[string]@($beforeGeneration.writerModelTags)[0].digest
        $pilot.runtimeMetadataVerified=-not [string]::IsNullOrWhiteSpace([string]$beforeGeneration.ollamaVersion) -and $beforeGeneration.memory.totalPhysicalBytes -gt 0 -and $beforeGeneration.memory.availablePhysicalBytes -gt 0
        if(-not $pilot.writerModelOnlyPrepared -or $pilot.writerModelDigestBefore -notmatch '^[a-f0-9]{64}$' -or -not $pilot.runtimeMetadataVerified) { throw 'No se verificaron el escritor exacto, la ausencia del modelo 3B anterior o los metadatos de memoria y Ollama.' }
        $pilot.model=$model;$pilot.preparationVerified=$true;$pilot.status='generating'
        $generationStarted=[DateTime]::UtcNow
        $null=Post-Json ('/api/projects/'+$id+'/script') @{model=$model;format='youtube';narrationStyle='comedy';narratorMode='duo';humorLevel='bold';targetSeconds=30;wordsPerMinute=160;sourceHash=$source.sourceHash;eventIds=$selected}
        try { $generated=Wait-ProjectJob ('/api/projects/'+$id+'/script') 900 { $null=Capture-PilotRuntime $pilot 'writer-generation' } }
        catch { try { $failedState=Get-Api ('/api/projects/'+$id+'/script');Capture-PilotOutput $pilot $failedState.result;$pilot.terminalJob=$failedState.job } catch { };try { $null=Post-Json ('/api/projects/'+$id+'/script/cancel') @{} } catch { };throw }
        $result=$generated.result
        Capture-PilotOutput $pilot $result
        $afterGeneration=Capture-PilotRuntime $pilot 'after-generation' -Force
        $pilot.writerModelDigestAfter=[string]@($afterGeneration.writerModelTags)[0].digest
        $pilot.writerModelDigestStable=$pilot.writerModelDigestAfter -eq $pilot.writerModelDigestBefore
        if(-not $pilot.writerModelDigestStable -or $afterGeneration.legacyStoryModelPresent -ne $false) { throw 'El escritor cambió durante el piloto o apareció el modelo 3B anterior.' }
        if($generated.stale -or -not $result -or $result.options.narratorMode -ne 'duo' -or @($result.segments).Count -ne 2) { throw 'El piloto no produjo dos párrafos actuales con turnos de dúo.' }
        $speakers=@();$allText=''
        for($index=0;$index -lt 2;$index++) {
            $segment=$result.segments[$index]
            if($segment.eventId -ne $selected[$index] -or @($segment.turns).Count -lt 1) { throw 'El piloto omitió o reordenó un acontecimiento seleccionado.' }
            $allowed=@($source.sources|Where-Object {$_.id -eq $segment.eventId})[0]
            if(@($segment.evidence).Count -ne @($allowed.evidence).Count -or @($segment.evidence|Where-Object {$_ -notin @($allowed.evidence)}).Count -ne 0) { throw 'El piloto incorporó referencias ajenas a su acontecimiento.' }
            if(@($segment.turns|Where-Object {$_.kind -eq 'story'}).Count -lt 1) { throw 'Falta el relato indispensable dentro de los turnos del piloto.' }
            foreach($turn in $segment.turns) {
                if($turn.speaker -notin @('gato','burro') -or [string]::IsNullOrWhiteSpace([string]$turn.text)) { throw 'Un turno generado no tiene personaje o texto válido.' }
                $speakers+=@($turn.speaker);$allText+=' '+[string]$turn.text
            }
        }
        $pilot.knownUnsupportedPhraseAbsent=$allText -notmatch 'Nora se olvid[oó] del horario|Nora (?:tra[ií]a|trajo) algo importante'
        if(-not $pilot.knownUnsupportedPhraseAbsent) { throw 'El piloto repitió una atribución de olvido o importancia que sus fuentes no respaldan.' }
        $rawResult=$result|ConvertTo-Json -Depth 20
        if($rawResult -match 'ZAFIRO_CIERRE_74|fiction-future|block-1:event-3' -or @($speakers|Select-Object -Unique).Count -ne 2) { throw 'El piloto filtró el acontecimiento futuro o no produjo ambos personajes.' }
        $json=Join-Path $script:SamplesDirectory 'Duo-0.8.8-piloto-ollama.json'
        [IO.File]::WriteAllText($json,$rawResult,(New-Object Text.UTF8Encoding($false)))
        Invoke-WebRequest -UseBasicParsing -Uri ($script:base+'/api/projects/'+$id+'/script/text') -OutFile (Join-Path $script:SamplesDirectory 'Duo-0.8.8-piloto-ollama.txt') -TimeoutSec 30|Out-Null
        Record-Output 'Duo-0.8.8-piloto-ollama.json' 'real-ollama-fiction-script'
        Record-Output 'Duo-0.8.8-piloto-ollama.txt' 'real-ollama-fiction-script'
        $deliveryReview=$result.editorial.deliveryReview
        if($null -eq $deliveryReview -or 'issues' -notin @($deliveryReview.PSObject.Properties.Name)) { throw 'El piloto no incluye la revisión editorial de sus turnos.' }
        $pilot.deliveryReviewVerified=$true;$pilot.deliveryReviewIssues=@($deliveryReview.issues)
        $pilot.presenterDirectionsAbsent=@($deliveryReview.issues|Where-Object {$_.code -eq 'presenter_direction'}).Count -eq 0
        $pilot.repeatedSentencesAbsent=@($deliveryReview.issues|Where-Object {$_.code -eq 'repeated_sentence'}).Count -eq 0
        $pilot.commentOrSketchTurns=@($result.segments|ForEach-Object {$_.turns}|Where-Object {$_.kind -in @('comment','sketch')}).Count
        $pilot.commentOrSketchPresent=$pilot.commentOrSketchTurns -gt 0
        if(-not $pilot.presenterDirectionsAbsent -or -not $pilot.repeatedSentencesAbsent) { throw 'El piloto conserva indicaciones habladas de presentadores o frases repetidas tras la revisión editorial.' }
        if(-not $pilot.commentOrSketchPresent) { throw 'El piloto de ficción no incluye ningún comentario o sketch entre los personajes.' }
        $pilot.generationElapsedMs=[long]([DateTime]::UtcNow-$generationStarted).TotalMilliseconds
        $pilot.generatedWords=@($allText.Trim() -split '\s+').Count;$pilot.turns=@($result.segments|ForEach-Object {$_.turns}).Count
        $pilot.sourceIdsVerified=$true;$pilot.excludedFutureSentinelAbsent=$true;$pilot.success=$true;$pilot.status='completed'
        $script:pilotProjectId=$id;$script:pilotScript=$result
        $script:report.realOllamaGenerationVerified=$true
    } catch { $pilot.failureStage=$pilot.status;$pilot.status='failed';$pilot.error=([string]$_.Exception.Message);$null=Capture-PilotRuntime $pilot 'failure' -Force;Capture-PilotFailureLog $pilot;throw }
    finally {
        $lastRuntime=Capture-PilotRuntime $pilot 'pilot-finished' -Force
        if(-not $pilot.writerModelDigestAfter -and @($lastRuntime.writerModelTags).Count -eq 1) { $pilot.writerModelDigestAfter=[string]@($lastRuntime.writerModelTags)[0].digest }
        $pilot.elapsedMs=[long]([DateTime]::UtcNow-$begin).TotalMilliseconds
    }
}

try {
    Check 'Windows x64 y artefactos nativos exactos ya entregados' {
        if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'Esta validación exige un equipo Windows x64 real.' }
        $script:BaseInstaller=(Resolve-Path -LiteralPath $BaseInstaller).Path;$script:RepairInstaller=(Resolve-Path -LiteralPath $RepairInstaller).Path;$script:BaselineInstaller=(Resolve-Path -LiteralPath $BaselineInstaller).Path
        $script:Bundle=(Resolve-Path -LiteralPath $Bundle).Path;$script:PatchInstaller=(Resolve-Path -LiteralPath $PatchInstaller).Path
        $report.baseInstallerSha256=(Get-FileHash -LiteralPath $BaseInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.repairInstallerSha256=(Get-FileHash -LiteralPath $RepairInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.baselineInstallerSha256=(Get-FileHash -LiteralPath $BaselineInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.bundleSha256=(Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.patchInstallerSha256=(Get-FileHash -LiteralPath $PatchInstaller -Algorithm SHA256).Hash.ToLowerInvariant();$report.patchInstallerBytes=(Get-Item -LiteralPath $PatchInstaller).Length
        if($report.baseInstallerSha256 -ne 'a4ecff4b619a114e488f2d86438a5499c5b3387bc4b6da7808a907257b60aadf' -or $report.repairInstallerSha256 -ne 'a083e5f86d7cce61977e3643280080e3669e6a221f4c1b6d76b963d6fe9919d3' -or $report.baselineInstallerSha256 -ne '68f4eaf0d31ba4a5ccbcab5d050b215b719605158cdb34c94d8efbe8746daaf8' -or (Get-Item -LiteralPath $BaselineInstaller).Length -ne 755043) { throw 'Un ejecutable previo no coincide con la entrega verificada.' }
        $metadata=Get-Content -LiteralPath ($PatchInstaller+'.metadata.json') -Raw -Encoding UTF8|ConvertFrom-Json
        if($metadata.kind -ne 'resumen-labs-private-update-exe' -or $metadata.version -ne '0.8.8' -or $metadata.sha256 -ne $report.patchInstallerSha256 -or $metadata.bundleSha256 -ne $report.bundleSha256 -or $metadata.downloadsModels -ne $false) { throw 'El puente no corresponde al paquete firmado 0.8.8 exacto.' }
        $report.bridgeSourceCommit=$metadata.sourceCommit
        if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'El puerto aislado de validación ya está ocupado.' }
    }
    $testRoot=Join-Path ([IO.Path]::GetTempPath()) ('resumen-duo-patch-'+[Guid]::NewGuid().ToString('N'))
    $installDirectory=Join-Path $testRoot 'Installed app with spaces';$dataDirectory=Join-Path $testRoot 'Existing projects with spaces'
    [IO.Directory]::CreateDirectory($dataDirectory)|Out-Null
    if(-not $SamplesDirectory) { $SamplesDirectory=Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($ReportPath))) 'duo-samples' }
    $SamplesDirectory=[IO.Path]::GetFullPath($SamplesDirectory);[IO.Directory]::CreateDirectory($SamplesDirectory)|Out-Null
    $launchScript=Join-Path $installDirectory 'launch.ps1';$runtimePath=Join-Path $dataDirectory ('desktop-runtime-'+$Port+'.json')
    $launchArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+$launchScript+'" -DataDirectory "'+$dataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray'
    Check 'Preparar la aplicación 0.8.3 exacta sin descargar modelos' {
        Run-Exe $BaseInstaller ('/S /D='+$installDirectory) 360000
        $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru;$null=$script:launcher.Handle
        Wait-For { try { return (Health).version -eq '0.8.0' } catch { return $false } } 90 'No inició la aplicación base fijada.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'El lanzador no registró su proceso propio.'
        Run-Exe $RepairInstaller ('/S /PORT='+$Port) 180000
        Wait-For { try { return (Health).version -eq '0.8.2' } catch { return $false } } 90 'No se pudo preparar la base 0.8.2.'
        Run-Exe $BaselineInstaller ('/S /PORT='+$Port) 180000
        Wait-For { try { $health=Health;return $health.ready -eq $true -and $health.version -eq '0.8.3' } catch { return $false } } 90 'No inició la entrega nativa 0.8.3.'
        $report.baselineNativeApplyVerified=$true
    }
    Check 'Pruebas dirigidas de dúo y montaje con FFmpeg instalado' {
        $env:PATH=(Join-Path $installDirectory 'runtimes\ffmpeg\bin')+';'+$originalPath
        Push-Location $sourceDirectory
        try {
            & npm.cmd test -- tests/duo.test.ts tests/duo-script.test.ts tests/duo-voices.test.ts tests/duo-stage.test.ts tests/duo-freeze.test.ts tests/job-publication.test.ts tests/script-publication.test.ts tests/script-io.test.ts tests/duo-sampling.test.ts --maxWorkers=1
            if($LASTEXITCODE -ne 0) { throw 'Fallaron las pruebas dirigidas de turnos, guion, voces o recortes 2D.' }
        } finally { Pop-Location }
        $report.targetedTestsVerified=$true
    }
    Check 'Guardar cuatro checkpoints interrumpidos y correcciones existentes' {
        $script:projectId=[Guid]::NewGuid().ToString();$project=Join-Path $dataDirectory ('projects\'+$projectId);$stamp=[DateTime]::UtcNow.ToString('o')
        Save-Preserved (Join-Path $project 'project.json') (@{id=$projectId;name='Preservación sintética: no es una película';originalName='fixture.mp4';sourceMediaId='source.mp4';duration=7200;resolution=@{width=320;height=180};fps=24;currentStage=3;createdAt=$stamp;updatedAt=$stamp;schemaVersion=1;sizeBytes=1;videoCodec='h264';container='mp4';audioTracks=@()}|ConvertTo-Json -Depth 5)
        Save-Preserved (Join-Path $project 'manual-notes.txt') 'Conservar correcciones manuales y notas del proyecto anterior.'
        Save-Preserved (Join-Path $project 'voice.json') (@{version=1;projectId=$projectId;runId=[Guid]::NewGuid().ToString();scriptRevision=[Guid]::NewGuid().ToString();createdAt=$stamp;options=@{revision=[Guid]::NewGuid().ToString();voice='es_ES-davefx-medium~0';speed=1;overrides=@()};duration=1;segments=@();reused=0}|ConvertTo-Json -Depth 6)
        Save-Preserved (Join-Path $dataDirectory 'models\existing-model-sentinel.bin') 'Bytes sintéticos de conservación, no son un modelo cargable.'
        Save-Preserved (Join-Path $project 'processing-job.json') (@{status='interrupted';phase='dialogue';progress=33;message='Synthetic preservation fixture';blockIndex=5;totalBlocks=12;completedBlocks=4;reusedBlocks=0;updatedAt=$stamp}|ConvertTo-Json)
        foreach($index in 1..4) { Save-Preserved (Join-Path $project ('.processing\patch-preservation\block-'+$index+'.json')) (@{fixture=$true;index=$index;start=($index-1)*600;end=$index*600;status='completed';manual='Conservar bytes exactos de checkpoint'}|ConvertTo-Json) }
        $script:toolHashes=@{}
        foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe','launch.ps1','apply-update.ps1','update-tools.mjs','app\server\python\transcribe.py')) { $script:toolHashes[$relative]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash }
        $script:before=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        $script:beforeServer=Get-Process -Id $before.serverPid -ErrorAction Stop;$null=$script:beforeServer.Handle
        $script:beforeCode=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    }
    Check 'Importación de firma disponible sin aplicar por API' {
        try {
            $imported=Invoke-RestMethod -Uri ($base+'/api/updates/import') -Method Post -ContentType 'application/octet-stream' -InFile $Bundle -TimeoutSec 60
            $report.privateBundleReadyVerified=$imported.job.status -eq 'ready' -and $imported.availableVersion -eq '0.8.8'
            if(-not $report.privateBundleReadyVerified) { $report.privateImportProofError='La importación opcional no marcó el paquete como preparado.' }
        } catch { $report.privateImportProofError='La importación opcional no estuvo disponible; se prueba la actualización nativa por separado.' }
    }
    Check 'Aplicar puente nativo firmado 0.8.8 y reiniciar su motor propio' {
        Run-Exe $PatchInstaller ('/S /PORT='+$Port) 180000
        Wait-For { try { $health=Health;return $health.ready -eq $true -and $health.version -eq '0.8.8' } catch { return $false } } 90 'El parche no reinició la versión 0.8.8.'
        $health=Health;$current=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if($health.app -ne 'Resumen Labs' -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory) -or $current.serverPid -eq $before.serverPid -or -not $beforeServer.WaitForExit(1000) -or (Get-Process -Id $current.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'La actualización no reemplazó su motor o cambió la carpeta de datos.' }
        $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.8' -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -eq $beforeCode) { throw 'No se publicaron el código nuevo y sus metadatos.' }
        $installedHelper=[IO.File]::ReadAllText((Join-Path $installDirectory 'app\server\python\synthesize_voice.py')).Replace("`r`n","`n")
        $sourceHelper=[IO.File]::ReadAllText((Join-Path $sourceDirectory 'server\python\synthesize_voice.py')).Replace("`r`n","`n")
        if($installedHelper -cne $sourceHelper) { throw 'El paquete instalado no incluye el sintetizador actual.' }
        $report.synthesisHelperIncluded=$true;$report.nativeBridgeApplyVerified=$true;$report.updatedVersion=$health.version
    }
    Check 'Conservación exacta de datos, herramientas y transcriptor' {
        Assert-Preserved
        $progress=Get-Api ('/api/projects/'+$projectId+'/processing') 15
        if($progress.job.status -ne 'interrupted' -or $progress.job.completedBlocks -ne 4 -or $progress.job.blockIndex -ne 5) { throw 'Ya no se ofrecen los cuatro bloques y el punto de reanudación guardados.' }
        $report.dataPreserved=$true;$report.transcriberUnchanged=$true;$report.preservedCheckpointFiles=4
    }
    Check 'Preparar dos voces Piper reales y distintas mediante la aplicación' {
        $report.voiceModelDownloadsPerformed=$true
        if(-not (Prepare-Voice 'es_ES-davefx-medium' 420)) { throw 'No se pudo preparar la primera voz Piper real.' }
        if(-not (Prepare-Voice 'es_ES-sharvard-medium' 420)) { throw 'No se pudo preparar la segunda voz Piper real; no se sustituye por la misma voz.' }
        $report.distinctVoicesPrepared=2;$report.cast=@{gato='es_ES-davefx-medium~0';burro='es_ES-sharvard-medium~0'}
        foreach($relative in @('models\small','models\ollama','runtimes\ollama')) { if(Test-Path -LiteralPath (Join-Path $dataDirectory $relative)) { throw 'Se descargó ASR u Ollama antes de solicitar el piloto narrativo.' } }
    }
    $fixtureWriter=Join-Path $testRoot 'seed-duo-fiction.mjs'
    $fixtureCode=@'
import {mkdirSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
const [directory,id,mode]=process.argv.slice(2),folder=path.join(directory,'projects',id),stamp=new Date().toISOString();
const save=(name,value)=>writeFileSync(path.join(folder,name),JSON.stringify(value,null,2)+'\n');
const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
mkdirSync(folder,{recursive:true});
save('project.json',{id,name:'Ficción breve anotada para validar el dúo; no es una película',originalName:'fiction.mp4',sourceMediaId:'source.mp4',duration:90,resolution:{width:320,height:180},fps:24,currentStage:3,createdAt:stamp,updatedAt:stamp,schemaVersion:1,sizeBytes:1,videoCodec:'h264',container:'mp4',audioTracks:[]});
const facts=[['fiction-l1',2,4,'Nora: traigo un paquete.'],['fiction-l2',5,8,'Portero: la oficina está cerrada.'],['fiction-l3',20,23,'Portero: puedo guardar el paquete hasta mañana.'],['fiction-l4',24,26,'Nora: de acuerdo.'],['fiction-future',70,73,'La clave final es ZAFIRO_CIERRE_74.']];
const analysis={schemaVersion:1,projectId:id,createdAt:stamp,options:{dialogue:false,audioIndex:null,language:'es',threshold:.3},shots:[{id:'shot-1',start:0,end:90}],transcript:facts.map(([id,start,end,text])=>({id,start,end,text,words:[],language:'es'})),dialogueStatus:'done'};
save('analysis.json',analysis);
const events=[{description:'Nora dice que trae un paquete y el portero le informa de que la oficina está cerrada.',characters:['Nora','Portero'],evidence:['fiction-l1','fiction-l2'],uncertain:false,start:2,end:8},{description:'El portero ofrece guardar el paquete hasta mañana y Nora acepta.',characters:['Nora','Portero'],evidence:['fiction-l3','fiction-l4'],uncertain:false,start:20,end:26},{description:'Al final se revela la clave ZAFIRO_CIERRE_74.',characters:[],evidence:['fiction-future'],uncertain:false,start:70,end:73}];
const story={version:1,projectId:id,sourceHash:hash(analysis),model:'manual-fiction-evidence',createdAt:stamp,mode:'dialogue',blocks:[{id:'block-1',start:0,end:90,shotIds:['shot-1'],events,questions:[],status:'analyzed'}]};
save('story.json',story);
if(mode==='script'){
 const groups=[[{id:'turn-1',speaker:'gato',kind:'story',intent:'confident',action:'talk',text:'Nora llega con un paquete, pero el portero le avisa que la oficina está cerrada.'},{id:'turn-2',speaker:'burro',kind:'comment',intent:'sarcastic',action:'shrug',text:'Una puerta cerrada: el recibimiento viene sin gastos de conversación.'}],[{id:'turn-3',speaker:'gato',kind:'story',intent:'tender',action:'talk',text:'El portero ofrece guardar el paquete hasta mañana y Nora acepta.'},{id:'turn-4',speaker:'burro',kind:'comment',intent:'excited',action:'gesture',text:'El paquete consigue alojamiento. A ver si mañana también le dan desayuno.'}]];
 const sourceHash=hash(story),revision=randomUUID();
 save('script.json',{version:1,projectId:id,revision,sourceHash,options:{model:'manual-fiction-evidence',format:'youtube',narrationStyle:'comedy',narratorMode:'duo',humorLevel:'bold',targetSeconds:30,wordsPerMinute:160,sourceHash,eventIds:['block-1:event-1','block-1:event-2']},createdAt:stamp,reviewedAt:null,segments:groups.map((turns,i)=>({id:'block-1:event-'+(i+1),eventId:'block-1:event-'+(i+1),text:turns.map(t=>t.text).join(' '),start:events[i].start,end:events[i].end,evidence:events[i].evidence,edited:true,turns}))});
}
console.log(JSON.stringify({projectId:id,fiction:true,sourceHash:hash(story),selectedEvents:2,excludedFutureEvents:1}));
'@
    [IO.File]::WriteAllText($fixtureWriter,$fixtureCode,(New-Object Text.UTF8Encoding($false)))
    Check 'Sintetizar y medir cuatro turnos reales de ficción anotada' {
        $script:duoId=[Guid]::NewGuid().ToString();$null=Seed-Fiction $duoId -WithScript
        $scriptState=Get-Api ('/api/projects/'+$duoId+'/script')
        if(-not $scriptState.sourceReady -or $scriptState.stale -or @($scriptState.result.segments).Count -ne 2) { throw 'El guion manual de ficción no coincide con sus fuentes.' }
        $reviewed=Post-Json ('/api/projects/'+$duoId+'/script/review') @{revision=$scriptState.result.revision}
        $script:voiceOptions=@{revision=$reviewed.revision;voice=$report.cast.gato;cast=$report.cast;speed=1;delivery='comedy';overrides=@()}
        $null=Post-Json ('/api/projects/'+$duoId+'/voice') $voiceOptions
        $voiceState=Wait-ProjectJob ('/api/projects/'+$duoId+'/voice') 240
        $script:duoResult=$voiceState.result;$result=$script:duoResult
        if($voiceState.stale -or @($result.segments).Count -ne 4 -or $result.duration -le 0 -or $result.duration -gt 90) { throw 'La narración no contiene los cuatro turnos actuales esperados.' }
        $expectedUnits=@($reviewed.segments|ForEach-Object {$_.turns});$totalSamples=[long]0
        for($index=0;$index -lt 4;$index++) {
            $segment=$result.segments[$index];$turn=$expectedUnits[$index]
            if($segment.speaker -ne $turn.speaker -or $segment.voice -ne $report.cast[$turn.speaker] -or $segment.text -cne $turn.text -or $segment.samples -le 0 -or [Math]::Abs($segment.start-([double]$totalSamples/48000)) -gt 0.000001) { throw 'Un turno no usa su texto, voz o inicio medido correcto.' }
            $totalSamples+=[long]$segment.samples
            if([Math]::Abs($segment.end-([double]$totalSamples/48000)) -gt 0.000001) { throw 'La línea de tiempo acumula una discontinuidad entre turnos.' }
        }
        if([Math]::Abs($result.duration-([double]$totalSamples/48000)) -gt 0.000001) { throw 'La duración total no coincide con las muestras de todos los turnos.' }
        $audio=Join-Path $SamplesDirectory 'Duo-0.8.8-ficcion.wav'
        Invoke-WebRequest -UseBasicParsing -Uri ($base+'/api/projects/'+$duoId+'/voice/audio/'+$result.runId) -OutFile $audio -TimeoutSec 30|Out-Null
        $report.samples+=@(Measure-Audio $audio 'Duo-0.8.8-ficcion.wav' $totalSamples)
        Record-Output 'Duo-0.8.8-ficcion.wav' 'real-piper-duo-fiction-audio'
        $ffmpeg=Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'
        for($index=0;$index -lt 2;$index++) {
            $segment=$result.segments[$index];$name=$(if($index -eq 0){'Duo-0.8.8-gato.wav'}else{'Duo-0.8.8-burro.wav'});$file=Join-Path $SamplesDirectory $name
            $filter='atrim=start_sample='+[long][Math]::Round($segment.start*48000)+':end_sample='+[long][Math]::Round($segment.end*48000)+',asetpts=PTS-STARTPTS'
            & $ffmpeg -v error -nostdin -y -i $audio -af $filter -c:a pcm_s16le $file
            if($LASTEXITCODE -ne 0) { throw 'No se pudo extraer el turno medido de cada voz.' }
            $sample=Measure-Audio $file $name ([long]$segment.samples) 45;$sample.voice=$segment.voice;$sample.speaker=$segment.speaker;$sample.text=$segment.text
            $report.samples+=@($sample);Record-Output $name 'real-piper-speaker-turn'
        }
        if($report.samples[1].sha256 -eq $report.samples[2].sha256) { throw 'Los dos personajes produjeron el mismo artefacto de audio.' }
        Invoke-WebRequest -UseBasicParsing -Uri ($base+'/api/projects/'+$duoId+'/voice/subtitles') -OutFile (Join-Path $SamplesDirectory 'Duo-0.8.8-ficcion.srt') -TimeoutSec 30|Out-Null
        $srt=[IO.File]::ReadAllText((Join-Path $SamplesDirectory 'Duo-0.8.8-ficcion.srt'))
        if([regex]::Matches($srt,' --> ').Count -ne 4 -or $srt -match 'speaker|sarcastic|shrug|Gato con Botas:|Burro:') { throw 'Los subtítulos incluyen etiquetas de producción o no corresponden a cuatro turnos.' }
        Record-Output 'Duo-0.8.8-ficcion.srt' 'measured-duo-subtitles'
        [IO.File]::WriteAllText((Join-Path $SamplesDirectory 'Duo-0.8.8-narracion-medida.json'),($result|ConvertTo-Json -Depth 16),(New-Object Text.UTF8Encoding($false)))
        Record-Output 'Duo-0.8.8-narracion-medida.json' 'measured-duo-timeline'
        $report.duoTimelineVerified=$true;$report.voiceSynthesisVerified=$true;$report.synthesisFixture='Guion manual de ficción anotada, no generado por Ollama ni extraído de una película.'
    }
    Check 'Reutilizar los cuatro turnos reales desde la caché' {
        $null=Post-Json ('/api/projects/'+$duoId+'/voice') $voiceOptions
        $cached=Wait-ProjectJob ('/api/projects/'+$duoId+'/voice') 90
        if($cached.result.reused -ne 4 -or $cached.result.duration -ne $script:duoResult.duration -or @($cached.result.segments).Count -ne 4) { throw 'La segunda ejecución no reutilizó exactamente los cuatro turnos.' }
        $again=Join-Path $testRoot 'duo-reused.wav'
        Invoke-WebRequest -UseBasicParsing -Uri ($base+'/api/projects/'+$duoId+'/voice/audio/'+$cached.result.runId) -OutFile $again -TimeoutSec 30|Out-Null
        if((Get-FileHash -LiteralPath $again -Algorithm SHA256).Hash.ToLowerInvariant() -ne $report.samples[0].sha256) { throw 'La narración reutilizada no conserva las muestras originales.' }
        $report.duoCacheReuseVerified=$true
    }
    if($RunStoryModelPilot) {
        Check 'Piloto real Ollama con dos acontecimientos de ficción y exclusión del futuro' { Invoke-StoryPilot }
        Check 'Guion real Ollama hacia Piper y montaje técnico medido' { Invoke-IntegratedPilot }
    }
    Check 'Comprobación final de conservación sin modelo ASR' {
        Assert-Preserved
        if(Test-Path -LiteralPath (Join-Path $dataDirectory 'models\small')) { throw 'Se descargó un modelo ASR fuera del alcance de esta validación.' }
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
            if($duoId) { try { $null=Post-Json ('/api/projects/'+$duoId+'/voice/cancel') @{} 10 } catch { } }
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
