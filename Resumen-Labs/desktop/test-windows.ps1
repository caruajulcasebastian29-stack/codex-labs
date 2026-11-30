[CmdletBinding()]
param(
    [string]$Installer = (Join-Path $PSScriptRoot 'dist\ResumenLabs-Instalar.exe'),
    [string]$ReportPath = (Join-Path $PSScriptRoot 'dist\validacion-windows.json'),
    [int]$Port = 3719,
    [switch]$ScriptDriven,
    [switch]$CutsOnly,
    [switch]$PreparePythonPackages,
    [switch]$PrepareMainComponents,
    [switch]$KeepTestDirectory
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$started = [DateTime]::UtcNow
$checks = New-Object 'System.Collections.Generic.List[object]'
$report = [ordered]@{
    schemaVersion = 1
    kind = 'windows-installer-automated-smoke-test'
    startedAt = $started.ToString('o')
    success = $false
    windowsExecutionVerified = $false
    freshWindowsPrerequisitesVerified = $false
    pythonPackagesVerified = $false
    componentsPreparedVerified = $false
    realModelLoadingVerified = $false
    realDialogueCitationsVerified = $false
    voiceSynthesisVerified = $false
    referenceStagesVerified = $false
    realWebUpdateVerified = $false
    updateRollbackVerified = $false
    webProtocolRegistrationVerified = $false
    customPowerShellModulePathVerified = $false
    backgroundInstallerShutdownVerified = $false
    unrelatedProcessIsolationVerified = $false
    desktopInteractionVerified = $false
    realModelsVerified = $false
    narrativeQualityVerified = $false
    scope = 'Real Windows worker: silent installation, isolated launch, local HTTP requests, FFmpeg export, single instance and uninstall. Optional switches verify native AI packages, prepare/load real main models and check actual model citations on synthetic dialogue. The worker may have Microsoft runtime prerequisites. No clean-PC, interactive desktop, movie-quality or SmartScreen evaluation.'
    checks = @()
}
$testRoot = $null
$defaultSentinelDirectory = $null
$launcherProcess = $null
$ownedListenerId = $null
$ownedListenerStartedAt = $null
$installedNodePath = $null
$installerFile = $null
$currentStep = 'initialization'

function Publish-Ci-Progress([string]$Phase) {
    if ($env:RESUMEN_CI_PROGRESS -ne '1' -or $env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_REPOSITORY -ne 'caruajulcasebastian29-stack/codex-labs') { return }
    try {
        $root = [IO.Path]::GetFullPath($env:GITHUB_WORKSPACE)
        $file = Join-Path $root 'entregas/estado-instalador-windows.json'
        $state = @{status='running'; phase=$Phase; sourceCommit=$env:GITHUB_SHA; checkedAt=[DateTime]::UtcNow.ToString('o'); workflowUrl="https://github.com/$env:GITHUB_REPOSITORY/actions/runs/$env:GITHUB_RUN_ID"}
        [IO.File]::WriteAllText($file, ($state | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        git -C $root add -- entregas/estado-instalador-windows.json
        if ($LASTEXITCODE -ne 0) { throw 'Could not stage validation progress.' }
        git -C $root -c user.name='Resumen Labs CI' -c user.email='resumen-labs-ci@users.noreply.github.com' commit -m 'Record native validation progress [skip ci]'
        if ($LASTEXITCODE -ne 0) { throw 'Could not record validation progress.' }
        git -C $root push origin "HEAD:refs/heads/$env:GITHUB_REF_NAME"
        if ($LASTEXITCODE -ne 0) { throw 'Could not publish validation progress.' }
    } catch {
        Write-Host ('Progress publication was unavailable; validation continues: ' + $_.Exception.Message)
    }
}

function Invoke-Check([string]$Name, [scriptblock]$Action) {
    $script:currentStep = $Name
    $begin = [DateTime]::UtcNow
    Write-Host ('Checking: ' + $Name)
    try {
        & $Action
        Write-Host ('Passed: ' + $Name)
        $script:checks.Add([ordered]@{name = $Name; status = 'passed'; elapsedMs = [int]([DateTime]::UtcNow - $begin).TotalMilliseconds})
        if ($Name -eq 'Real local vision distinguishes narration content from unrelated scenes and author credits') { Publish-Ci-Progress 'semantic-content-passed' }
        if ($Name -eq 'Installed app studies movie images and exports the narrated scene while preserving real speech') { Publish-Ci-Progress 'installed-semantic-export-passed' }
        if ($Name -eq 'Installed app plans trailer images before returning to ordinary two-presenter dialogue') { Publish-Ci-Progress 'installed-trailer-dialogue-export-passed' }
    } catch {
        $script:checks.Add([ordered]@{name = $Name; status = 'failed'; elapsedMs = [int]([DateTime]::UtcNow - $begin).TotalMilliseconds})
        throw
    }
}

function Wait-For([scriptblock]$Condition, [int]$Seconds, [string]$Message) {
    $until = [DateTime]::UtcNow.AddSeconds($Seconds)
    do {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $until)
    throw $Message
}

function Invoke-WithCustomModulePath([scriptblock]$Action) {
    # Native applications and PowerShell 7 wrappers can pass a PSModulePath that
    # does not contain Windows PowerShell's system modules. Do not fix the child
    # environment for the installer: verify that each production script imports
    # its own trusted built-ins. Restore the pwsh test harness immediately after
    # process creation; the child retains its inherited environment snapshot.
    $modulePath = Join-Path $script:testRoot 'Custom PowerShell modules'
    [IO.Directory]::CreateDirectory($modulePath) | Out-Null
    Get-Command Start-Process -CommandType Cmdlet -ErrorAction Stop | Out-Null
    $previous = [Environment]::GetEnvironmentVariable('PSModulePath', 'Process')
    try {
        [Environment]::SetEnvironmentVariable('PSModulePath', $modulePath, 'Process')
        & $Action
    } finally {
        [Environment]::SetEnvironmentVariable('PSModulePath', $previous, 'Process')
    }
}

function Run-Installer([string]$Destination) {
    # /D must be the final NSIS argument. NSIS consumes the rest, including spaces.
    $process = Invoke-WithCustomModulePath { Start-Process -FilePath $script:installerFile -ArgumentList ("/S /D=$Destination") -PassThru }
    if (-not $process.WaitForExit(600000)) {
        & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
        throw 'The installer exceeded ten minutes.'
    }
    if ($process.ExitCode -ne 0) { throw "The installer returned exit code $($process.ExitCode)." }
}

function Stop-OwnedLauncher {
    # Only the process tree started by this test can be terminated here.
    if ($null -ne $script:launcherProcess) {
        try {
            $script:launcherProcess.Refresh()
            if (-not $script:launcherProcess.HasExited) {
                & taskkill.exe /PID $script:launcherProcess.Id /T /F 2>$null | Out-Null
            }
        } catch { }
    }
    if ($null -ne $script:ownedListenerId) {
        $process = Get-Process -Id $script:ownedListenerId -ErrorAction SilentlyContinue
        if ($null -ne $process -and $process.Path -eq $script:installedNodePath -and $process.StartTime.ToUniversalTime().ToString('o') -eq $script:ownedListenerStartedAt) {
            Stop-Process -Id $process.Id -Force -ErrorAction SilentlyContinue
        }
    }
    $script:launcherProcess = $null
}

function Run-PrivatePython([string]$Arguments, [string]$LogName, [int]$TimeoutMs, [string]$InputPath = '') {
    $output = Join-Path $script:testRoot ($LogName + '.stdout.log')
    $errorOutput = Join-Path $script:testRoot ($LogName + '.stderr.log')
    $startOptions = @{FilePath = $script:privatePythonPath; ArgumentList = $Arguments; WindowStyle = 'Hidden'; RedirectStandardOutput = $output; RedirectStandardError = $errorOutput; PassThru = $true}
    if ($InputPath) { $startOptions.RedirectStandardInput = $InputPath }
    $process = Start-Process @startOptions
    if (-not $process.WaitForExit($TimeoutMs)) {
        & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
        throw 'The private Python dependency verification timed out.'
    }
    if ($process.ExitCode -ne 0) {
        $detail = (Get-Content -LiteralPath $errorOutput -Tail 8 -ErrorAction SilentlyContinue) -join ' '
        throw ('The private Python dependency verification failed. ' + $detail)
    }
}

function Wait-ComponentJob([int]$Seconds) {
    $until = [DateTime]::UtcNow.AddSeconds($Seconds)
    $previousPhase = ''
    do {
        $state = Invoke-RestMethod -Uri ($script:baseUrl + '/api/components') -TimeoutSec 60
        if ($state.job.status -ne 'running') { return $state }
        if ($state.job.phase -ne $previousPhase) {
            Write-Host ('Preparing components: ' + $state.job.phase)
            $previousPhase = $state.job.phase
        }
        Start-Sleep -Seconds 3
    } while ([DateTime]::UtcNow -lt $until)
    throw 'The application component preparation did not finish within the validation time limit.'
}

function Get-ModelFailureDiagnostics {
    # Only bounded local metadata and the application's own model-engine log.
    # Never collect request bodies, headers, arbitrary process command lines or
    # environment dumps from the Windows worker.
    $details=[ordered]@{checkedAt=[DateTime]::UtcNow.ToString('o')}
    try {
        $memory=Get-CimInstance Win32_OperatingSystem -OperationTimeoutSec 5 -ErrorAction Stop
        $details.memory=@{totalPhysicalBytes=[long]$memory.TotalVisibleMemorySize*1KB;freePhysicalBytes=[long]$memory.FreePhysicalMemory*1KB;totalVirtualBytes=[long]$memory.TotalVirtualMemorySize*1KB;freeVirtualBytes=[long]$memory.FreeVirtualMemory*1KB}
    } catch { $details.memoryUnavailable=$true }
    foreach($endpoint in @('version','ps')) {
        try {
            $metadata=Invoke-RestMethod -UseBasicParsing -Uri ('http://127.0.0.1:11434/api/'+$endpoint) -TimeoutSec 5 -ErrorAction Stop
            if($endpoint -eq 'version') { $details.ollamaVersion=([string]$metadata.version).Substring(0,[Math]::Min(100,([string]$metadata.version).Length)) }
            else { $details.ollamaModels=@($metadata.models | Select-Object -First 16 | Select-Object name,digest,size,size_vram,context_length) }
        } catch { $details[$endpoint+'Unavailable']=$true }
    }
    try {
        $ownedPath=Join-Path $script:dataDirectory 'runtimes\ollama\ollama.exe'
        $details.ownedOllamaProcesses=@(Get-CimInstance Win32_Process -Filter "Name = 'ollama.exe'" -OperationTimeoutSec 5 -ErrorAction Stop | Where-Object {$_.ExecutablePath -eq $ownedPath} | Select-Object ProcessId,WorkingSetSize,PeakWorkingSetSize)
        $log=Join-Path $script:dataDirectory 'logs\ollama-error.log'
        if(Test-Path -LiteralPath $log -PathType Leaf) {
            $lines=@(Get-Content -LiteralPath $log -Tail 40 -ErrorAction Stop | Where-Object {$_ -notmatch '(?i)env=|authorization|password|token|api[_ -]?key|https?_proxy'})
            $tail=[regex]::Replace(($lines -join "`n"),'https?://\S+','[remote URL]')
            $details.ownedOllamaErrorTail=$tail.Substring([Math]::Max(0,$tail.Length-8000))
        }
    } catch { $details.ownedOllamaDiagnosticsUnavailable=$true }
    return $details
}

try {
    Invoke-Check 'Windows x64 prerequisite' {
        if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) {
            throw 'This validation must execute on a real 64-bit Windows worker.'
        }
        $script:installerFile = (Resolve-Path -LiteralPath $Installer).Path
        $item = Get-Item -LiteralPath $script:installerFile
        if ($item.Length -lt 100000 -or $item.Length -gt 8MB) { throw 'The output is not the expected small bootstrap installer.' }
        $report.installerBytes = $item.Length
        $report.installerSha256 = (Get-FileHash -LiteralPath $script:installerFile -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.authenticodeStatus = [string](Get-AuthenticodeSignature -LiteralPath $script:installerFile).Status
        $report.os = [Environment]::OSVersion.VersionString
    }

    $testRoot = Join-Path ([IO.Path]::GetTempPath()) ('resumen-windows-test-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $testRoot | Out-Null
    $installDirectory = Join-Path $testRoot 'Install path with spaces'
    $dataDirectory = Join-Path $testRoot 'Projects outside installation'
    New-Item -ItemType Directory -Path $dataDirectory | Out-Null
    $sentinel = Join-Path $dataDirectory 'manual-project-material.txt'
    [IO.File]::WriteAllText($sentinel, 'Existing project material must survive installation and uninstall.')
    $defaultSentinelDirectory = Join-Path ([Environment]::GetFolderPath('ApplicationData')) ('ResumenLabs\projects\.ci-preservation-' + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $defaultSentinelDirectory -Force | Out-Null
    $defaultSentinel = Join-Path $defaultSentinelDirectory 'keep.txt'
    [IO.File]::WriteAllText($defaultSentinel, 'Keep projects in the default data directory.')

    Invoke-Check 'Silent per-user install with spaces and a custom inherited PowerShell module path' { Run-Installer $installDirectory }
    $metadataPath = Join-Path $installDirectory 'installation.json'
    $script:installedNodePath = Join-Path $installDirectory 'runtimes\node\node.exe'
    $launchScript = Join-Path $installDirectory 'launch.ps1'
    Invoke-Check 'Installed payload and private video runtimes' {
        foreach ($file in @($metadataPath, $script:installedNodePath, $launchScript, (Join-Path $installDirectory 'app\server\src\main.mjs'), (Join-Path $installDirectory 'app\dist\index.html'), (Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'), (Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'))) {
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing installed component: $file" }
        }
        $metadata = Get-Content -LiteralPath $metadataPath -Raw | ConvertFrom-Json
        if ($metadata.schemaVersion -ne 1 -or $metadata.appId -ne 'resumen-labs-local-v1' -or $metadata.launcherProtocol -ne 2) { throw 'The installation metadata identity or updater protocol is invalid.' }
        foreach($resource in @('apply-update.ps1','update-tools.mjs')) { if(-not (Test-Path -LiteralPath (Join-Path $installDirectory $resource) -PathType Leaf)) { throw ('Missing installed updater resource: '+$resource) } }
        $visualCpp = $metadata.prerequisites.visualCpp
        if ($null -eq $visualCpp -or $visualCpp.installedThisRun -isnot [bool] -or [version]$visualCpp.detectedVersion -lt [version]$visualCpp.minimumVersion) { throw 'The Microsoft runtime prerequisite was not confirmed.' }
        $registry = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
        $installedVisualCpp = $null
        try {
            $installedVisualCpp = $registry.OpenSubKey('SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64')
            if ($null -eq $installedVisualCpp -or $installedVisualCpp.GetValue('Installed', 0) -ne 1 -or [version](([string]$installedVisualCpp.GetValue('Version', '')).TrimStart('v', 'V')) -lt [version]$visualCpp.minimumVersion) { throw 'The Microsoft runtime prerequisite is not present in Windows.' }
        } finally { if ($installedVisualCpp) { $installedVisualCpp.Dispose() }; $registry.Dispose() }
        $report.visualCppPrerequisite = @{minimumVersion = $visualCpp.minimumVersion; detectedVersion = $visualCpp.detectedVersion; installedThisRun = $visualCpp.installedThisRun}
        & $script:installedNodePath --version
        if ($LASTEXITCODE -ne 0) { throw 'The private Node runtime did not execute.' }
    }

    Invoke-Check 'Web launch protocol is registered to a fixed local command' {
        $protocol='Registry::HKEY_CURRENT_USER\Software\Classes\resumenlabs'
        $properties=Get-ItemProperty -LiteralPath $protocol
        $command=(Get-Item -LiteralPath ($protocol+'\shell\open\command')).GetValue('')
        $expectedCommand='"'+(Join-Path $env:WINDIR 'System32\WindowsPowerShell\v1.0\powershell.exe')+'" -NoLogo -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$launchScript+'"'
        if($properties.InstallLocation -ne $installDirectory -or $properties.AppId -ne 'resumen-labs-local-v1' -or -not [String]::Equals($command,$expectedCommand,[StringComparison]::OrdinalIgnoreCase)) { throw 'The web protocol does not use the exact fixed installed local launcher.' }
        $report.webProtocolRegistrationVerified=$true
    }

    $desktopShortcut = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Resumen Labs.lnk'
    $startMenuDirectory = Join-Path ([Environment]::GetFolderPath('Programs')) 'Resumen Labs'
    Invoke-Check 'Desktop and Start Menu shortcuts' {
        foreach ($file in @($desktopShortcut, (Join-Path $startMenuDirectory 'Resumen Labs.lnk'))) {
            if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing shortcut: $file" }
            $shell = New-Object -ComObject WScript.Shell
            $shortcut = $shell.CreateShortcut($file)
            if ([IO.Path]::GetFileName($shortcut.TargetPath) -ne 'powershell.exe' -or -not $shortcut.Arguments.Contains($launchScript)) { throw 'A shortcut does not launch the installed application.' }
        }
    }

    $baseUrl = "http://127.0.0.1:$Port"
    $launchArguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + $launchScript + '" -DataDirectory "' + $dataDirectory + '" -Port ' + $Port + ' -NoBrowser -NoTray'
    Invoke-Check 'Launch without an external Node installation or terminal commands' {
        if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The isolated test port is already in use.' }
        $script:launcherProcess = Invoke-WithCustomModulePath { Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru }
        Wait-For {
            try { return (Invoke-WebRequest -UseBasicParsing -Uri ($baseUrl + '/api/health') -TimeoutSec 2).StatusCode -eq 200 } catch { return $false }
        } 90 'The installed application did not start its local API.'
        $listener = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
        if ($listener.Count -ne 1) { throw 'Expected one local engine listener.' }
        $script:ownedListenerId = $listener[0].OwningProcess
        $nodeProcess = Get-Process -Id $script:ownedListenerId
        if ($nodeProcess.Path -ne $script:installedNodePath) { throw 'The engine did not use the privately installed Node runtime.' }
        $script:ownedListenerStartedAt = $nodeProcess.StartTime.ToUniversalTime().ToString('o')
    }

    Invoke-Check 'Compiled page, JavaScript asset and actual engine health' {
        $page = Invoke-WebRequest -UseBasicParsing -Uri ($baseUrl + '/') -TimeoutSec 10
        $assetMatch = [regex]::Match([string]$page.Content, 'src="(/assets/[^"?]+\.js)"')
        if ($page.StatusCode -ne 200 -or -not $assetMatch.Success) { throw 'The installed interface or its asset reference is missing.' }
        $asset = Invoke-WebRequest -UseBasicParsing -Uri ($baseUrl + $assetMatch.Groups[1].Value) -TimeoutSec 10
        if ($asset.StatusCode -ne 200 -or $asset.Headers['Content-Type'] -notmatch '(javascript|ecmascript)' -or $asset.Content.Length -lt 100) { throw 'The compiled interface JavaScript is missing.' }
        $health = Invoke-RestMethod -Uri ($baseUrl + '/api/health') -TimeoutSec 15
        if ($health.app -ne 'Resumen Labs' -or -not $health.ready -or -not $health.checks.ffmpeg.ok -or -not $health.checks.ffprobe.ok -or -not $health.checks.storage.ok) { throw 'Installed video tools or storage failed their real health checks.' }
        if ([IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory)) { throw 'The launcher ignored the isolated data directory.' }
        if ([IO.Path]::GetFullPath($health.settings.ffmpegPath) -ne (Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe') -or [IO.Path]::GetFullPath($health.settings.ffprobePath) -ne (Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe')) { throw 'The application used system video tools instead of its private installation.' }
        $expectedVersion = (Get-Content (Join-Path $PSScriptRoot '..\package.json') -Raw | ConvertFrom-Json).version
        if ($health.version -ne $expectedVersion) { throw 'The running application differs from the installer source version.' }
        $report.installedApplicationVersion = $health.version
        $report.videoToolVersions = @{ffmpeg = $health.checks.ffmpeg.version; ffprobe = $health.checks.ffprobe.version}
    }

    Invoke-Check 'Shutdown rejects requests without the private launcher authorization' {
        foreach ($headers in @(@{}, @{'x-resumen-launch-token' = ('0' * 64)})) {
            try {
                Invoke-RestMethod -Uri ($baseUrl + '/api/system/shutdown') -Method Post -ContentType 'application/json' -Body '{}' -Headers $headers -TimeoutSec 10 | Out-Null
                throw 'The engine accepted an unauthorized shutdown request.'
            } catch {
                if ($null -eq $_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 403) { throw }
            }
        }
        $runtimePath = Join-Path $dataDirectory ('desktop-runtime-' + $Port + '.json')
        Wait-For { return Test-Path -LiteralPath $runtimePath -PathType Leaf } 5 'The launcher did not record ownership of its engine.'
        $runtimeRecord = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
        if ($runtimeRecord.PSObject.Properties.Name -match '(token|nonce)') { throw 'The launcher persisted private shutdown authorization.' }
        if ((Invoke-RestMethod -Uri ($baseUrl + '/api/health') -TimeoutSec 10).app -ne 'Resumen Labs') { throw 'Unauthorized requests stopped the engine.' }
    }

    Invoke-Check 'Preparation API distinguishes missing models from prepared components' {
        $components = Invoke-RestMethod -Uri ($baseUrl + '/api/components') -TimeoutSec 60
        $expected = @('python', 'whisper', 'voice', 'ollama', 'story-model', 'writer-model', 'vision-model', 'script-matcher')
        if (-not $components.supported -or $components.job.status -ne 'idle' -or @($components.items).Count -ne $expected.Count) { throw ('The installed Windows preparation interface differs from its contract: supported={0}; job={1}; expected={2}; actual={3}.' -f $components.supported, $components.job.status, ($expected -join ','), (($components.items | ForEach-Object { $_.id }) -join ',')) }
        foreach ($id in $expected) {
            $component = @($components.items | Where-Object { $_.id -eq $id })
            if ($component.Count -ne 1 -or $component[0].ready -isnot [bool]) { throw 'The preparation interface is missing a component or its actual detection state.' }
        }
        $report.preparationComponents = @($components.items | ForEach-Object { @{id = $_.id; ready = $_.ready} })
    }

    Invoke-Check 'Installed launcher recovers only its own failed engine and respects controlled shutdown' {
        # Copy the installed launcher into disposable fixture installations.
        # Their private Node serves only health/shutdown: no models or real jobs.
        $sourceRoot = Split-Path $PSScriptRoot -Parent
        $testFile = Join-Path $sourceRoot 'tests\launcher-recovery.test.ts'
        $runner = Join-Path $sourceRoot 'node_modules\vitest\vitest.mjs'
        $out = Join-Path $testRoot 'launcher-recovery.log'
        $err = Join-Path $testRoot 'launcher-recovery.stderr.log'
        $resultPath = Join-Path $testRoot 'launcher-recovery.json'
        $previousLauncher = $env:RESUMEN_LAUNCHER_TEST_PATH
        try {
            $env:RESUMEN_LAUNCHER_TEST_PATH = $launchScript
            $arguments = '"' + $runner + '" run "' + $testFile + '" --reporter=json --outputFile="' + $resultPath + '"'
            $process = Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
            if (-not $process.WaitForExit(180000)) {
                & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
                throw 'The owned launcher recovery fixtures exceeded their time limit.'
            }
            if ($process.ExitCode -ne 0) { throw ('Launcher recovery validation failed. ' + (Get-Content -LiteralPath $err -Raw -ErrorAction SilentlyContinue) + ' ' + (Get-Content -LiteralPath $out -Raw -ErrorAction SilentlyContinue)) }
            $result = Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
            if ($result.success -ne $true -or $result.numPassedTests -ne 6 -or $result.numPendingTests -ne 0) { throw 'All six native recovery fixtures must execute and pass.' }
            $report.launcherRecovery = @{success=$true; passedTests=$result.numPassedTests; scope='Installed launcher with six isolated real Node fixtures: tray requested, NoTray, nonzero recovery, retained settings/logs/data, exit zero, controlled nonzero shutdown, stop during backoff, failing replacement startup and maximum three retries. No models or heavy jobs are run or resumed.'}
        } finally { $env:RESUMEN_LAUNCHER_TEST_PATH = $previousLauncher }
    }

    Invoke-Check 'Real one-second FFmpeg video-and-audio export diagnostic' {
        $diagnostics = Invoke-RestMethod -Uri ($baseUrl + '/api/diagnostics') -TimeoutSec 90
        $video = @($diagnostics.items | Where-Object { $_.id -eq 'video' })
        if ($video.Count -ne 1 -or $video[0].status -ne 'verified') { throw 'The real video-and-audio export diagnostic failed.' }
        if ($diagnostics.fullWorkflowVerified -ne $false) { throw 'A short diagnostic must not claim a verified full movie workflow.' }
        $report.diagnostics = @($diagnostics.items | ForEach-Object { @{id = $_.id; status = $_.status; detail = $_.detail} })
    }

    if ($ScriptDriven) {
        $report.productMode='script-driven'
        $report.scope += ' Script-first editing: real SigLIP retrieval and independent Qwen/NLI checks, silent movie cuts, real Piper narration and preliminary union. No full-film comprehension or fine synchronization claim.'
        Invoke-Check 'Prepare local script retrieval, visual verification and Spanish voice' {
            Invoke-RestMethod -Uri ($baseUrl+'/api/components/prepare') -Method Post -ContentType 'application/json' -Body '{"name":"script-matcher"}' -TimeoutSec 30|Out-Null
            $prepared=Wait-ComponentJob 1800
            if ($prepared.job.status -ne 'completed') { throw $prepared.job.message }
            Invoke-RestMethod -Uri ($baseUrl+'/api/components/prepare') -Method Post -ContentType 'application/json' -Body '{"name":"voice"}' -TimeoutSec 30|Out-Null
            $prepared=Wait-ComponentJob 1200
            if ($prepared.job.status -ne 'completed') { throw $prepared.job.message }
        }
        Invoke-Check 'Installed script-first app verifies scene content, exports silent cuts and adds real narration' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $resultPath=Join-Path $testRoot 'script-driven-app.json'
            & node --import tsx (Join-Path $sourceRoot 'scripts/validate-script-editing-app.ts') --report $resultPath --base $baseUrl --data $dataDirectory --ffmpeg (Join-Path $installDirectory 'runtimes/ffmpeg/bin/ffmpeg.exe') --ffprobe (Join-Path $installDirectory 'runtimes/ffmpeg/bin/ffprobe.exe')
            if (Test-Path -LiteralPath $resultPath) { $report.scriptDrivenInstalledApp=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json }
            if ($LASTEXITCODE -ne 0 -or $report.scriptDrivenInstalledApp.success -ne $true) { throw 'The installed script-first flow failed; its actual model diagnostics are retained.' }
        }
    }
    if ($CutsOnly) {
        $report.productMode='cut-studio'
        $report.scope += ' Current product: structural cuts with original audio, SRT and separate narration. Generative understanding, synthetic voice and avatar flows are not certified in this mode.'
        Invoke-Check 'Installed cut studio exports original audio and separate script without generative models' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $resultPath=Join-Path $testRoot 'cuts-app.json'
            & node --import tsx (Join-Path $sourceRoot 'scripts/validate-cuts-app.ts') --report $resultPath --base $baseUrl --data $dataDirectory --ffmpeg (Join-Path $installDirectory 'runtimes/ffmpeg/bin/ffmpeg.exe') --ffprobe (Join-Path $installDirectory 'runtimes/ffmpeg/bin/ffprobe.exe')
            if (Test-Path -LiteralPath $resultPath) { $report.cutsInstalledApp=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json }
            if ($LASTEXITCODE -ne 0 -or $report.cutsInstalledApp.success -ne $true) { throw 'The installed cut studio did not pass its native export check.' }
        }
    }
    if ($PreparePythonPackages) {
        Invoke-Check 'Prepare private Python through the actual application API' {
            Invoke-RestMethod -Uri ($baseUrl + '/api/components/prepare') -Method Post -ContentType 'application/json' -Body '{"name":"python"}' -TimeoutSec 30 | Out-Null
            $prepared = Wait-ComponentJob 300
            if ($prepared.job.status -ne 'completed') { throw ('Private Python preparation failed: ' + $prepared.job.message) }
            $script:privatePythonPath = Join-Path $dataDirectory 'runtimes\ai\Scripts\python.exe'
            if (-not (Test-Path -LiteralPath $script:privatePythonPath -PathType Leaf)) { throw 'The application did not install its private Python runtime.' }
        }
        Invoke-Check 'Pinned Windows AI packages load their actual native libraries without models' {
            $lock = Join-Path $installDirectory 'app\server\python\requirements-windows.lock'
            if (-not (Test-Path -LiteralPath $lock -PathType Leaf)) { throw 'The installed application is missing its verified Windows package lock.' }
            Run-PrivatePython ('-m pip install --disable-pip-version-check --no-input --require-hashes --only-binary=:all: -r "' + $lock + '"') 'python-packages' 600000
            Run-PrivatePython '-c "import faster_whisper; import ctranslate2; from piper import PiperVoice; import onnxruntime; print(''Native Python packages loaded; no model inference performed.'')"' 'python-imports' 60000
            $report.pythonPackagesVerified = $true
            $report.pythonPackagesScope = 'The application prepared Python; its pinned wheels were installed with pip SHA256 checks and imported. No speech, voice, visual or narrative model was downloaded or evaluated.'
        }
    }

    if ($PrepareMainComponents) {
        Invoke-Check 'Prepare and load the actual main local models through the application API' {
            $disk = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($dataDirectory))
            $report.freeDiskGBBeforeModels = [Math]::Round($disk.AvailableFreeSpace / 1GB, 2)
            if ($disk.AvailableFreeSpace -lt 12GB) { throw 'Full component validation requires at least 12 GB free; model preparation was not marked as verified.' }
            Invoke-RestMethod -Uri ($baseUrl + '/api/components/prepare') -Method Post -ContentType 'application/json' -Body '{"name":"all"}' -TimeoutSec 30 | Out-Null
            $prepared = Wait-ComponentJob 1200
            $report.mainPreparationJob = $prepared.job
            $report.mainComponents = @($prepared.items | ForEach-Object { @{id = $_.id; ready = $_.ready; message = $_.message} })
            if ($prepared.job.status -ne 'completed') { throw ('Main component preparation failed: ' + $prepared.job.message) }
            foreach ($id in @('python', 'whisper', 'voice', 'ollama', 'story-model')) {
                $component = @($prepared.items | Where-Object { $_.id -eq $id })
                if ($component.Count -ne 1 -or $component[0].ready -ne $true) { throw ('A required main component was not prepared: ' + $id) }
            }
            $report.componentsPreparedVerified = $true
            $report.realModelLoadingVerified = $true
            $report.mainComponentsScope = 'The production preparation API downloaded the main local components, loaded Whisper and Piper and received a one-token local story-model response. This does not evaluate speech recognition, narration naturalness, movie comprehension or narrative quality. The visual model remains optional.'
        }
        Invoke-Check 'Guided studio preparation provides transcription and two distinct recommended voices' {
            Invoke-RestMethod -Uri ($baseUrl + '/api/components/studio') -Method Post -ContentType 'application/json' -Body '{}' -TimeoutSec 30 | Out-Null
            $guided = Wait-ComponentJob 600
            if ($guided.job.status -ne 'completed' -or $guided.job.component -ne 'studio' -or $guided.studioReady -ne $true) { throw ('Guided studio preparation did not complete: ' + $guided.job.message) }
            $availableVoices = Invoke-RestMethod -Uri ($baseUrl + '/api/voices/capabilities') -TimeoutSec 30
            $maxVoice = @($availableVoices.voices | Where-Object { $_.id -like 'es_ES-davefx-medium~*' })
            $rexVoice = @($availableVoices.voices | Where-Object { $_.id -like 'es_MX-claude-high~*' })
            if ($availableVoices.ready -ne $true -or $maxVoice.Count -lt 1 -or $rexVoice.Count -lt 1 -or $maxVoice[0].id -eq $rexVoice[0].id) { throw 'The guided workflow did not prepare two distinct usable voices.' }
            $report.guidedStudioVerified = $true
            $report.guidedStudio = @{transcription=$guided.recommendations.transcription; maxVoice=$maxVoice[0].id; rexVoice=$rexVoice[0].id; scope='Actual installed preparation API, Whisper readiness and two real Piper models. Does not assess acting, humour or movie quality.'}
        }
        Invoke-Check 'Real Spanish Piper synthesis produces a measurable WAV' {
            $script:privatePythonPath = Join-Path $dataDirectory 'runtimes\ai\Scripts\python.exe'
            $model = Join-Path $dataDirectory 'models\voices\es_ES-davefx-medium.onnx'
            $textFile = Join-Path $testRoot 'Spanish voice input.txt'
            $audioFile = Join-Path $testRoot 'Spanish voice output.wav'
            [IO.File]::WriteAllText($textFile, "La decisión de Lucía cambió el rumbo de la historia. Ahora debía encontrar una salida.`n", (New-Object Text.UTF8Encoding($false)))
            # Exercise the same Piper CLI and settings as the production provider,
            # including phonemization and inference, rather than only model load.
            Run-PrivatePython ('-X utf8 -m piper --model "' + $model + '" --output-file "' + $audioFile + '" --speaker 0 --length-scale 1') 'voice-synthesis' 120000 $textFile
            if (-not (Test-Path -LiteralPath $audioFile -PathType Leaf) -or (Get-Item -LiteralPath $audioFile).Length -lt 1000) { throw 'Piper did not generate a nonempty audio file.' }
            $ffprobe = Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'
            $probeOutput = & $ffprobe -v error -show_entries 'format=duration:stream=codec_name,codec_type,sample_rate,channels' -of json $audioFile 2> (Join-Path $testRoot 'voice-ffprobe.stderr.log')
            if ($LASTEXITCODE -ne 0) { throw 'FFprobe could not read the generated Piper WAV.' }
            $probe = ($probeOutput -join "`n") | ConvertFrom-Json
            $streams = @($probe.streams | Where-Object { $_.codec_type -eq 'audio' })
            $duration = [double]::Parse([string]$probe.format.duration, [Globalization.CultureInfo]::InvariantCulture)
            if ($streams.Count -ne 1 -or $streams[0].codec_name -ne 'pcm_s16le' -or $streams[0].channels -ne 1 -or [int]$streams[0].sample_rate -le 0 -or $duration -lt 0.25 -or $duration -gt 60) { throw 'The generated Piper WAV has an invalid audio format or duration.' }
            $report.voiceSynthesisVerified = $true
            $report.voiceSynthesis = @{voice = 'es_ES-davefx-medium'; durationSeconds = $duration; sampleRate = [int]$streams[0].sample_rate; scope = 'Actual Spanish text phonemization and audio synthesis, verified with private FFprobe. No listening, pronunciation or naturalness assessment.'}
            # Exercise the INSTALLED worker with the installed Whisper model,
            # on the exact known text just synthesized by real Piper.
            $alignmentInput = Join-Path $testRoot 'known-narration.json'
            $chunks = @(@{id='first';text='La decisión de Lucía cambió el rumbo de la historia.'}, @{id='second';text='Ahora debía encontrar una salida.'})
            $request = @{schemaVersion=1;audioPath=$audioFile;durationSeconds=$duration;language='es';chunks=$chunks}
            [IO.File]::WriteAllText($alignmentInput, ($request | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($false)))
            $alignmentWorker = Join-Path $installDirectory 'app\server\python\align_narration.py'
            $whisperDirectory = Join-Path $dataDirectory 'models\small'
            Run-PrivatePython ('-X utf8 "' + $alignmentWorker + '" --model-dir "' + $whisperDirectory + '"') 'narration-alignment' 180000 $alignmentInput
            $alignment = Get-Content -LiteralPath (Join-Path $testRoot 'narration-alignment.stdout.log') -Raw | ConvertFrom-Json
            if ($alignment.method -ne 'whisper-cross-attention-dtw' -or $alignment.chunks.Count -ne 2 -or $alignment.chunks[0].text -ne $chunks[0].text -or $alignment.chunks[1].text -ne $chunks[1].text -or $alignment.chunks[1].start -le $alignment.chunks[0].start -or $alignment.chunks[1].end -gt $duration -or $alignment.meanProbability -lt 0.25) { throw 'The installed worker did not align the two known phrases to their real WAV.' }
            $report.narrationAlignment = @{verified=$true;model='small';method=$alignment.method;chunks=$alignment.chunks;scope='Real local Whisper cross-attention alignment of known Piper speech. Does not certify visual meaning, acting or narration quality.'}
        }
        # Run the changed semantic flow before the older model-reference checks.
        # All reference checks still have to pass before an installer is published.
        Invoke-Check 'Prepare local vision for semantic synchronization through the application API' {
            Invoke-RestMethod -Uri ($baseUrl+'/api/components/prepare') -Method Post -ContentType 'application/json' -Body '{"name":"vision-model"}' -TimeoutSec 30|Out-Null
            $prepared=Wait-ComponentJob 1200
            if($prepared.job.status -ne 'completed') { throw ('The visual model could not be prepared: '+$prepared.job.message) }
        }
        Invoke-Check 'Real local vision distinguishes narration content from unrelated scenes and author credits' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $resultPath=Join-Path $testRoot 'semantic-content.json'
            $out=Join-Path $testRoot 'semantic-content.stdout.log'
            $err=Join-Path $testRoot 'semantic-content.stderr.log'
            $arguments='--import tsx "'+(Join-Path $sourceRoot 'scripts\validate-semantic-content.ts')+'" "'+$resultPath+'" "'+(Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe')+'" "'+(Join-Path $dataDirectory 'runtimes\syntax\Scripts\python.exe')+'" "'+(Join-Path $dataDirectory 'models\semantic-evidence')+'"'
            $process=Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
            $null=$process.Handle
            if(-not $process.WaitForExit(3660000)) { & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null; $report.semanticContentDiagnostics=Get-ModelFailureDiagnostics; if(Test-Path -LiteralPath $resultPath){$report.semanticContent=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json}; throw 'The real semantic image check exceeded its bounded deadline.' }
            if(-not (Test-Path -LiteralPath $resultPath)) { throw ('The real semantic image check did not write its report. '+((Get-Content -LiteralPath $err -Tail 8)-join ' ')) }
            $result=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json
            $report.semanticContent=$result
            if($process.ExitCode -ne 0 -or $result.success -ne $true) { throw ('The real vision model could not distinguish the narrated image from its decoy: '+$result.error.message) }
        }
        Invoke-Check 'Installed app studies movie images and exports the narrated scene while preserving real speech' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $resultPath=Join-Path $testRoot 'semantic-installed-app.json'
            $out=Join-Path $testRoot 'semantic-installed-app.stdout.log'
            $err=Join-Path $testRoot 'semantic-installed-app.stderr.log'
            $ffmpeg=Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'
            $ffprobe=Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'
            $arguments='--import tsx "'+(Join-Path $sourceRoot 'scripts\validate-semantic-app.ts')+'" --report "'+$resultPath+'" --base "'+$baseUrl+'" --ffmpeg "'+$ffmpeg+'" --ffprobe "'+$ffprobe+'" --data "'+$dataDirectory+'"'
            $process=Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
            $null=$process.Handle
            if(-not $process.WaitForExit(3660000)) { & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null; $report.semanticAppDiagnostics=Get-ModelFailureDiagnostics; if(Test-Path -LiteralPath $resultPath){$report.semanticInstalledApp=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json}; throw 'The installed semantic synchronization check exceeded its bounded deadline.' }
            if(-not (Test-Path -LiteralPath $resultPath)) { throw ('The installed semantic flow did not write its report. '+((Get-Content -LiteralPath $err -Tail 8)-join ' ')) }
            $result=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json
            $report.semanticInstalledApp=$result
            if($process.ExitCode -ne 0 -or $result.success -ne $true) { $report.semanticAppDiagnostics=Get-ModelFailureDiagnostics; throw ('The installed semantic synchronization flow failed: '+$result.error.message) }
        }
        Invoke-Check 'Installed app plans trailer images before returning to ordinary two-presenter dialogue' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $resultPath=Join-Path $testRoot 'semantic-trailer-installed-app.json'
            $out=Join-Path $testRoot 'semantic-trailer-installed-app.stdout.log'
            $err=Join-Path $testRoot 'semantic-trailer-installed-app.stderr.log'
            $ffmpeg=Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffmpeg.exe'
            $ffprobe=Join-Path $installDirectory 'runtimes\ffmpeg\bin\ffprobe.exe'
            $arguments='--import tsx "'+(Join-Path $sourceRoot 'scripts\validate-trailer-dialogue-app.ts')+'" --report "'+$resultPath+'" --base "'+$baseUrl+'" --ffmpeg "'+$ffmpeg+'" --ffprobe "'+$ffprobe+'" --data "'+$dataDirectory+'"'
            $process=Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
            $null=$process.Handle
            if(-not $process.WaitForExit(3660000)) {
                & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null
                $report.semanticTrailerAppDiagnostics=Get-ModelFailureDiagnostics
                if(Test-Path -LiteralPath $resultPath) { $report.semanticTrailerInstalledApp=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json }
                throw 'The installed trailer-to-dialogue check exceeded its bounded deadline.'
            }
            if(-not (Test-Path -LiteralPath $resultPath)) { throw ('The installed trailer-to-dialogue flow did not write its report. '+((Get-Content -LiteralPath $err -Tail 8)-join ' ')) }
            $result=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json
            $report.semanticTrailerInstalledApp=$result
            if($process.ExitCode -ne 0 -or $result.success -ne $true -or $result.trailerDialogueTransitionVerified -ne $true -or $result.literalVisualQueriesVerified -ne $true -or $result.voicePreserved -ne $true -or $result.sectionMetadataVerified -ne $true -or $result.creditsExcluded -ne $true -or $result.actualInstalledApiFlowVerified -ne $true) {
                $report.semanticTrailerAppDiagnostics=Get-ModelFailureDiagnostics
                throw ('The installed trailer-to-dialogue flow failed: '+$result.error.message)
            }
        }
        Invoke-Check 'Real local story model cites only the current dialogue across windows and blocks' {
            # Source dependencies are used only by this developer check. The
            # installed user application remains self-contained without tsx/npm.
            $sourceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $validator = Join-Path $sourceRoot 'scripts\validate-story-citations.ts'
            $citationReport = Join-Path $testRoot 'real-story-citations.json'
            $output = Join-Path $testRoot 'story-citations.stdout.log'
            $errorOutput = Join-Path $testRoot 'story-citations.stderr.log'
            $arguments = '--import tsx "' + $validator + '" "' + $citationReport + '"'
            $process = Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $output -RedirectStandardError $errorOutput -PassThru
            if (-not $process.WaitForExit(540000)) {
                & taskkill.exe /PID $process.Id /T /F 2>$null | Out-Null
                throw 'The real local model citation check exceeded its time limit.'
            }
            if (Test-Path -LiteralPath $citationReport -PathType Leaf) {
                $citation = Get-Content -LiteralPath $citationReport -Raw | ConvertFrom-Json
                $report.dialogueCitations = $citation
            } else {
                $detail = (Get-Content -LiteralPath $errorOutput -Tail 8 -ErrorAction SilentlyContinue) -join ' '
                throw ('The real local model did not write its citation report. ' + $detail)
            }
            if ($process.ExitCode -ne 0 -or $citation.success -ne $true -or $citation.realDialogueCitationsVerified -ne $true -or $citation.globalReferenceCheckVerified -ne $true -or -not $citation.modelDigest -or $citation.syntheticInput -ne $true -or $citation.narrativeQualityVerified -ne $false) {
                throw ('The real local model citation check failed. ' + $citation.error)
            }
            $report.realDialogueCitationsVerified = $true
        }
    }

    if ($PrepareMainComponents) {
        Invoke-Check 'Real text and selected visual models retain references across map script and highlights' {
            $sourceRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
            $catalog=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'runtime-catalog.json') -Raw|ConvertFrom-Json
            $results=@()
            foreach($mode in @('text','vision')) {
                $name=if($mode -eq 'vision'){$catalog.models.vision}else{$catalog.models.story}
                $resultPath=Join-Path $testRoot ('model-stages-'+$mode+'.json')
                $out=Join-Path $testRoot ('model-stages-'+$mode+'.log')
                $err=Join-Path $testRoot ('model-stages-'+$mode+'.stderr.log')
                $arguments='--import tsx "'+(Join-Path $sourceRoot 'scripts\validate-model-stages.ts')+'" "'+$resultPath+'" "'+$name+'" '+$mode
                $process=Start-Process -FilePath $script:installedNodePath -ArgumentList $arguments -WorkingDirectory $sourceRoot -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
                $null=$process.Handle
                $timedOut=-not $process.WaitForExit(1260000)
                if($timedOut) { & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null }
                if(-not (Test-Path -LiteralPath $resultPath)) {
                    $report.modelStageFailureDiagnostics=Get-ModelFailureDiagnostics
                    throw ('The real inference check did not write its report. '+((Get-Content -LiteralPath $err -Tail 6)-join ' '))
                }
                $result=Get-Content -LiteralPath $resultPath -Raw|ConvertFrom-Json
                if($timedOut) {
                    $result.success=$false
                    $result | Add-Member -NotePropertyName outerDeadlineExceeded -NotePropertyValue $true -Force
                    $result | Add-Member -NotePropertyName error -NotePropertyValue 'The real map script highlight and image inference check exceeded its 21-minute outer deadline.' -Force
                }
                $results+=$result
                $report.modelStages=$results
                if($timedOut -or $process.ExitCode -ne 0 -or -not $result.success -or -not $result.referenceStagesVerified) {
                    $report.modelStageFailureDiagnostics=Get-ModelFailureDiagnostics
                    throw ('The real inference stages failed during '+$result.phase+': '+$result.error)
                }
                if($mode -eq 'vision' -and (-not $result.visualInferenceVerified -or -not $result.blankSampleGuardVerified)) {
                    $report.modelStageFailureDiagnostics=Get-ModelFailureDiagnostics
                    throw 'Real image inference was not completed.'
                }
            }
            $report.referenceStagesVerified=$true
        }

    }

    # Check downgrade protection on the exact installer. Historical replacement and
    # rollback run in a separate installation with a verified signed baseline.
    Invoke-Check 'Application-only update and failed-start rollback on real Windows' {
        $updateReport=Join-Path $testRoot 'real-application-update.json'
        $fixtures=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\.github\update-fixtures'))
        $baselineDirectory=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\site\published\updates'))
        & (Join-Path $PSScriptRoot 'test-updates-windows.ps1') -InstallDir $installDirectory -DataDirectory $dataDirectory -Port $Port -FixtureDirectory $fixtures -BaselinePackage (Join-Path $baselineDirectory 'app-0.8.0.zip') -BaselineEnvelope (Join-Path $fixtures 'baseline-0.8.0.json') -ReportPath $updateReport
        $updateExit=$LASTEXITCODE
        if(Test-Path -LiteralPath $updateReport -PathType Leaf) { $report.applicationUpdate=Get-Content -LiteralPath $updateReport -Raw|ConvertFrom-Json }
        if($updateExit -ne 0 -or -not $report.applicationUpdate.success -or -not $report.applicationUpdate.realWebUpdateVerified -or -not $report.applicationUpdate.updateRollbackVerified -or -not $report.applicationUpdate.downgradeRejectedVerified -or -not $report.applicationUpdate.currentApplicationPreserved) { throw ('The actual Windows application update did not pass. '+$report.applicationUpdate.error) }
        $runtimeRecord=Get-Content -LiteralPath (Join-Path $dataDirectory ('desktop-runtime-'+$Port+'.json')) -Raw|ConvertFrom-Json
        $script:launcherProcess=Get-Process -Id $runtimeRecord.launcherPid -ErrorAction Stop
        # Get-Process only attaches to a PID. Open the handle while it is alive
        # so .NET can read its exact exit code after the updater-owned launcher
        # terminates; otherwise ExitCode can be null despite a clean exit.
        $null=$script:launcherProcess.Handle
        $script:ownedListenerId=$runtimeRecord.serverPid
        # pwsh may deserialize this JSON timestamp as DateTime. Preserve the
        # canonical UTC string used by the exact ownership check in cleanup.
        $script:ownedListenerStartedAt=([DateTimeOffset]$runtimeRecord.startedAt).UtcDateTime.ToString('o')
        $report.realWebUpdateVerified=$true
        $report.updateRollbackVerified=$true
        $report.updateValidationScope=$report.applicationUpdate.scope
        $report.currentVersionUpgradeVerified=$report.applicationUpdate.currentVersionUpgradeVerified
    }

    Invoke-Check 'Second start reuses the existing application instance' {
        $second = Invoke-WithCustomModulePath { Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru }
        if (-not $second.WaitForExit(20000)) {
            & taskkill.exe /PID $second.Id /T /F 2>$null | Out-Null
            throw 'The second launcher did not reuse the existing instance.'
        }
        if ($second.ExitCode -ne 0) { throw 'The second launcher rejected a healthy existing instance.' }
        $listeners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction Stop)
        if ($listeners.Count -ne 1 -or $listeners[0].OwningProcess -ne $script:ownedListenerId) { throw 'Starting a second instance replaced or duplicated the engine.' }
    }

    Invoke-Check 'Launcher stops its owned engine through private authorization' {
        $stop = Invoke-WithCustomModulePath { Start-Process -FilePath 'powershell.exe' -ArgumentList ($launchArguments + ' -Stop') -WindowStyle Hidden -PassThru }
        if (-not $stop.WaitForExit(20000) -or $stop.ExitCode -ne 0) { throw 'The launcher could not request shutdown.' }
        if (-not $script:launcherProcess.WaitForExit(25000)) { throw 'The owned launcher did not exit within its shutdown deadline.' }
        $launcherExit=$script:launcherProcess.ExitCode
        if ($null -eq $launcherExit -or $launcherExit -ne 0) {
            $observed=if($null -eq $launcherExit){'unavailable'}else{[string]$launcherExit}
            throw ('The owned launcher did not report a clean exit. Observed exit code: '+$observed+'.')
        }
        Wait-For { return -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) } 15 'The owned test engine did not stop.'
        if ($PrepareMainComponents) {
            $ownedOllama = Join-Path $dataDirectory 'runtimes\ollama\ollama.exe'
            Wait-For { return -not @(Get-CimInstance Win32_Process -Filter "Name = 'ollama.exe'" | Where-Object { $_.ExecutablePath -eq $ownedOllama }).Count } 15 'The launcher left its own model engine running.'
        }
        if (Test-Path -LiteralPath (Join-Path $dataDirectory ('desktop-runtime-' + $Port + '.json'))) { throw 'The launcher left a stale engine ownership record.' }
    }

    Invoke-Check 'Installer closes its hidden launcher while preserving unrelated processes and project data' {
        $decoys = @()
        $backgroundEngine = $null
        try {
            # A command that merely mentions launch.ps1 must not be treated as
            # the launcher. This reproduced the old substring-only rejection.
            $literalLaunchPath = $launchScript.Replace("'", "''")
            $decoyArguments = '-NoLogo -NoProfile -NonInteractive -Command "$null = ''{0}''; [Threading.Thread]::Sleep(900000)"' -f $literalLaunchPath
            $decoyShell = Invoke-WithCustomModulePath { Start-Process -FilePath 'powershell.exe' -ArgumentList $decoyArguments -WindowStyle Hidden -PassThru }
            $decoys += $decoyShell
            $null = $decoyShell.Handle

            # Use an independent executable outside the managed installation:
            # the installer must neither classify nor stop another Node app.
            $otherNodeDirectory = Join-Path $testRoot 'Other Node application'
            [IO.Directory]::CreateDirectory($otherNodeDirectory) | Out-Null
            $otherNode = Join-Path $otherNodeDirectory 'node.exe'
            Copy-Item -LiteralPath $script:installedNodePath -Destination $otherNode
            $otherEntry = Join-Path $otherNodeDirectory 'unrelated.cjs'
            [IO.File]::WriteAllText($otherEntry, 'setInterval(() => {}, 1000);')
            $decoyNode = Start-Process -FilePath $otherNode -ArgumentList ('"' + $otherEntry + '"') -WindowStyle Hidden -PassThru
            $decoys += $decoyNode
            $null = $decoyNode.Handle
            Wait-For {
                $shellInfo = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $decoyShell.Id) -ErrorAction Stop
                return $shellInfo.CommandLine -and $shellInfo.CommandLine.Contains($launchScript) -and -not $decoyShell.HasExited -and -not $decoyNode.HasExited
            } 10 'The unrelated process fixtures did not remain available.'

            $preserved = @{}
            foreach ($file in @($sentinel, $defaultSentinel, (Join-Path $dataDirectory 'models\voices\es_ES-davefx-medium.onnx'), (Join-Path $dataDirectory 'models\voices\es_ES-sharvard-medium.onnx'), (Join-Path $dataDirectory 'models\voices\es_MX-claude-high.onnx'))) {
                if (Test-Path -LiteralPath $file -PathType Leaf) { $preserved[$file] = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash }
            }

            $script:launcherProcess = Invoke-WithCustomModulePath { Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru }
            $null = $script:launcherProcess.Handle
            $runtimePath = Join-Path $dataDirectory ('desktop-runtime-' + $Port + '.json')
            Wait-For {
                $script:launcherProcess.Refresh()
                if ($script:launcherProcess.HasExited) { throw 'The hidden regression launcher exited before the installer ran.' }
                try {
                    $health = Invoke-RestMethod -Uri ($baseUrl + '/api/health') -TimeoutSec 2
                    $runtime = Get-Content -LiteralPath $runtimePath -Raw -ErrorAction Stop | ConvertFrom-Json
                    return $health.app -eq 'Resumen Labs' -and $runtime.launcherPid -eq $script:launcherProcess.Id
                } catch { return $false }
            } 90 'The hidden regression instance did not become ready.'
            $runtime = Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json
            $script:ownedListenerId = [int]$runtime.serverPid
            $script:ownedListenerStartedAt = ([DateTimeOffset]$runtime.startedAt).UtcDateTime.ToString('o')
            $backgroundEngine = Get-Process -Id $script:ownedListenerId -ErrorAction Stop
            $null = $backgroundEngine.Handle
            if ($backgroundEngine.Path -ne $script:installedNodePath -or $backgroundEngine.StartTime.ToUniversalTime().ToString('o') -ne $script:ownedListenerStartedAt) { throw 'The hidden regression engine does not match the launcher ownership record.' }

            # Deliberately do not issue -Stop. Updating must recover the state
            # reported by users who closed their browser but have no tray icon.
            Run-Installer $installDirectory
            if (-not $script:launcherProcess.WaitForExit(10000) -or $script:launcherProcess.ExitCode -ne 0) { throw 'The installer did not cleanly close its existing hidden launcher.' }
            if (-not $backgroundEngine.WaitForExit(10000) -or $backgroundEngine.ExitCode -ne 0) { throw 'The installer did not cleanly close its existing engine.' }
            if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The installer left its previous engine listening.' }
            if (Test-Path -LiteralPath $runtimePath) { throw 'The installer left the previous launcher ownership record.' }
            if ($PrepareMainComponents) {
                $ownedOllama = Join-Path $dataDirectory 'runtimes\ollama\ollama.exe'
                Wait-For { return -not @(Get-CimInstance Win32_Process -Filter "Name = 'ollama.exe'" | Where-Object { $_.ExecutablePath -eq $ownedOllama }).Count } 15 'The installer left its old private model engine running.'
            }
            foreach ($process in $decoys) {
                $process.Refresh()
                if ($process.HasExited) { throw 'The installer stopped an unrelated process.' }
            }
            foreach ($file in $preserved.Keys) {
                if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $preserved[$file]) { throw 'The background-instance update changed project material or an existing voice model.' }
            }
            $report.backgroundInstallerShutdownVerified = $true
            $report.unrelatedProcessIsolationVerified = $true
            $report.backgroundInstallerShutdown = @{hiddenLauncher = $true; customDataDirectory = $true; customPort = $true; projectAndModelFilesPreserved = $preserved.Count; unrelatedProcessesPreserved = $decoys.Count; scope = 'Actual silent installer closes an existing headless launcher and engine without a manual Stop request. A PowerShell command containing the launcher path and an unrelated Node process both remain alive. This does not certify interactive tray behaviour.'}
        } finally {
            foreach ($process in $decoys) {
                try { if (-not $process.HasExited) { Stop-Process -InputObject $process -Force -ErrorAction Stop; [void]$process.WaitForExit(5000) } } catch { }
                $process.Dispose()
            }
            if ($backgroundEngine) { $backgroundEngine.Dispose() }
        }
    }
    Invoke-Check 'Repeat installation keeps project material intact' {
        Run-Installer $installDirectory
        if ((Get-Content -LiteralPath $sentinel -Raw) -ne 'Existing project material must survive installation and uninstall.') { throw 'Repeating installation changed project material.' }
        if (-not (Test-Path -LiteralPath $defaultSentinel)) { throw 'Repeating installation removed existing default project material.' }
    }

    Invoke-Check 'Uninstall removes application files and shortcuts while keeping projects' {
        $uninstaller = Join-Path $installDirectory 'uninstall.exe'
        if (-not (Test-Path -LiteralPath $uninstaller)) { throw 'The application uninstaller is missing.' }
        $uninstall = Invoke-WithCustomModulePath { Start-Process -FilePath $uninstaller -ArgumentList '/S' -PassThru }
        if (-not $uninstall.WaitForExit(60000)) { throw 'The uninstaller did not finish.' }
        if ($uninstall.ExitCode -ne 0) { throw 'The uninstaller returned an error.' }
        Wait-For { return -not (Test-Path -LiteralPath $installDirectory) } 30 'The uninstaller left the program installation directory.'
        if ((Test-Path -LiteralPath $desktopShortcut) -or (Test-Path -LiteralPath $startMenuDirectory)) { throw 'The uninstaller left application shortcuts.' }
        if (-not (Test-Path -LiteralPath $sentinel) -or -not (Test-Path -LiteralPath $defaultSentinel)) { throw 'The uninstaller removed project material.' }
        if ($PreparePythonPackages -and -not (Test-Path -LiteralPath $script:privatePythonPath -PathType Leaf)) { throw 'The uninstaller removed prepared components from the data directory.' }
    }
    $report.success = $true
    $report.windowsExecutionVerified = $true
    $report.customPowerShellModulePathVerified = $true
} catch {
    $message = [string]$_.Exception.Message
    $message = $message -replace 'https?://\S+', '[remote URL]'
    if ($message.Length -gt 1500) { $message = $message.Substring(0, 1500) }
    $report.failedStep = $currentStep
    $report.error = $message
    if ($env:LOCALAPPDATA) {
        $installerState = Join-Path $env:LOCALAPPDATA 'ResumenLabs\InstallerCache\last-install.ini'
        if (Test-Path -LiteralPath $installerState -PathType Leaf) {
            if ((Get-Item -LiteralPath $installerState).LastWriteTimeUtc -ge $started) {
                $stateText = [IO.File]::ReadAllText($installerState)
                $state = [ordered]@{}
                foreach ($entry in [regex]::Matches($stateText, '(?m)^(status|percent|message|detail)=(.*)$')) {
                    $value = $entry.Groups[2].Value.Trim() -replace 'https?://\S+', '[remote URL]' -replace '(?i)(token|nonce|authorization)\s*[:=]\s*\S+', '$1=[redacted]'
                    if ($value.Length -gt 1500) { $value = $value.Substring(0, 1500) }
                    $state[$entry.Groups[1].Value] = $value
                }
                $report.installerState = $state
            }
        }
    }
    if ($testRoot) {
        $engineLog = Join-Path $testRoot 'Projects outside installation\logs\desktop-engine-error.log'
        if (Test-Path -LiteralPath $engineLog -PathType Leaf) {
            $detail = [string]((Get-Content -LiteralPath $engineLog -Tail 12 -ErrorAction SilentlyContinue) -join "`n")
            $detail = $detail -replace 'https?://\S+', '[remote URL]' -replace '(?i)(token|nonce|authorization)\s*[:=]\s*\S+', '$1=[redacted]'
            if ($detail.Length -gt 3000) { $detail = $detail.Substring($detail.Length - 3000) }
            $report.engineError = $detail
        }
    }
    Write-Warning ("Windows installer validation failed: " + $message)
} finally {
    Stop-OwnedLauncher
    $report.checks = @($checks.ToArray())
    $report.finishedAt = [DateTime]::UtcNow.ToString('o')
    $report.elapsedMs = [long]([DateTime]::UtcNow - $started).TotalMilliseconds
    $reportFile = [IO.Path]::GetFullPath($ReportPath)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($reportFile)) | Out-Null
    [IO.File]::WriteAllText($reportFile, ($report | ConvertTo-Json -Depth 10), (New-Object Text.UTF8Encoding($false)))
    if ($defaultSentinelDirectory -and (Test-Path -LiteralPath $defaultSentinelDirectory)) { Remove-Item -LiteralPath $defaultSentinelDirectory -Recurse -Force }
    if (-not $KeepTestDirectory -and $testRoot -and (Test-Path -LiteralPath $testRoot)) { Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue }
}
if (-not $report.success) { exit 1 }
