[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string]$InstallDir,
    [Parameter(Mandatory=$true)][string]$DataDirectory,
    [Parameter(Mandatory=$true)][int]$Port,
    [Parameter(Mandatory=$true)][string]$PackagePath,
    [Parameter(Mandatory=$true)][string]$EnvelopePath,
    [switch]$NoTray
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$data = [IO.Path]::GetFullPath($DataDirectory).TrimEnd('\')
$stateFile = Join-Path $data 'updates\status.json'
$workspace = $null
$mutex = $null
$mutexOwned = $false
$oldServer = $null
$oldLauncher = $null
$newLauncher = $null
$stopped = $false
$published = $false
$catalogPublished = $false
$metadataPublished = $false
$targetVersion = $null
$oldVersion = $null
$node = Join-Path $root 'runtimes\node\node.exe'
$launcher = Join-Path $root 'launch.ps1'
$recordFile = Join-Path $data ('desktop-runtime-' + $Port + '.json')
$baseUrl = 'http://127.0.0.1:' + $Port

function Write-State([string]$Status,[string]$Message,[int]$Progress) {
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($stateFile)) | Out-Null
    $value = @{status=$Status;message=$Message;progress=$Progress;bytes=0;totalBytes=$null;version=$targetVersion;workerPid=$PID;updatedAt=[DateTime]::UtcNow.ToString('o')}
    if(-not $targetVersion) { $value.Remove('version') }
    $temporary = $stateFile + '.' + [Guid]::NewGuid().ToString('N') + '.tmp'
    [IO.File]::WriteAllText($temporary,($value|ConvertTo-Json),(New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $temporary -Destination $stateFile -Force
}

function Assert-OrdinaryTree([string]$Directory) {
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    $pending.Push($Directory)
    while($pending.Count) {
        $item = Get-Item -LiteralPath $pending.Pop() -Force
        if($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Hay enlaces dentro de la instalación. No se reemplazaron archivos.' }
        if($item.PSIsContainer) {
            foreach($child in @(Get-ChildItem -LiteralPath $item.FullName -Force)) { $pending.Push($child.FullName) }
        }
    }
}

function Move-Retry([string]$From,[string]$To) {
    for($attempt=0;$attempt -lt 12;$attempt++) {
        try { Move-Item -LiteralPath $From -Destination $To -ErrorAction Stop;return } catch {
            if($attempt -eq 11) { throw }
            Start-Sleep -Milliseconds 250
        }
    }
}

function Read-Health {
    try { return Invoke-RestMethod -UseBasicParsing -Uri ($baseUrl+'/api/health') -TimeoutSec 3 } catch { return $null }
}

function Start-Launcher {
    $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$launcher+'" -DataDirectory "'+$data+'" -Port '+$Port+' -NoBrowser -NoErrorDialog'
    if($NoTray) { $arguments += ' -NoTray' }
    return Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WindowStyle Hidden -PassThru
}

function Stop-Launcher {
    $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$launcher+'" -DataDirectory "'+$data+'" -Port '+$Port+' -NoBrowser -NoTray -Stop'
    $process=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WindowStyle Hidden -PassThru
    try { if(-not $process.WaitForExit(10000) -or $process.ExitCode -ne 0) { throw 'No se pudo solicitar el cierre del estudio.' } } finally { $process.Dispose() }
}

function Wait-Ready([string]$Version,[Diagnostics.Process]$Process) {
    $until=[DateTime]::UtcNow.AddSeconds(75)
    do {
        if($Process.HasExited) { return $false }
        $health=Read-Health
        if($health -and $health.app -eq 'Resumen Labs' -and $health.version -eq $Version -and $health.ready -eq $true -and [IO.Path]::GetFullPath($health.system.dataDirectory).TrimEnd('\') -eq $data) {
            # HTTP readiness precedes the launcher's ownership record. Do not
            # finish an update while the record still identifies the old PID.
            try {
                $current=Get-Content -LiteralPath $recordFile -Raw | ConvertFrom-Json
                $server=Get-Process -Id $current.serverPid -ErrorAction Stop
                if($current.launcherPid -eq $Process.Id -and $current.installDirectory -eq $root -and $current.dataDirectory -eq $data -and $current.port -eq $Port -and $server.Path -eq $node -and $server.StartTime.ToUniversalTime().Ticks -eq ([DateTimeOffset]$current.startedAt).UtcDateTime.Ticks) { return $true }
            } catch { }
        }
        Start-Sleep -Milliseconds 500
    } while([DateTime]::UtcNow -lt $until)
    return $false
}

function Archive-Workspace {
    if(-not $script:workspace) { return }
    $history=Join-Path $data ('updates\history\'+[IO.Path]::GetFileName($script:workspace))
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($history)) | Out-Null
    try { Move-Retry $script:workspace $history;$script:workspace=$null } catch { } # Keep the backup in place if moving it is unavailable.
}

try {
    foreach($moduleName in @('Microsoft.PowerShell.Utility','Microsoft.PowerShell.Management','CimCmdlets')) {
        Import-Module -Name "$PSHOME\Modules\$moduleName\$moduleName.psd1" -Force -ErrorAction Stop
    }
    if(-not [Environment]::Is64BitOperatingSystem -or $Port -lt 1024 -or $Port -gt 65535) { throw 'La configuración local de actualización no es válida.' }
    foreach($value in @($root,$data,$PackagePath,$EnvelopePath)) { if($value -match '[\r\n"]') { throw 'Una ruta de actualización no es válida.' } }
    if($root -eq [IO.Path]::GetPathRoot($root).TrimEnd('\') -or $root -eq $data -or $data.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Los proyectos deben estar fuera de los archivos del programa.' }
    if([IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\') -ne $root) { throw 'El actualizador no pertenece a la instalación seleccionada.' }
    Assert-OrdinaryTree $root
    $record=Get-Content -LiteralPath (Join-Path $root 'installation.json') -Raw | ConvertFrom-Json
    if($record.appId -ne 'resumen-labs-local-v1' -or $record.schemaVersion -ne 1 -or $record.launcherProtocol -ne 2) { throw 'Esta instalación necesita preparar el motor una vez antes de actualizar desde la web.' }
    $identity=[Security.Cryptography.SHA256]::Create()
    try { $key=([BitConverter]::ToString($identity.ComputeHash([Text.Encoding]::UTF8.GetBytes($root.ToLowerInvariant())))).Replace('-','').Substring(0,24) } finally { $identity.Dispose() }
    $mutex=[Threading.Mutex]::new($false,('Local\ResumenLabs-Update-'+$key))
    try { $mutexOwned=$mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mutexOwned=$true }
    if(-not $mutexOwned) { throw 'Ya hay una actualización en curso para este estudio.' }
    Write-State 'applying' 'Comprobando la firma y los archivos de la actualización…' 10
    $workspace=Join-Path $root ('.update-work-'+[Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($workspace) | Out-Null
    $candidate=Join-Path $workspace 'candidate'
    $resultPath=Join-Path $workspace 'verification.json'
    $errorPath=Join-Path $workspace 'verification-error.txt'
    $arguments='"'+(Join-Path $root 'update-tools.mjs')+'" stage --package "'+[IO.Path]::GetFullPath($PackagePath)+'" --envelope "'+[IO.Path]::GetFullPath($EnvelopePath)+'" --destination "'+$candidate+'"'
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName=$node;$info.Arguments=$arguments;$info.UseShellExecute=$false;$info.CreateNoWindow=$true
    $info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
    $verification=New-Object Diagnostics.Process
    $verification.StartInfo=$info
    try {
        if(-not $verification.Start()) { throw 'No se pudo iniciar la comprobación de la actualización.' }
        $outputTask=$verification.StandardOutput.ReadToEndAsync();$errorTask=$verification.StandardError.ReadToEndAsync()
        if(-not $verification.WaitForExit(60000)) { $verification.Kill();throw 'La comprobación de la actualización tardó demasiado. No se cambiaron archivos.' }
        $verification.WaitForExit()
        $verificationOutput=[string]$outputTask.Result;$verificationError=[string]$errorTask.Result
        [IO.File]::WriteAllText($resultPath,$verificationOutput,(New-Object Text.UTF8Encoding($false)))
        [IO.File]::WriteAllText($errorPath,$verificationError,(New-Object Text.UTF8Encoding($false)))
        if($verification.ExitCode -ne 0) { throw ('No se aceptó la actualización (código '+$verification.ExitCode+'). '+$verificationError.Trim()) }
    } finally { $verification.Dispose() }
    $verified=Get-Content -LiteralPath $resultPath -Raw | ConvertFrom-Json
    $targetVersion=[string]$verified.manifest.version
    $oldVersion=[string]$record.appVersion
    if([version]$targetVersion -le [version]$oldVersion) { throw 'La actualización no es posterior a la versión instalada.' }
    $catalog=Get-Content -LiteralPath (Join-Path $candidate 'desktop\runtime-catalog.json') -Raw | ConvertFrom-Json
    if($catalog.components.node.version -ne $record.runtimes.node.version -or $catalog.components.ffmpeg.version -ne $record.runtimes.ffmpeg.version) { throw 'Esta versión necesita herramientas nuevas. El estudio actual se conservó.' }
    if(-not (Test-Path -LiteralPath $recordFile -PathType Leaf)) { throw 'No se encontró la instancia del estudio que solicitó la actualización.' }
    $runtime=Get-Content -LiteralPath $recordFile -Raw | ConvertFrom-Json
    if($runtime.installDirectory -ne $root -or $runtime.dataDirectory -ne $data -or $runtime.port -ne $Port) { throw 'La instancia del estudio no coincide con esta actualización.' }
    $oldServer=Get-Process -Id $runtime.serverPid -ErrorAction Stop
    $details=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$oldServer.Id)
    $entry=Join-Path $root 'app\server\src\main.mjs'
    if($oldServer.Path -ne $node -or $oldServer.StartTime.ToUniversalTime().ToString('o') -ne $runtime.startedAt -or -not $details.CommandLine -or $details.CommandLine.IndexOf($entry,[StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'No se pudo comprobar la propiedad del motor. No se detuvo otro proceso.' }
    $oldLauncher=Get-Process -Id $runtime.launcherPid -ErrorAction Stop
    $launcherDetails=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$oldLauncher.Id)
    if(-not $launcherDetails.CommandLine -or $launcherDetails.CommandLine.IndexOf($launcher,[StringComparison]::OrdinalIgnoreCase) -lt 0) { throw 'No se pudo comprobar la instancia que abrió el motor.' }
    foreach($other in @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe'")) {
        if($other.ProcessId -ne $oldServer.Id -and $other.ExecutablePath -eq $node -and $other.CommandLine -and $other.CommandLine.IndexOf($entry,[StringComparison]::OrdinalIgnoreCase) -ge 0) { throw 'Hay otro proyecto abierto con esta instalación. Cierra esa instancia antes de actualizar.' }
    }
    Copy-Item -LiteralPath (Join-Path $root 'runtime-catalog.json') -Destination (Join-Path $workspace 'previous-catalog.json')
    Copy-Item -LiteralPath (Join-Path $root 'installation.json') -Destination (Join-Path $workspace 'previous-installation.json')
    Write-State 'applying' 'Guardando el estudio y cerrando su motor para actualizar…' 35
    Stop-Launcher
    $stopped=$true
    if(-not $oldServer.WaitForExit(45000) -or -not $oldLauncher.WaitForExit(15000)) { throw 'El estudio no terminó de cerrarse. Los archivos anteriores se conservan.' }
    Write-State 'applying' 'Actualizando la aplicación; tus películas y modelos permanecen en su carpeta…' 55
    Move-Retry (Join-Path $root 'app') (Join-Path $workspace 'previous-app')
    $published=$true
    Move-Retry $candidate (Join-Path $root 'app')
    Copy-Item -LiteralPath (Join-Path $root 'app\desktop\runtime-catalog.json') -Destination (Join-Path $root 'runtime-catalog.json') -Force
    $catalogPublished=$true
    $record.appVersion=$targetVersion
    $record | Add-Member -NotePropertyName updatedAt -NotePropertyValue ([DateTime]::UtcNow.ToString('o')) -Force
    $metadata=Join-Path $workspace 'next-installation.json'
    [IO.File]::WriteAllText($metadata,($record|ConvertTo-Json -Depth 10),(New-Object Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $metadata -Destination (Join-Path $root 'installation.json') -Force
    $metadataPublished=$true
    Write-State 'applying' 'Abriendo y comprobando la nueva versión del estudio…' 80
    $newLauncher=Start-Launcher
    if(-not (Wait-Ready $targetVersion $newLauncher)) { throw 'La nueva versión no pudo abrirse correctamente.' }
    Archive-Workspace
    Write-State 'completed' 'Actualización completada. El estudio y tus proyectos están disponibles.' 100
    exit 0
} catch {
    $failure=[string]$_.Exception.Message
    if($published -and $workspace) {
        try {
            Stop-Launcher
            if($newLauncher -and -not $newLauncher.HasExited -and -not $newLauncher.WaitForExit(20000)) { throw 'La nueva instancia no terminó de cerrarse.' }
            if(Test-Path -LiteralPath (Join-Path $root 'app')) { Move-Retry (Join-Path $root 'app') (Join-Path $workspace 'rejected-app') }
            Move-Retry (Join-Path $workspace 'previous-app') (Join-Path $root 'app')
            if($catalogPublished) { Copy-Item -LiteralPath (Join-Path $workspace 'previous-catalog.json') -Destination (Join-Path $root 'runtime-catalog.json') -Force }
            if($metadataPublished) { Copy-Item -LiteralPath (Join-Path $workspace 'previous-installation.json') -Destination (Join-Path $root 'installation.json') -Force }
            $recovered=Start-Launcher
            if(-not (Wait-Ready $oldVersion $recovered)) { throw 'La versión anterior se restauró, pero necesita volver a abrirse.' }
            $failure+=' Se restauró y abrió la versión anterior.'
            Archive-Workspace
        } catch { $failure+=' La recuperación necesita revisión: '+$_.Exception.Message }
    } elseif($stopped -and $oldVersion) {
        try { if(-not $oldServer -or $oldServer.HasExited) { $recovered=Start-Launcher;[void](Wait-Ready $oldVersion $recovered) } } catch { }
    }
    try { Write-State 'failed' ('No se pudo completar la actualización. '+$failure+' Tus proyectos y modelos se conservan.') 0 } catch { }
    exit 1
} finally {
    if($workspace -and -not $published -and (Test-Path -LiteralPath $workspace)) { Remove-Item -LiteralPath $workspace -Recurse -Force -ErrorAction SilentlyContinue }
    if($mutexOwned -and $mutex) { try { $mutex.ReleaseMutex() } catch { } }
    if($mutex) { $mutex.Dispose() }
}
