[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$InstallDir,
    [Parameter(Mandatory=$true)][string]$DataDirectory,
    [Parameter(Mandatory=$true)][int]$Port,
    [Parameter(Mandatory=$true)][string]$FixtureDirectory,
    [Parameter(Mandatory=$true)][string]$BaselinePackage,
    [Parameter(Mandatory=$true)][string]$BaselineEnvelope,
    [Parameter(Mandatory=$true)][string]$ReportPath
)

$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$report=[ordered]@{success=$false;realWebUpdateVerified=$false;updateRollbackVerified=$false;checks=@()}
$base='http://127.0.0.1:'+$Port
$runtimePath=Join-Path $DataDirectory ('desktop-runtime-'+$Port+'.json')
$node=Join-Path $InstallDir 'runtimes\node\node.exe'
$worker=Join-Path $InstallDir 'apply-update.ps1'
$statusPath=Join-Path $DataDirectory 'updates\status.json'
$started=[DateTime]::UtcNow
$currentInstallDir=$InstallDir
$currentDataDirectory=$DataDirectory
$currentBase=$base
$isolatedRoot=$null
$isolatedLauncher=$null
$currentBefore=$null
$currentCodeHash=$null
$currentMetadataHash=$null
$report.scope='Current installed application rejects a signed older release without changing its engine or application. A separate temporary installation uses the current launcher, updater and private runtimes with the production-key-signed historical 0.8.0 payload to test 0.8.1 replacement and 0.8.2 failed-start rollback. No future release signature is fabricated. Does not verify an upgrade from the current application to a future version or public network transport.'
$report.currentVersionUpgradeVerified=$false
$report.currentApplicationPreserved=$false
$report.downgradeRejectedVerified=$false

function Check([string]$Name,[scriptblock]$Action) {
    & $Action
    $script:report.checks+=@{name=$Name;status='passed'}
}
function Health { return Invoke-RestMethod -UseBasicParsing -Uri ($base+'/api/health') -TimeoutSec 10 }
function Runtime { return Get-Content -LiteralPath $runtimePath -Raw | ConvertFrom-Json }
function Start-Ticks($Value) {
    # PowerShell 7 deserializes ISO JSON dates as DateTime; Windows PowerShell
    # preserves strings. Compare the exact instant, never a culture-formatted
    # string, in either host.
    if($Value -is [DateTime]) { return $Value.ToUniversalTime().Ticks }
    if($Value -is [DateTimeOffset]) { return $Value.UtcDateTime.Ticks }
    return [DateTimeOffset]::Parse([string]$Value,[Globalization.CultureInfo]::InvariantCulture,[Globalization.DateTimeStyles]::AssumeUniversal).UtcDateTime.Ticks
}
function Assert-Current([string]$Version) {
    $health=Health
    if($health.version -ne $Version -or $health.ready -ne $true -or $health.app -ne 'Resumen Labs' -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($DataDirectory)) { throw 'The updated engine did not have the expected version, identity, storage or working video tools.' }
    if($health.settings.ffmpegPath -ne (Join-Path $InstallDir 'runtimes\ffmpeg\bin\ffmpeg.exe') -or $health.settings.ffprobePath -ne (Join-Path $InstallDir 'runtimes\ffmpeg\bin\ffprobe.exe')) { throw 'The application did not use its own private video tools.' }
    $record=Runtime
    $process=Get-Process -Id $record.serverPid -ErrorAction Stop
    $processTicks=$process.StartTime.ToUniversalTime().Ticks
    $recordTicks=Start-Ticks $record.startedAt
    if($process.Path -ne $node -or $processTicks -ne $recordTicks) { throw ('The updated engine did not use its privately owned runtime. Actual executable: '+$process.Path+'; expected: '+$node+'; actual UTC start ticks: '+$processTicks+'; recorded: '+$recordTicks+'.') }
    return $record
}
function Run-Update([string]$Name,[bool]$SuccessExpected) {
    $package=Join-Path $FixtureDirectory ($Name+'.rlpkg')
    $envelope=Join-Path $FixtureDirectory ($Name+'.json')
    if(-not (Test-Path -LiteralPath $package -PathType Leaf) -or -not (Test-Path -LiteralPath $envelope -PathType Leaf)) { throw ('The signed update fixture is missing: '+$Name) }
    $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$worker+'" -InstallDir "'+$InstallDir+'" -DataDirectory "'+$DataDirectory+'" -Port '+$Port+' -PackagePath "'+$package+'" -EnvelopePath "'+$envelope+'" -NoTray'
    $process=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru
    if(-not $process.WaitForExit(240000)) { throw 'The real Windows application update exceeded its bounded test deadline.' }
    if(($process.ExitCode -eq 0) -ne $SuccessExpected) {
        $detail=''
        if(Test-Path -LiteralPath $statusPath) { $detail=(Get-Content -LiteralPath $statusPath -Raw|ConvertFrom-Json).message }
        throw ('The updater did not return the expected result. '+$detail)
    }
    if(-not (Test-Path -LiteralPath $statusPath -PathType Leaf)) { throw 'The updater did not persist its result.' }
    $state=Get-Content -LiteralPath $statusPath -Raw|ConvertFrom-Json
    if((Get-Item -LiteralPath $statusPath).LastWriteTimeUtc -lt $started -or $state.status -ne $(if($SuccessExpected){'completed'}else{'failed'})) { throw 'The updater result does not match this execution.' }
    return $state
}

try {
    if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'The update smoke test must run on Windows.' }
    $currentBefore=Runtime
    $currentVersion=[string](Health).version
    if([version]$currentVersion -le [version]'0.8.1') { throw 'This compatibility check requires the current installer to be newer than its historical candidate.' }
    $report.installedVersion=$currentVersion
    $currentCodeHash=(Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    $currentMetadataHash=(Get-FileHash -LiteralPath (Join-Path $InstallDir 'installation.json') -Algorithm SHA256).Hash
    Check 'Current application rejects the signed historical candidate without stopping its engine' {
        $state=Run-Update 'candidate-0.8.1' $false
        if($state.version -ne '0.8.1' -or $state.message -notlike '*La actualización no es posterior a la versión instalada.*') { throw 'The old candidate failed for a reason other than downgrade protection.' }
        $record=Assert-Current $currentVersion
        if($record.serverPid -ne $currentBefore.serverPid -or $record.launcherPid -ne $currentBefore.launcherPid -or (Start-Ticks $record.startedAt) -ne (Start-Ticks $currentBefore.startedAt)) { throw 'Rejecting an older version replaced the current application instance.' }
        if((Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash -ne $currentCodeHash -or (Get-FileHash -LiteralPath (Join-Path $InstallDir 'installation.json') -Algorithm SHA256).Hash -ne $currentMetadataHash) { throw 'Rejecting an older version changed current application files or metadata.' }
        $script:report.downgradeRejectedVerified=$true
    }

    # Historical production signatures cannot authenticate a future version.
    # Keep the exact current application running and stage a signed old payload
    # in a separate test-owned directory; never lower current installation metadata.
    $isolatedRoot=Join-Path ([IO.Path]::GetTempPath()) ('ResumenLabs-UpdateCompatibility-'+[Guid]::NewGuid().ToString('N'))
    $InstallDir=Join-Path $isolatedRoot 'install'
    $DataDirectory=Join-Path $isolatedRoot 'data'
    [IO.Directory]::CreateDirectory($InstallDir)|Out-Null
    foreach($name in @('launch.ps1','apply-update.ps1','update-tools.mjs','runtimes')) {
        Copy-Item -LiteralPath (Join-Path $currentInstallDir $name) -Destination (Join-Path $InstallDir $name) -Recurse
    }
    $node=Join-Path $InstallDir 'runtimes\node\node.exe'
    $worker=Join-Path $InstallDir 'apply-update.ps1'
    $stageOutput=& $node (Join-Path $InstallDir 'update-tools.mjs') stage --package $BaselinePackage --envelope $BaselineEnvelope --destination (Join-Path $InstallDir 'app')
    if($LASTEXITCODE -ne 0) { throw 'The production verifier rejected the historical baseline signature or application inventory.' }
    $baseline=$stageOutput|ConvertFrom-Json
    if($baseline.manifest.version -ne '0.8.0') { throw 'Unexpected signed historical baseline version.' }
    $metadata=Get-Content -LiteralPath (Join-Path $currentInstallDir 'installation.json') -Raw|ConvertFrom-Json
    $catalog=Get-Content -LiteralPath (Join-Path $InstallDir 'app\desktop\runtime-catalog.json') -Raw|ConvertFrom-Json
    if($metadata.runtimes.node.version -ne $catalog.components.node.version -or $metadata.runtimes.ffmpeg.version -ne $catalog.components.ffmpeg.version) { throw 'The signed historical baseline requires different private runtimes.' }
    $metadata.appVersion=$baseline.manifest.version
    $metadata.runtimes.node.path=$node
    $metadata.runtimes.ffmpeg.path=Join-Path $InstallDir 'runtimes\ffmpeg\bin\ffmpeg.exe'
    $metadata.runtimes.ffmpeg.ffprobe=Join-Path $InstallDir 'runtimes\ffmpeg\bin\ffprobe.exe'
    [IO.File]::WriteAllText((Join-Path $InstallDir 'installation.json'),($metadata|ConvertTo-Json -Depth 10),(New-Object Text.UTF8Encoding($false)))
    Copy-Item -LiteralPath (Join-Path $InstallDir 'app\desktop\runtime-catalog.json') -Destination (Join-Path $InstallDir 'runtime-catalog.json')
    $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
    try { $listener.Start();$Port=$listener.LocalEndpoint.Port } finally { $listener.Stop() }
    $base='http://127.0.0.1:'+$Port
    $runtimePath=Join-Path $DataDirectory ('desktop-runtime-'+$Port+'.json')
    $statusPath=Join-Path $DataDirectory 'updates\status.json'
    $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $InstallDir 'launch.ps1')+'" -DataDirectory "'+$DataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray'
    $isolatedLauncher=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $deadline=[DateTime]::UtcNow.AddSeconds(75)
    while($true) {
        try { $null=Assert-Current '0.8.0';break } catch {
            if($isolatedLauncher.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw 'The separate signed historical baseline did not start.' }
            Start-Sleep -Milliseconds 300
        }
    }
    $report.baselineVersion='0.8.0'
    $report.isolatedHistoricalBaseline=$true
    $before=Runtime
    $beforeServer=Get-Process -Id $before.serverPid -ErrorAction Stop
    $beforeLauncher=Get-Process -Id $before.launcherPid -ErrorAction Stop
    $null=$beforeServer.Handle
    $null=$beforeLauncher.Handle
    $beforeCode=(Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    $preserve=Join-Path $DataDirectory 'update-preservation-check'
    [IO.Directory]::CreateDirectory($preserve)|Out-Null
    $sentinels=@('manual-script.txt','model-bytes.dat','processing-checkpoint.json')
    foreach($name in $sentinels) { [IO.File]::WriteAllText((Join-Path $preserve $name),('Preserve '+$name)) }
    $originalRuntimes=@{}
    foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe')) { $originalRuntimes[$relative]=(Get-FileHash -LiteralPath (Join-Path $InstallDir $relative) -Algorithm SHA256).Hash }

    Check 'Updater-controlled startup errors exit without a modal dialog in tray mode' {
        # Exercise the real Windows launcher with NoTray intentionally absent.
        # The normal rollback test below remains headless on the CI worker.
        $probe=Join-Path ([IO.Path]::GetTempPath()) ('ResumenLabs-StartupFailure-'+[Guid]::NewGuid().ToString('N'))
        $probeProcess=$null
        try {
            $probeInstall=Join-Path $probe 'install'
            $probeData=Join-Path $probe 'data'
            [IO.Directory]::CreateDirectory((Join-Path $probeInstall 'app\server\src'))|Out-Null
            [IO.Directory]::CreateDirectory((Join-Path $probeInstall 'runtimes\node'))|Out-Null
            Copy-Item -LiteralPath (Join-Path $InstallDir 'launch.ps1') -Destination (Join-Path $probeInstall 'launch.ps1')
            Copy-Item -LiteralPath (Join-Path $InstallDir 'installation.json') -Destination (Join-Path $probeInstall 'installation.json')
            Copy-Item -LiteralPath $node -Destination (Join-Path $probeInstall 'runtimes\node\node.exe')
            [IO.File]::WriteAllText((Join-Path $probeInstall 'app\server\src\main.mjs'),"console.error('RESUMEN_EXPECTED_STARTUP_FAILURE'); process.exit(71);")
            $listener=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
            try { $listener.Start();$probePort=$listener.LocalEndpoint.Port } finally { $listener.Stop() }
            $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $probeInstall 'launch.ps1')+'" -DataDirectory "'+$probeData+'" -Port '+$probePort+' -NoBrowser -NoErrorDialog'
            $probeProcess=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru
            if(-not $probeProcess.WaitForExit(15000)) { throw 'A failed updater-controlled launch blocked recovery with its startup dialog.' }
            $probeProcess.WaitForExit()
            if($probeProcess.ExitCode -ne 1) { throw 'The deliberately failing Windows launcher did not report its startup failure.' }
            $errorFile=Join-Path $probeData 'logs\desktop-engine-error.log'
            if(-not (Test-Path -LiteralPath $errorFile -PathType Leaf) -or (Get-Content -LiteralPath $errorFile -Raw) -notmatch 'RESUMEN_EXPECTED_STARTUP_FAILURE') { throw 'The startup-dialog check did not execute its deliberately failing real Node process.' }
            if(Test-Path -LiteralPath (Join-Path $probeData ('desktop-runtime-'+$probePort+'.json'))) { throw 'The failed launcher left a reusable runtime ownership record.' }
        } finally {
            if($probeProcess -and -not $probeProcess.HasExited) { & taskkill.exe /PID $probeProcess.Id /T /F 2>$null|Out-Null }
            if($probeProcess) { $probeProcess.Dispose() }
            if(Test-Path -LiteralPath $probe) { Remove-Item -LiteralPath $probe -Recurse -Force }
        }
    }

    Check 'Signed application-only update replaces app and restarts only its owned engine' {
        $state=Run-Update 'candidate-0.8.1' $true
        $record=Assert-Current '0.8.1'
        if($record.serverPid -eq $before.serverPid -or -not $beforeServer.WaitForExit(1000) -or -not $beforeLauncher.WaitForExit(1000)) { throw 'The previous owned application instance was not replaced cleanly.' }
        $currentCode=(Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash
        if($currentCode -eq $beforeCode) { throw 'The test did not publish a changed application bundle.' }
        $metadata=Get-Content -LiteralPath (Join-Path $InstallDir 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.1' -or $metadata.launcherProtocol -ne 2) { throw 'The update did not preserve the installer identity and updater protocol.' }
        $script:report.updatedVersion='0.8.1'
        $script:report.realWebUpdateVerified=$true
    }
    $updated=Runtime
    $updatedServer=Get-Process -Id $updated.serverPid -ErrorAction Stop
    $updatedLauncher=Get-Process -Id $updated.launcherPid -ErrorAction Stop
    $null=$updatedServer.Handle
    $null=$updatedLauncher.Handle
    $updatedCode=(Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash

    Check 'A signed but broken application restores the previous version and restarts it' {
        $state=Run-Update 'broken-0.8.2' $false
        $record=Assert-Current '0.8.1'
        if($record.serverPid -eq $updated.serverPid -or -not $updatedServer.WaitForExit(1000) -or -not $updatedLauncher.WaitForExit(1000)) { throw 'The rollback did not replace its owned test instance.' }
        if((Get-FileHash -LiteralPath (Join-Path $InstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash -ne $updatedCode) { throw 'The rollback did not restore the previously verified application bundle.' }
        $metadata=Get-Content -LiteralPath (Join-Path $InstallDir 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.1') { throw 'The rollback left incorrect installation metadata.' }
        $script:report.rollbackVersion='0.8.1'
        $script:report.updateRollbackVerified=$true
    }
    Check 'Application updates and rollback preserve projects, checkpoints, models and tools' {
        foreach($name in $sentinels) { if([IO.File]::ReadAllText((Join-Path $preserve $name)) -ne ('Preserve '+$name)) { throw ('The updater changed user material: '+$name) } }
        foreach($relative in $originalRuntimes.Keys) { if((Get-FileHash -LiteralPath (Join-Path $InstallDir $relative) -Algorithm SHA256).Hash -ne $originalRuntimes[$relative]) { throw 'An application-only update replaced its private video runtime.' } }
        if(-not @(Get-ChildItem -LiteralPath (Join-Path $DataDirectory 'updates\history') -Directory).Count) { throw 'The updater did not retain recoverable application backups.' }
    }
    Check 'Current application remains unchanged after isolated update and rollback' {
        $health=Invoke-RestMethod -UseBasicParsing -Uri ($currentBase+'/api/health') -TimeoutSec 10
        $record=Get-Content -LiteralPath (Join-Path $currentDataDirectory ('desktop-runtime-'+$currentBefore.port+'.json')) -Raw|ConvertFrom-Json
        if($health.version -ne $currentVersion -or $health.ready -ne $true -or $record.serverPid -ne $currentBefore.serverPid -or $record.launcherPid -ne $currentBefore.launcherPid -or (Start-Ticks $record.startedAt) -ne (Start-Ticks $currentBefore.startedAt)) { throw 'The current application changed while exercising historical updates.' }
        if((Get-FileHash -LiteralPath (Join-Path $currentInstallDir 'app\server\src\main.mjs') -Algorithm SHA256).Hash -ne $currentCodeHash -or (Get-FileHash -LiteralPath (Join-Path $currentInstallDir 'installation.json') -Algorithm SHA256).Hash -ne $currentMetadataHash) { throw 'Historical updates changed the current application or installation metadata.' }
        $script:report.currentApplicationPreserved=$true
    }
    $report.success=$true
} catch {
    $report.error=([string]$_.Exception.Message).Substring(0,[Math]::Min(2000,([string]$_.Exception.Message).Length))
    Write-Warning $report.error
} finally {
    if($isolatedRoot) {
        try {
            # Stop only the launcher belonging to the temporary installation.
            if($isolatedLauncher) {
                $stopArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $InstallDir 'launch.ps1')+'" -DataDirectory "'+$DataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray -Stop'
                $stop=Start-Process -FilePath 'powershell.exe' -ArgumentList $stopArguments -WindowStyle Hidden -PassThru
                try { if(-not $stop.WaitForExit(15000) -or $stop.ExitCode -ne 0) { throw 'The isolated test instance did not accept shutdown.' } } finally { $stop.Dispose() }
                $deadline=[DateTime]::UtcNow.AddSeconds(25)
                while(Test-Path -LiteralPath $runtimePath) {
                    if([DateTime]::UtcNow -ge $deadline) { throw 'The isolated test instance did not finish shutdown.' }
                    Start-Sleep -Milliseconds 300
                }
            }
            Remove-Item -LiteralPath $isolatedRoot -Recurse -Force
        } catch {
            $report.success=$false
            $report.cleanupError=[string]$_.Exception.Message
            $report.retainedTestDirectory=$isolatedRoot
        }
    }
    if($isolatedLauncher) { $isolatedLauncher.Dispose() }
    $report.finishedAt=[DateTime]::UtcNow.ToString('o')
    $report.elapsedMs=[long]([DateTime]::UtcNow-$started).TotalMilliseconds
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($ReportPath)))|Out-Null
    [IO.File]::WriteAllText([IO.Path]::GetFullPath($ReportPath),($report|ConvertTo-Json -Depth 10),(New-Object Text.UTF8Encoding($false)))
}
if(-not $report.success) { exit 1 }
