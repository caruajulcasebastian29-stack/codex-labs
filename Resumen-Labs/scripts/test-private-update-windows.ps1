[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$BaseInstaller,
    [Parameter(Mandatory=$true)][string]$UpdateInstaller,
    [Parameter(Mandatory=$true)][string]$Bundle,
    [Parameter(Mandatory=$true)][string]$ReportPath,
    [int]$Port = 3731,
    [switch]$KeepTestDirectory
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$started = [DateTime]::UtcNow
$report = [ordered]@{schemaVersion=1;kind='windows-private-application-update';success=$false;windowsExecutionVerified=$false;privateUpdateVerified=$false;dataPreserved=$false;missingWorkerRepairVerified=$false;missingVerifierRepairVerified=$false;missingLauncherRepairVerified=$false;missingLauncherColdRepairVerified=$false;missingLauncherRunningRepairVerified=$false;staleRegistrationRecoveryVerified=$false;alreadyCurrentVerified=$false;runtimeReinstallationPerformed=$false;aiInferencePerformed=$false;realModelsVerified=$false;narrativeQualityVerified=$false;validationScope='Actual Windows 0.8.0 to signed private 0.8.1 application updates: intact installation, missing worker, missing worker plus verifier with stale registration, missing launcher plus worker with the engine stopped or running, and an already-current rerun. Preserves manual material and eight synthetic checkpoint files. No model download, AI inference, full-film resume or narrative-quality evaluation is repeated.';startedAt=$started.ToString('o');checks=@();scenarios=@()}
$testRoot=$null
$launcher=$null
$currentStep='prerequisites'
$base='http://127.0.0.1:'+$Port
$preserved=@{}
$staleRegistration=$false
$report.normalGuiColdRepairVerified=$false
$report.guiWelcomeAndFinishVerified=$false
$report.guiRenamedExecutableVerified=$false
$report.guiNoErrorDialog=$false
$report.trayFailureRecoveryVerified=$false
$report.launcherRefreshBackupVerified=$false
$report.manualLauncherPreservedVerified=$false
$knownOldLauncherHashes=@('bf94259e510735da13487a2cc743c423cbc0f6d50848b805e8e5286c5d9a0ce4','c89911c376ef1b5ec4130c2b23a234d4347376ac46c2c41c63bef1c31e1d5e93')
$report.validationScope+=' Normal Welcome/Finish interaction is also exercised through Windows UIAutomation using a renamed executable with spaces and a download suffix.'

function Check([string]$Name,[scriptblock]$Action) {
    $script:currentStep=$Name
    $begin=[DateTime]::UtcNow
    try { & $Action; $script:report.checks+=@{name=$Name;status='passed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds} }
    catch { $script:report.checks+=@{name=$Name;status='failed';elapsedMs=[int]([DateTime]::UtcNow-$begin).TotalMilliseconds};throw }
}
function Wait-For([scriptblock]$Condition,[int]$Seconds,[string]$Message) {
    $until=[DateTime]::UtcNow.AddSeconds($Seconds)
    do { if(& $Condition) { return };Start-Sleep -Milliseconds 300 } while([DateTime]::UtcNow -lt $until)
    throw $Message
}
function Health { return Invoke-RestMethod -Uri ($script:base+'/api/health') -TimeoutSec 10 }
function Save-Preserved([string]$Path,[string]$Content) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Path))|Out-Null
    [IO.File]::WriteAllText($Path,$Content,(New-Object Text.UTF8Encoding($false)))
    $script:preserved[$Path]=(Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash
}
function Run-Exe([string]$Path,[string]$Arguments,[int]$TimeoutMs) {
    $process=Start-Process -FilePath $Path -ArgumentList $Arguments -PassThru
    $null=$process.Handle
    if(-not $process.WaitForExit($TimeoutMs)) {
        & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null
        throw 'The owned installer exceeded its Windows test deadline.'
    }
    $process.WaitForExit()
    if($process.ExitCode -ne 0) { throw ('The owned installer returned exit code '+$process.ExitCode+'.') }
}
function Run-GuiExe([string]$Path,[string]$Arguments,[int]$TimeoutSeconds) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    if(-not ('ResumenPrivateGuiNative' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ResumenPrivateGuiNative {
    [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@
    }
    $process=Start-Process -FilePath $Path -ArgumentList $Arguments -PassThru
    $null=$process.Handle
    $report.guiOwnerSessionId=[Diagnostics.Process]::GetCurrentProcess().SessionId
    $report.guiHostPowerShellVersion=$PSVersionTable.PSVersion.ToString()
    $report.guiProcessId=$process.Id
    $report.guiArguments=$Arguments
    $report.guiInteraction=@()
    $window=$null
    $welcomeClicked=$false
    $finishClicked=$false
    $until=[DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    try {
        while(-not $process.HasExited -and [DateTime]::UtcNow -lt $until) {
            if($null -eq $window) {
                $condition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ProcessIdProperty,$process.Id)
                $windows=[Windows.Automation.AutomationElement]::RootElement.FindAll([Windows.Automation.TreeScope]::Children,$condition)
                foreach($candidate in $windows) {
                    if($candidate.Current.ClassName -eq '#32770' -and -not $candidate.Current.IsOffscreen) { $window=$candidate;break }
                }
                if($null -eq $window) { Start-Sleep -Milliseconds 200;continue }
                $report.guiWindowTitle=$window.Current.Name
            }
            $handle=[IntPtr]$window.Current.NativeWindowHandle
            $popup=[ResumenPrivateGuiNative]::GetLastActivePopup($handle)
            if($popup -ne $handle -and $popup -ne [IntPtr]::Zero -and [ResumenPrivateGuiNative]::IsWindowVisible($popup)) {
                $dialog=[Windows.Automation.AutomationElement]::FromHandle($popup)
                $texts=@($dialog.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)|ForEach-Object {$_.Current.Name}|Where-Object {$_}|Select-Object -First 30)
                $report.guiErrorDialog=(@($dialog.Current.Name)+$texts) -join ' | '
                # Reject the failure, but dismiss its diagnostic prompt and
                # close the aborted wizard so its genuine exit code is retained.
                foreach($id in @('7','1')) {
                    $dismiss=$dialog.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$id))
                    if($null -ne $dismiss -and $dismiss.Current.IsEnabled) { [void][ResumenPrivateGuiNative]::PostMessage([IntPtr]$dismiss.Current.NativeWindowHandle,0xF5,[IntPtr]::Zero,[IntPtr]::Zero);break }
                }
                Start-Sleep -Milliseconds 250
                foreach($id in @('2','1')) {
                    $close=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,$id))
                    if($null -ne $close -and $close.Current.IsEnabled -and $close.Current.Name -match '(?i)cancelar|cerrar|cancel|close') { [void][ResumenPrivateGuiNative]::PostMessage([IntPtr]$close.Current.NativeWindowHandle,0xF5,[IntPtr]::Zero,[IntPtr]::Zero);break }
                }
                [void]$process.WaitForExit(3000)
                throw 'The normal private updater displayed an unexpected modal dialog.'
            }
            $names=@($window.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition)|Where-Object {-not $_.Current.IsOffscreen}|ForEach-Object {$_.Current.Name}|Where-Object {$_}|Select-Object -First 40)
            $snapshot=$names -join ' | '
            $report.guiLastWindowText=$snapshot.Substring(0,[Math]::Min(3000,$snapshot.Length))
            if($snapshot -match '(?i)instalaci[oó]n anulada|installation aborted|no se pudo completar') { throw 'The normal private updater showed an aborted installation page.' }
            $buttonCondition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::AutomationIdProperty,'1')
            $button=$window.FindFirst([Windows.Automation.TreeScope]::Descendants,$buttonCondition)
            if($null -ne $button -and $button.Current.IsEnabled -and -not $button.Current.IsOffscreen) {
                $name=$button.Current.Name -replace '&',''
                $shouldClick=$false
                $phase=''
                if(-not $welcomeClicked -and $name -match '(?i)siguiente|next|instalar|install') {
                    $welcomeClicked=$true;$shouldClick=$true;$phase='welcome-next'
                } elseif($welcomeClicked -and -not $finishClicked) {
                    $ready=$false
                    try { $health=Invoke-RestMethod -Uri ($script:base+'/api/health') -TimeoutSec 2;$ready=$health.ready -eq $true -and $health.version -eq '0.8.1' } catch { }
                    if($ready -and $name -match '(?i)terminar|finalizar|finish') { $finishClicked=$true;$shouldClick=$true;$phase='finish' }
                    elseif($ready -and $name -match '(?i)siguiente|next') { $shouldClick=$true;$phase='completed-next' }
                }
                if($shouldClick) {
                    [void][ResumenPrivateGuiNative]::SetForegroundWindow($handle)
                    if(-not [ResumenPrivateGuiNative]::PostMessage([IntPtr]$button.Current.NativeWindowHandle,0xF5,[IntPtr]::Zero,[IntPtr]::Zero)) { throw 'Could not click the actual Windows installer button.' }
                    $report.guiInteraction+=@{phase=$phase;automationId='1';button=$name;at=[DateTime]::UtcNow.ToString('o')}
                }
            }
            Start-Sleep -Milliseconds 300
            if($finishClicked) { [void]$process.WaitForExit(5000) }
        }
        if(-not $process.HasExited) { throw 'The normal private updater did not finish its actual Windows wizard before the deadline.' }
        $process.WaitForExit()
        $report.guiNSISExitCode=$process.ExitCode
        if($null -eq $process.ExitCode -or $process.ExitCode -ne 0 -or -not $welcomeClicked -or -not $finishClicked) { throw 'The normal wizard did not complete Welcome, update and Finish successfully.' }
        $report.guiWelcomeAndFinishVerified=$true
        $report.guiNoErrorDialog=$true
    } finally {
        if($process.HasExited) { $process.WaitForExit();$report.guiNSISExitCode=$process.ExitCode }
        else {
            $report.guiNSISExitCode=$null
            $report.guiTerminatedByTest=$true
            & taskkill.exe /PID $process.Id /T /F 2>$null|Out-Null
        }
    }
}
function Stop-CurrentInstance {
    $stop=Start-Process -FilePath 'powershell.exe' -ArgumentList ($script:launchArguments+' -Stop') -WindowStyle Hidden -PassThru
    $null=$stop.Handle
    if(-not $stop.WaitForExit(20000)) { throw 'The validation launcher did not acknowledge its shutdown request.' }
    $stop.WaitForExit()
    if($stop.ExitCode -ne 0) { throw 'The validation launcher rejected its shutdown request.' }
    Wait-For { return -not (Get-NetTCPConnection -LocalPort $script:Port -State Listen -ErrorAction SilentlyContinue) } 20 'The owned validation engine did not stop.'
    Wait-For { return -not (Test-Path -LiteralPath $script:runtimePath) } 5 'The previous launcher did not release ownership.'
}
function Start-RepairFixtureEngine {
    $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $script:launchArguments -WindowStyle Hidden -PassThru
    $null=$script:launcher.Handle
    Wait-For { try { return (Health).version -eq '0.8.0' } catch { return $false } } 90 'The old repair fixture engine did not start.'
    Wait-For { return Test-Path -LiteralPath $script:runtimePath } 5 'The repair fixture did not record engine ownership.'
    $record=Get-Content -LiteralPath $script:runtimePath -Raw|ConvertFrom-Json
    if((Get-Process -Id $record.serverPid).Path -ne (Join-Path $script:installDirectory 'runtimes\node\node.exe')) { throw 'The repair fixture is not using its owned installation.' }
    return $record
}
function Set-InstallationLocation([string]$Location) {
    foreach($view in @([Microsoft.Win32.RegistryView]::Registry32,[Microsoft.Win32.RegistryView]::Registry64)) {
        $registry=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,$view)
        try {
            foreach($keyPath in @('Software\Microsoft\Windows\CurrentVersion\Uninstall\ResumenLabs','Software\Classes\resumenlabs')) {
                $key=$null
                try {
                    $key=$registry.CreateSubKey($keyPath)
                    $key.SetValue('InstallLocation',$Location,[Microsoft.Win32.RegistryValueKind]::String)
                } finally { if($key) { $key.Dispose() } }
            }
        } finally { $registry.Dispose() }
    }
}
function Assert-PreservedDataAndRuntimes {
    foreach($path in $script:preserved.Keys) { if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $script:preserved[$path]) { throw 'The updater changed preserved project, checkpoint or stale-installation material.' } }
    foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe')) {
        if((Get-FileHash -LiteralPath (Join-Path $script:installDirectory $relative) -Algorithm SHA256).Hash -ne $script:runtimeHashes[$relative]) { throw 'The application correction changed an installed video runtime.' }
    }
    $processing=Invoke-RestMethod -Uri ($script:base+'/api/projects/'+$script:projectId+'/processing') -TimeoutSec 15
    if($processing.job.status -ne 'interrupted' -or $processing.job.completedBlocks -ne 8) { throw 'The saved interrupted progress changed during a correction scenario.' }
}
function Assert-RefreshedLauncherBackup([string]$OriginalHash) {
    if($script:knownOldLauncherHashes -notcontains $OriginalHash.ToLowerInvariant()) { return }
    if((Get-FileHash -LiteralPath $script:launchScript -Algorithm SHA256).Hash.ToLowerInvariant() -ne $script:repairHashes['launch.ps1'].ToLowerInvariant()) { throw 'A known pristine old launcher was not refreshed to the exact embedded launcher.' }
    $directory=Join-Path $script:installDirectory '.repair-backups'
    $matches=@(Get-ChildItem -LiteralPath $directory -Filter 'launch-*.ps1' -File -ErrorAction SilentlyContinue|Where-Object {(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -eq $OriginalHash.ToLowerInvariant()})
    if($matches.Count -lt 1) { throw 'Refreshing the known old launcher did not preserve its exact original bytes in a backup.' }
    $script:report.launcherRefreshBackupVerified=$true
}

try {
    Check 'Real Windows and pinned verified base installer' {
        if([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT -or -not [Environment]::Is64BitOperatingSystem) { throw 'This validation requires an actual Windows x64 worker.' }
        $script:BaseInstaller=(Resolve-Path -LiteralPath $BaseInstaller).Path
        $script:UpdateInstaller=(Resolve-Path -LiteralPath $UpdateInstaller).Path
        $script:Bundle=(Resolve-Path -LiteralPath $Bundle).Path
        $baseHash=(Get-FileHash -LiteralPath $BaseInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        if($baseHash -ne 'a4ecff4b619a114e488f2d86438a5499c5b3387bc4b6da7808a907257b60aadf') { throw 'The base installer is not the pinned previously verified 0.8.0 artifact.' }
        $report.baseInstallerSha256=$baseHash
        $report.updateInstallerSha256=(Get-FileHash -LiteralPath $UpdateInstaller -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.bundleSha256=(Get-FileHash -LiteralPath $Bundle -Algorithm SHA256).Hash.ToLowerInvariant()
        $report.updateInstallerBytes=(Get-Item -LiteralPath $UpdateInstaller).Length
        if($report.updateInstallerBytes -lt 100000 -or $report.updateInstallerBytes -gt 8MB) { throw 'The private updater is not the expected small application-only executable.' }
        if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) { throw 'The isolated validation port is already in use.' }
        $script:wrapper=Get-Content -LiteralPath ($UpdateInstaller+'.metadata.json') -Raw|ConvertFrom-Json
        if($wrapper.wrapperRevision -lt 5 -or $wrapper.sha256 -ne $report.updateInstallerSha256 -or $wrapper.bundleSha256 -ne $report.bundleSha256) { throw 'The correction wrapper metadata does not identify the tested resilient-launcher executable.' }
        $script:repairHashes=@{}
        foreach($name in @('apply-update.ps1','update-tools.mjs','launch.ps1')) {
            $property=$wrapper.repairFiles.PSObject.Properties[$name]
            if($null -eq $property -or $property.Value -notmatch '^[0-9a-fA-F]{64}$') { throw 'The wrapper does not identify the exact embedded repair files.' }
            $script:repairHashes[$name]=[string]$property.Value
        }
        $report.wrapperRevision=$wrapper.wrapperRevision
        $report.repairFileSha256=$repairHashes
    }
    $testRoot=Join-Path ([IO.Path]::GetTempPath()) ('resumen-private-update-'+[Guid]::NewGuid().ToString('N'))
    $installDirectory=Join-Path $testRoot 'Installed app with spaces'
    $dataDirectory=Join-Path $testRoot 'Existing projects with spaces'
    [IO.Directory]::CreateDirectory($dataDirectory)|Out-Null
    $launchScript=Join-Path $installDirectory 'launch.ps1'
    $runtimePath=Join-Path $dataDirectory ('desktop-runtime-'+$Port+'.json')
    $launchArguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+$launchScript+'" -DataDirectory "'+$dataDirectory+'" -Port '+$Port+' -NoBrowser -NoTray'
    Check 'Strict discovery accepts an ordinary nested file with native directory parents' {
        & {
            Set-StrictMode -Version 2
            . (Join-Path $PSScriptRoot '..\desktop\find-installation.ps1')
            $directory=Join-Path $script:testRoot 'Ordinary discovery regression\nested'
            [IO.Directory]::CreateDirectory($directory)|Out-Null
            $file=Join-Path $directory 'ordinary.txt'
            [IO.File]::WriteAllText($file,'A regular file must remain discoverable under strict mode.')
            $nativeParent=(Get-Item -LiteralPath $file).Directory
            if($nativeParent -isnot [IO.DirectoryInfo] -or $null -ne $nativeParent.PSObject.Properties['PSIsContainer']) { throw 'The discovery regression did not create a native directory parent without provider properties.' }
            if(-not (Test-ResumenOrdinaryPath -Path $file -Leaf)) { throw 'Strict installation discovery rejected an ordinary nested file.' }
            if(Test-ResumenOrdinaryPath -Path (Join-Path $directory 'missing.txt') -Leaf) { throw 'Installation discovery accepted a missing file.' }
            if(Test-ResumenOrdinaryPath -Path $directory -Leaf) { throw 'Installation discovery accepted a directory as an ordinary file.' }
        }
        $report.ordinaryPathDiscoveryVerified=$true
    }
    Check 'Install and start the previously verified 0.8.0 application' {
        Run-Exe $BaseInstaller ('/S /D='+$installDirectory) 600000
        $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appId -ne 'resumen-labs-local-v1' -or $metadata.appVersion -ne '0.8.0' -or $metadata.launcherProtocol -ne 2) { throw 'The old installation does not provide the expected trusted update worker.' }
        $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $launchArguments -WindowStyle Hidden -PassThru
        $null=$script:launcher.Handle
        Wait-For { try { return (Health).version -eq '0.8.0' } catch { return $false } } 90 'The old engine did not start.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The old launcher did not record engine ownership.'
        $script:before=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        $script:beforeServer=Get-Process -Id $script:before.serverPid -ErrorAction Stop
        $null=$script:beforeServer.Handle
        $script:beforeCode=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
    }
    Check 'Seed manual edits and eight interrupted checkpoint preservation fixtures' {
        $id=[Guid]::NewGuid().ToString()
        $script:projectId=$id
        $project=Join-Path $dataDirectory ('projects\'+$id)
        $stamp=[DateTime]::UtcNow.ToString('o')
        $description=@{id=$id;name='Private update preservation fixture';originalName='fixture.mp4';sourceMediaId='source.mp4';duration=7200;resolution=@{width=320;height=180};fps=24;currentStage=3;createdAt=$stamp;updatedAt=$stamp;schemaVersion=1;sizeBytes=1;videoCodec='h264';container='mp4';audioTracks=@()}
        Save-Preserved (Join-Path $project 'project.json') ($description|ConvertTo-Json -Depth 5)
        Save-Preserved (Join-Path $project 'manual-script.txt') 'Manual narration and user corrections must remain unchanged.'
        Save-Preserved (Join-Path $dataDirectory 'models\preserved-model-sentinel.bin') 'Synthetic model preservation sentinel; no real model is loaded.'
        $job=@{status='interrupted';phase='understanding';progress=66;message='Synthetic interrupted checkpoint preservation fixture';blockIndex=8;totalBlocks=12;completedBlocks=8;reusedBlocks=0;updatedAt=$stamp}
        Save-Preserved (Join-Path $project 'processing-job.json') ($job|ConvertTo-Json)
        foreach($index in 1..8) { Save-Preserved (Join-Path $project ('.processing\private-update-check\block-'+$index+'.json')) (@{fixture=$true;index=$index;start=($index-1)*600;end=$index*600;status='completed';manual='Keep original bytes'}|ConvertTo-Json) }
        $script:runtimeHashes=@{}
        foreach($relative in @('runtimes\node\node.exe','runtimes\ffmpeg\bin\ffmpeg.exe','runtimes\ffmpeg\bin\ffprobe.exe','apply-update.ps1','update-tools.mjs','launch.ps1')) { $script:runtimeHashes[$relative]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash }
    }
    Check 'Apply the actual signed private updater executable' {
        Run-Exe $UpdateInstaller ('/S /PORT='+$Port) 240000
        Wait-For { try { return (Health).version -eq '0.8.1' } catch { return $false } } 90 'The private update did not start version 0.8.1.'
        $health=Health
        if($health.app -ne 'Resumen Labs' -or $health.ready -ne $true -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory)) { throw 'The patched engine lost its identity, data directory or working video tools.' }
        $record=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if($record.serverPid -eq $before.serverPid -or -not $beforeServer.WaitForExit(1000)) { throw 'The patch did not replace its previously owned server.' }
        if((Get-Process -Id $record.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'The updated engine is not using its original private Node runtime.' }
        $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
        if($metadata.appVersion -ne '0.8.1' -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -eq $beforeCode) { throw 'The application code or version was not updated.' }
        $report.privateUpdateVerified=$true
        $report.updatedVersion=$health.version
    }
    Check 'Projects, manual edits, checkpoints and installed runtimes retain their exact bytes' {
        foreach($path in $preserved.Keys) { if((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $preserved[$path]) { throw 'The updater changed preserved project or checkpoint material.' } }
        $originalLauncher=$runtimeHashes['launch.ps1']
        Assert-RefreshedLauncherBackup $originalLauncher
        if($knownOldLauncherHashes -contains $originalLauncher.ToLowerInvariant()) { $runtimeHashes['launch.ps1']=$repairHashes['launch.ps1'] }
        foreach($relative in $runtimeHashes.Keys) { if((Get-FileHash -LiteralPath (Join-Path $installDirectory $relative) -Algorithm SHA256).Hash -ne $runtimeHashes[$relative]) { throw 'The private application update replaced a trusted worker or runtime.' } }
        $processing=Invoke-RestMethod -Uri ($base+'/api/projects/'+$projectId+'/processing') -TimeoutSec 15
        if($processing.job.status -ne 'interrupted' -or $processing.job.completedBlocks -ne 8) { throw 'The saved interrupted progress is no longer available through the application.' }
        $report.preservedCheckpointFiles=8
        $report.dataPreserved=$true
    }
    Check 'Updated interface and private-file update API are available' {
        $updates=Invoke-RestMethod -Uri ($base+'/api/updates') -TimeoutSec 15
        if($updates.distribution -ne 'private-file' -or $updates.siteUrl -ne '' -or $updates.currentVersion -ne '0.8.1' -or -not $updates.supported) { throw 'The patched application did not switch to the private update distribution.' }
        $page=Invoke-WebRequest -UseBasicParsing -Uri ($base+'/') -TimeoutSec 10
        $asset=[regex]::Match([string]$page.Content,'src="(/assets/[^"?]+\.js)"')
        if($page.StatusCode -ne 200 -or -not $asset.Success) { throw 'The updated interface is missing.' }
        $scriptAsset=Invoke-WebRequest -UseBasicParsing -Uri ($base+$asset.Groups[1].Value) -TimeoutSec 10
        if($scriptAsset.StatusCode -ne 200 -or $scriptAsset.Headers['Content-Type'] -notmatch '(javascript|ecmascript)') { throw 'The updated interface JavaScript is missing.' }
        $report.distribution=$updates.distribution
    }
    Check 'Private import rejects an invalid local bundle without changing the application' {
        $rejected=$false
        try {
            Invoke-RestMethod -Uri ($base+'/api/updates/import') -Method Post -ContentType 'application/octet-stream' -Body ([Text.Encoding]::UTF8.GetBytes('{"kind":"bad"}')) -TimeoutSec 15|Out-Null
        } catch { if($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -in @(400,422)) { $rejected=$true } else { throw } }
        if(-not $rejected) { Wait-For { return (Invoke-RestMethod -Uri ($base+'/api/updates') -TimeoutSec 10).job.status -eq 'failed' } 10 'The private import accepted or did not reject an invalid file.' }
        if((Health).version -ne '0.8.1') { throw 'An invalid import changed the installed application.' }
        $report.invalidPrivateImportRejected=$true
    }
    $report.scenarios+=@{id='intact-existing-installation';status='passed';fromVersion='0.8.0';toVersion='0.8.1';artifactSha256=$report.updateInstallerSha256}

    foreach($scenario in @(
        @{id='missing-worker';missing=@('apply-update.ps1');stale=$false;running=$true;deleteAfterStart=$false;manualLauncher=$true},
        @{id='missing-worker-and-verifier-stale-registration';missing=@('apply-update.ps1','update-tools.mjs');stale=$true;running=$true;deleteAfterStart=$false},
        @{id='missing-launcher-and-worker-engine-stopped';missing=@('launch.ps1','apply-update.ps1');stale=$false;running=$false;deleteAfterStart=$false},
        @{id='missing-launcher-and-worker-engine-running';missing=@('launch.ps1','apply-update.ps1');stale=$false;running=$true;deleteAfterStart=$true},
        @{id='normal-gui-renamed-cold-missing-launcher-and-worker';missing=@('launch.ps1','apply-update.ps1');stale=$false;running=$false;deleteAfterStart=$false;gui=$true}
    )) {
        Check ('Repair regression: '+$scenario.id) {
            Stop-CurrentInstance
            # Reinstalling the pinned base is test preparation only. The patch
            # itself must leave the existing video runtimes and data intact.
            Run-Exe $BaseInstaller ('/S /D='+$installDirectory) 600000
            Set-InstallationLocation $installDirectory
            $metadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
            if($metadata.appVersion -ne '0.8.0') { throw 'The repair fixture was not reset to the verified old version.' }
            $fixtureCode=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
            if($scenario.ContainsKey('manualLauncher') -and $scenario.manualLauncher) { [IO.File]::AppendAllText($launchScript,"`r`n# Preserve this manual launcher annotation exactly.`r`n",(New-Object Text.UTF8Encoding($false))) }
            $expectedWorkers=@{}
            foreach($name in @('apply-update.ps1','update-tools.mjs','launch.ps1')) { $expectedWorkers[$name]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $name) -Algorithm SHA256).Hash.ToLowerInvariant() }
            $originalLauncher=$expectedWorkers['launch.ps1']
            if($knownOldLauncherHashes -contains $originalLauncher) { $expectedWorkers['launch.ps1']=$repairHashes['launch.ps1'].ToLowerInvariant() }
            $oldRuntime=$null
            if($scenario.deleteAfterStart) { $oldRuntime=Start-RepairFixtureEngine }
            foreach($name in $scenario.missing) {
                Remove-Item -LiteralPath (Join-Path $installDirectory $name) -Force
                $expectedWorkers[$name]=$repairHashes[$name].ToLowerInvariant()
            }
            if($scenario.running -and -not $scenario.deleteAfterStart) { $oldRuntime=Start-RepairFixtureEngine }
            if($scenario.running) {
                if((Health).version -ne '0.8.0') { throw 'The running-engine repair fixture stopped before the correction began.' }
            } else {
                if((Test-Path -LiteralPath $launchScript) -or (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) -or (Test-Path -LiteralPath $runtimePath)) { throw 'The cold repair fixture must have no launcher file, running listener or ownership record.' }
            }
            if($scenario.stale) {
                $script:staleRoot=Join-Path $testRoot 'Stale registration\Resumen Labs'
                Save-Preserved (Join-Path $staleRoot 'installation.json') ([IO.File]::ReadAllText((Join-Path $installDirectory 'installation.json')))
                Save-Preserved (Join-Path $staleRoot 'manual-keep.txt') 'Stale registration must not cause this directory to be changed.'
                Set-InstallationLocation $staleRoot
                $script:staleRegistration=$true
            }
            $previousDataEnvironment=[Environment]::GetEnvironmentVariable('RESUMEN_DATA_DIR','Process')
            $isGui=$scenario.ContainsKey('gui') -and $scenario.gui
            try {
                if(-not $scenario.running) { [Environment]::SetEnvironmentVariable('RESUMEN_DATA_DIR',$dataDirectory,'Process') }
                if($isGui) {
                    $downloadDirectory=Join-Path $testRoot 'Downloaded update with spaces'
                    [IO.Directory]::CreateDirectory($downloadDirectory)|Out-Null
                    $renamedExecutable=Join-Path $downloadDirectory 'Resumen Labs Actualizar (1).exe'
                    Copy-Item -LiteralPath $UpdateInstaller -Destination $renamedExecutable
                    if((Get-FileHash -LiteralPath $renamedExecutable -Algorithm SHA256).Hash.ToLowerInvariant() -ne $report.updateInstallerSha256) { throw 'The renamed GUI executable differs from the exact update artifact.' }
                    $report.guiDownloadBasename=[IO.Path]::GetFileName($renamedExecutable)
                    $report.guiRenamedExecutableVerified=$true
                    Run-GuiExe $renamedExecutable ('/PORT='+$Port) 180
                } else { Run-Exe $UpdateInstaller ('/S /PORT='+$Port) 240000 }
            } finally { [Environment]::SetEnvironmentVariable('RESUMEN_DATA_DIR',$previousDataEnvironment,'Process') }
            Wait-For { try { return (Health).version -eq '0.8.1' } catch { return $false } } 90 'The repair wrapper did not update the actual running installation.'
            Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The corrected launcher did not record engine ownership.'
            $health=Health
            $currentRuntime=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
            if(-not $health.ready -or [IO.Path]::GetFullPath($health.system.dataDirectory) -ne [IO.Path]::GetFullPath($dataDirectory) -or ($oldRuntime -and $currentRuntime.serverPid -eq $oldRuntime.serverPid) -or (Get-Process -Id $currentRuntime.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'The correction did not recover the owned actual engine with its existing data.' }
            $updatedMetadata=Get-Content -LiteralPath (Join-Path $installDirectory 'installation.json') -Raw|ConvertFrom-Json
            if($updatedMetadata.appVersion -ne '0.8.1' -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -eq $fixtureCode) { throw 'The repair did not publish the signed application update.' }
            foreach($name in $expectedWorkers.Keys) {
                if((Get-FileHash -LiteralPath (Join-Path $installDirectory $name) -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedWorkers[$name]) { throw 'A repair helper did not match its exact embedded bytes, or an existing helper was overwritten.' }
            }
            if($scenario.missing -notcontains 'launch.ps1') { Assert-RefreshedLauncherBackup $originalLauncher }
            if($scenario.ContainsKey('manualLauncher') -and $scenario.manualLauncher) { $report.manualLauncherPreservedVerified=$true }
            if($scenario.stale) {
                foreach($name in @('apply-update.ps1','update-tools.mjs','launch.ps1')) { if(Test-Path -LiteralPath (Join-Path $staleRoot $name)) { throw 'The correction wrote a helper into the stale registered directory.' } }
                $report.staleRegistrationRecoveryVerified=$true
            }
            Assert-PreservedDataAndRuntimes
            $report.missingWorkerRepairVerified=$true
            if($scenario.missing -contains 'update-tools.mjs') { $report.missingVerifierRepairVerified=$true }
            if($scenario.missing -contains 'launch.ps1') {
                if($scenario.running) { $report.missingLauncherRunningRepairVerified=$true } else { $report.missingLauncherColdRepairVerified=$true }
            }
            if($isGui) { $report.normalGuiColdRepairVerified=$true }
            $report.scenarios+=@{id=$scenario.id;status='passed';fromVersion='0.8.0';toVersion='0.8.1';missingFiles=$scenario.missing;normalGui=$isGui;engineInitiallyRunning=$scenario.running;inheritedDataDirectoryForColdStart=(-not $scenario.running);staleRegistry=$scenario.stale;staleRegistrationKeys=$(if($scenario.stale){@('uninstall-32','uninstall-64','protocol-32','protocol-64')}else{@()});restoredWorkerSha256=$expectedWorkers;artifactSha256=$report.updateInstallerSha256}
        }
    }
    $report.missingLauncherRepairVerified=$report.missingLauncherColdRepairVerified -and $report.missingLauncherRunningRepairVerified
    Check 'Already-current private correction succeeds without replacing the engine or code' {
        $current=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        $code=(Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash
        $workerHashes=@{}
        foreach($name in @('apply-update.ps1','update-tools.mjs','launch.ps1')) { $workerHashes[$name]=(Get-FileHash -LiteralPath (Join-Path $installDirectory $name) -Algorithm SHA256).Hash }
        Run-Exe $UpdateInstaller ('/S /PORT='+$Port) 120000
        $after=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if((Health).version -ne '0.8.1' -or $after.serverPid -ne $current.serverPid -or $after.launcherPid -ne $current.launcherPid -or (Get-FileHash -LiteralPath (Join-Path $installDirectory 'app\server\src\main.mjs') -Algorithm SHA256).Hash -ne $code) { throw 'An already-current correction replaced a healthy engine or changed application code.' }
        foreach($name in $workerHashes.Keys) { if((Get-FileHash -LiteralPath (Join-Path $installDirectory $name) -Algorithm SHA256).Hash -ne $workerHashes[$name]) { throw 'An already-current correction overwrote an existing helper.' } }
        Assert-PreservedDataAndRuntimes
        $report.alreadyCurrentVerified=$true
        $report.scenarios+=@{id='already-current';status='passed';fromVersion='0.8.1';toVersion='0.8.1';engineRestarted=$false;artifactSha256=$report.updateInstallerSha256}
    }
    Check 'A failed tray dependency keeps the same ready engine alive and acknowledges normal shutdown' {
        Stop-CurrentInstance
        $faultScript=Join-Path $testRoot 'External tray failure wrapper.ps1'
        $faultText=@'
param([string]$LauncherPath,[string]$DataDirectory,[int]$Port)
$ErrorActionPreference='Stop'
function global:Add-Type {
    param([string[]]$AssemblyName)
    if($AssemblyName -contains 'System.Windows.Forms') { throw 'RESUMEN_TEST_TRAY_FAILURE' }
    Microsoft.PowerShell.Utility\Add-Type -AssemblyName $AssemblyName
}
& $LauncherPath -DataDirectory $DataDirectory -Port $Port -NoBrowser -NoErrorDialog
exit $LASTEXITCODE
'@
        [IO.File]::WriteAllText($faultScript,$faultText,(New-Object Text.UTF8Encoding($true)))
        $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "'+$faultScript+'" -LauncherPath "'+$launchScript+'" -DataDirectory "'+$dataDirectory+'" -Port '+$Port
        $faultStarted=[DateTime]::UtcNow
        $script:launcher=Start-Process -FilePath 'powershell.exe' -ArgumentList $arguments -WindowStyle Hidden -PassThru
        $null=$script:launcher.Handle
        Wait-For { try { return (Health).ready -eq $true -and (Health).version -eq '0.8.1' } catch { return $false } } 90 'The tray failure prevented the corrected engine from becoming ready.'
        Wait-For { return Test-Path -LiteralPath $runtimePath } 5 'The fault-injected launcher did not record ownership.'
        $record=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if($record.launcherPid -ne $launcher.Id -or (Get-Process -Id $record.serverPid).Path -ne (Join-Path $installDirectory 'runtimes\node\node.exe')) { throw 'The tray fault did not exercise the actual owned production launcher.' }
        Start-Sleep -Seconds 3
        $stable=Get-Content -LiteralPath $runtimePath -Raw|ConvertFrom-Json
        if(-not (Health).ready -or $stable.serverPid -ne $record.serverPid -or $launcher.HasExited) { throw 'The tray dependency failure stopped or replaced the already-ready engine.' }
        $warning=Join-Path $dataDirectory 'logs\desktop-launcher-error.log'
        if(-not (Test-Path -LiteralPath $warning) -or (Get-Item -LiteralPath $warning).LastWriteTimeUtc -lt $faultStarted -or [IO.File]::ReadAllText($warning) -notmatch 'RESUMEN_TEST_TRAY_FAILURE') { throw 'The actual injected tray error was not preserved in the launcher warning log.' }
        Assert-PreservedDataAndRuntimes
        Stop-CurrentInstance
        if(-not $launcher.WaitForExit(20000)) { throw 'The tray fallback launcher did not acknowledge normal shutdown.' }
        $launcher.WaitForExit()
        if($launcher.ExitCode -ne 0) { throw 'The tray fallback launcher did not exit cleanly after normal shutdown.' }
        $report.trayFailureRecoveryVerified=$true
        $report.trayFailureWarningLogged=$true
        $report.trayFailureStableServerPid=$record.serverPid
        $report.scenarios+=@{id='external-tray-dependency-failure';status='passed';fault='External parent function throws when production launcher requests System.Windows.Forms';readyEnginePreserved=$true;stableSeconds=3;normalShutdownAcknowledged=$true;artifactSha256=$report.updateInstallerSha256}
    }
    $report.success=$true
    $report.windowsExecutionVerified=$true
} catch {
    $report.failedStep=$currentStep
    $detail=([string]$_.Exception.Message) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
    $report.error=$detail.Substring(0,[Math]::Min(2000,$detail.Length))
    if($env:LOCALAPPDATA) {
        try {
            $diagnosticPath=Join-Path $env:LOCALAPPDATA 'ResumenLabs\InstallerCache\last-private-update.ini'
            if(Test-Path -LiteralPath $diagnosticPath -PathType Leaf) {
                $diagnostic=Get-Item -LiteralPath $diagnosticPath
                if($diagnostic.LastWriteTimeUtc -ge $started) {
                    $text=[IO.File]::ReadAllText($diagnosticPath) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
                    $report.privateUpdateErrorIni=$text.Substring(0,[Math]::Min(6000,$text.Length))
                    $report.privateUpdateErrorRecordedAt=$diagnostic.LastWriteTimeUtc.ToString('o')
                }
            }
        } catch { $report.privateUpdateDiagnosticsUnavailable=$true }
        try {
            $executorPath=Join-Path $env:LOCALAPPDATA 'ResumenLabs\InstallerCache\last-private-update-executor.log'
            if((Test-Path -LiteralPath $executorPath -PathType Leaf) -and (Get-Item -LiteralPath $executorPath).LastWriteTimeUtc -ge $started) {
                $text=[IO.File]::ReadAllText($executorPath) -replace 'https?://\S+','[remote URL]' -replace '(?i)(github_pat_[a-z0-9_]+|gh[pousr]_[a-z0-9_]+)','[credential]'
                $report.privateUpdateExecutorLog=$text.Substring([Math]::Max(0,$text.Length-6000))
            }
        } catch { $report.privateUpdateExecutorDiagnosticsUnavailable=$true }
    }
    if($dataDirectory) { $status=Join-Path $dataDirectory 'updates\status.json';if(Test-Path -LiteralPath $status) { $report.updateStatus=Get-Content -LiteralPath $status -Raw|ConvertFrom-Json } }
    Write-Warning $report.error
} finally {
    if($testRoot) {
        if($staleRegistration) { try { Set-InstallationLocation $installDirectory } catch { $report.registryCleanupError=$true;$report.success=$false } }
        try {
            if(Test-Path -LiteralPath $launchScript) {
                $stop=Start-Process -FilePath 'powershell.exe' -ArgumentList ($launchArguments+' -Stop') -WindowStyle Hidden -PassThru
                [void]$stop.WaitForExit(20000)
                Wait-For { return -not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) } 20 'The test engine did not stop.'
            }
        } catch { $report.cleanupError='The owned validation application did not close normally.'; $report.success=$false }
        if($launcher -and -not $launcher.HasExited) { & taskkill.exe /PID $launcher.Id /T /F 2>$null|Out-Null }
        if(-not $KeepTestDirectory -and (Test-Path -LiteralPath $testRoot)) { Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $report.finishedAt=[DateTime]::UtcNow.ToString('o')
    $report.elapsedMs=[long]([DateTime]::UtcNow-$started).TotalMilliseconds
    $target=[IO.Path]::GetFullPath($ReportPath)
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))|Out-Null
    [IO.File]::WriteAllText($target,($report|ConvertTo-Json -Depth 10),(New-Object Text.UTF8Encoding($false)))
}
if(-not $report.success) { exit 1 }
# Start-Process does not set the caller's LASTEXITCODE. Return success explicitly
# after every assertion, cleanup and report write has completed.
exit 0
