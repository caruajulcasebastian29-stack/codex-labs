[CmdletBinding(PositionalBinding=$false)]
param(
    [string]$DataDirectory = '',
    [int]$Port = 3711,
    [switch]$NoBrowser,
    [switch]$NoTray,
    [switch]$NoErrorDialog,
    [switch]$Stop,
    [Parameter(ValueFromRemainingArguments=$true)][string[]]$IgnoredProtocolArguments
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$installRoot = $PSScriptRoot
if (-not $DataDirectory) {
    $DataDirectory = if ($env:RESUMEN_DATA_DIR) { $env:RESUMEN_DATA_DIR } else { Join-Path $env:APPDATA 'ResumenLabs' }
}
$DataDirectory = [IO.Path]::GetFullPath($DataDirectory)
$baseUrl = 'http://127.0.0.1:' + $Port
$server = $null
$mutex = $null
$created = $false
$tray = $null
$timer = $null
$recordPath = $null
$shutdownToken = $null
$serverOwned = $false
$stopEvent = $null
$stopping = $false
$restartCount = 0
$maximumRestarts = 3
$engineStartedHere = $false
$engineFailure = $false

function Write-LauncherLog([string]$Message,$Failure=$null) {
    try {
        $folder=Join-Path $DataDirectory 'logs'
        [IO.Directory]::CreateDirectory($folder)|Out-Null
        $file=Join-Path $folder 'desktop-launcher-error.log'
        if((Test-Path -LiteralPath $file) -and (Get-Item -LiteralPath $file).Length -gt 65536){Move-Item -LiteralPath $file -Destination ($file+'.previous') -Force}
        $detail=$Message
        if($Failure){$detail+=' '+[string]$Failure.Exception.Message+"`n"+[string]$Failure.ScriptStackTrace}
        $detail=$detail -replace '(?i)(token|nonce|authorization)\s*[:=]\s*\S+','$1=[redactado]' -replace '\b[a-fA-F0-9]{64}\b','[redactado]'
        if($detail.Length -gt 6000){$detail=$detail.Substring(0,6000)}
        [IO.File]::AppendAllText($file,([DateTime]::UtcNow.ToString('o')+' '+$detail+"`n"),(New-Object Text.UTF8Encoding($false)))
    } catch { }
}

function Request-Local([string]$Route, [string]$Method = 'GET', $Body = $null, $Headers = @{}) {
    $arguments = @{ Uri = ($baseUrl + $Route); Method = $Method; TimeoutSec = 3; UseBasicParsing = $true; Headers = $Headers }
    if ($null -ne $Body) { $arguments.Body = ($Body | ConvertTo-Json -Compress); $arguments.ContentType = 'application/json' }
    return Invoke-RestMethod @arguments
}

function Open-Application {
    if (-not $NoBrowser) {
        try { Start-Process -FilePath $baseUrl | Out-Null }
        catch { Write-LauncherLog ('No se pudo abrir el navegador. El motor local sigue disponible en '+$baseUrl+'.') $_ }
    }
}

function Stop-OwnedServer {
    # Latch the intent before looking at HasExited: shutdown can race a crash.
    $script:stopping = $true
    if (-not $server -or -not $serverOwned) { return }
    try {
        if ($server.HasExited) { return }
        if ($shutdownToken) {
            try { Request-Local '/api/system/shutdown' 'POST' @{} @{ 'x-resumen-launch-token' = $shutdownToken } | Out-Null } catch { }
        }
        if (-not $server.WaitForExit(12000)) {
            # A recovered orphan has no token in this process. Cancel its own
            # jobs first, rather than leave media children running after exit.
            try {
                try { Request-Local '/api/components/cancel' 'POST' @{} | Out-Null } catch { }
                $projects = Request-Local '/api/projects'
                foreach ($project in $projects.projects) {
                    foreach ($kind in @('processing', 'analysis', 'story', 'script', 'voice', 'montage', 'vision', 'highlights')) {
                        try { Request-Local ('/api/projects/' + $project.id + '/' + $kind + '/cancel') 'POST' @{} | Out-Null } catch { }
                    }
                }
            } catch { }
            Start-Sleep -Milliseconds 500
            if (-not $server.HasExited) {
                # The process identity was verified above or this launcher
                # started it. Stop only this owned tree, including its local
                # model/media children; never enumerate or kill other Node apps.
                & taskkill.exe /PID $server.Id /T /F 2>$null | Out-Null
            }
        }
    } catch { }
}

function Test-LauncherStopping {
    return ($script:stopping -or ($stopEvent -and $stopEvent.WaitOne(0)))
}

function Write-RuntimeRecord([bool]$Ready = $false) {
    $runtime = @{ schemaVersion = 1; launcherPid = $PID; serverPid = $server.Id; startedAt = $server.StartTime.ToUniversalTime().ToString('o'); installDirectory = $installRoot; dataDirectory = $DataDirectory; port = $Port; ready = $Ready }
    $pending = $recordPath + '.' + $PID + '.tmp'
    try {
        [IO.File]::WriteAllText($pending, ($runtime | ConvertTo-Json), (New-Object Text.UTF8Encoding($false)))
        Move-Item -LiteralPath $pending -Destination $recordPath -Force
    } finally { if (Test-Path -LiteralPath $pending) { Remove-Item -LiteralPath $pending -Force } }
}

function Start-OwnedEngine {
    if (Test-LauncherStopping) { return }
    $logs = Join-Path $DataDirectory 'logs'
    [IO.Directory]::CreateDirectory($logs) | Out-Null
    $stdout = Join-Path $logs 'desktop-engine.log'
    $stderr = Join-Path $logs 'desktop-engine-error.log'
    # Keep the first failure as well as all three recovery attempts.
    foreach ($file in @($stdout, $stderr)) {
        for ($generation = 3; $generation -ge 1; $generation--) {
            $source = if ($generation -eq 1) { $file + '.previous' } else { $file + '.previous.' + $generation }
            if (Test-Path -LiteralPath $source) { Move-Item -LiteralPath $source -Destination ($file + '.previous.' + ($generation + 1)) -Force }
        }
        if (Test-Path -LiteralPath $file) { Move-Item -LiteralPath $file -Destination ($file + '.previous') -Force }
    }
    $bytes = New-Object byte[] 32
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $script:shutdownToken = ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
    $env:RESUMEN_SHUTDOWN_TOKEN = $shutdownToken
    $env:RESUMEN_DATA_DIR = $DataDirectory
    $env:RESUMEN_INSTALL_DIR = $installRoot
    $env:RESUMEN_RUNTIME_CATALOG_PATH = Join-Path $installRoot 'runtime-catalog.json'
    $env:ENGINE_PORT = [string]$Port
    $env:RESUMEN_LAUNCH_NO_TRAY = if($NoTray) { '1' } else { '0' }
    $env:FFMPEG_PATH = $record.runtimes.ffmpeg.path
    $env:FFPROBE_PATH = $record.runtimes.ffmpeg.ffprobe
    $env:OLLAMA_MODELS = Join-Path $DataDirectory 'models\ollama'
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    try {
        # The event remains latched across waits and process creation. If a stop
        # arrives during Start-Process, immediately close only this new child.
        if (Test-LauncherStopping) { return }
        $script:server = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory (Join-Path $installRoot 'app') -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
        $script:serverOwned = $true
        $script:engineStartedHere = $true
        $null = $server.Handle
        # Ownership is available immediately for an installer stop. Consumers
        # must distinguish this from a startup whose health we have verified.
        Write-RuntimeRecord $false
    } finally { Remove-Item Env:RESUMEN_SHUTDOWN_TOKEN -ErrorAction SilentlyContinue }
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    do {
        if (Test-LauncherStopping) { Stop-OwnedServer; return }
        if ($server.HasExited) { throw ('El motor no pudo iniciarse (código ' + $server.ExitCode + '). Puedes consultar el diagnóstico en ' + $stderr) }
        $healthy = $false
        try {
            $health = Request-Local '/api/health'
            $healthy = ($health.app -eq 'Resumen Labs' -and [IO.Path]::GetFullPath($health.system.dataDirectory) -eq $DataDirectory)
        } catch { }
        if ($healthy) {
            if (Test-LauncherStopping) { Stop-OwnedServer; return }
            # Publish the completed health check before handing control to the
            # supervisor. A failed first startup still exits directly.
            Write-RuntimeRecord $true
            return
        }
        if ($stopEvent.WaitOne(500)) { Stop-OwnedServer; return }
    } while ([DateTime]::UtcNow -lt $deadline)
    throw 'El motor está tardando demasiado en responder. Cierra la aplicación y vuelve a abrirla.'
}

function Recover-OwnedEngine {
    # An attached orphan has verified ownership for shutdown, but this launcher
    # did not start it and cannot safely recreate its unknown configuration.
    if ((Test-LauncherStopping) -or -not $engineStartedHere -or -not $serverOwned -or -not $server.HasExited -or $null -eq $server.ExitCode -or $server.ExitCode -eq 0) { return $false }
    while ($script:restartCount -lt $maximumRestarts) {
        $script:restartCount++
        Write-LauncherLog ('El motor local terminó inesperadamente con código ' + $server.ExitCode + '. Recuperación ' + $restartCount + ' de ' + $maximumRestarts + '; los trabajos interrumpidos requieren Retomar.')
        if (Test-LauncherStopping) { return $false }
        if ($stopEvent.WaitOne(1000 * $restartCount)) { return $false }
        try {
            Start-OwnedEngine
            if (Test-LauncherStopping) { Stop-OwnedServer; return $false }
            if (-not $server.HasExited) {
                Write-LauncherLog 'El motor local vuelve a estar disponible. Abre Resumen Labs y pulsa Retomar para continuar el trabajo interrumpido.'
                return $true
            }
        } catch {
            Write-LauncherLog 'No se pudo recuperar el motor local.' $_
            if ((Test-LauncherStopping) -or -not $server.HasExited -or $null -eq $server.ExitCode -or $server.ExitCode -eq 0) { break }
        }
    }
    if (-not (Test-LauncherStopping)) {
        $script:engineFailure = $true
        Write-LauncherLog ('No se pudo recuperar Resumen Labs. Abre de nuevo el acceso directo Resumen Labs. Si vuelve a fallar, consulta ' + (Join-Path $DataDirectory 'logs\desktop-engine-error.log') + '. Tus trabajos no se reanudaron automáticamente.')
        if ($script:tray) {
            try { $tray.ShowBalloonTip(10000, 'Resumen Labs necesita volver a abrirse', 'Abre el acceso directo Resumen Labs. Consulta el diagnóstico en la carpeta logs de tus datos.', [Windows.Forms.ToolTipIcon]::Error) } catch { }
        }
    }
    return $false
}

function Wait-Headless {
    while ($true) {
        if (Test-LauncherStopping) { Stop-OwnedServer; break }
        if (-not $server.WaitForExit(250)) { continue }
        if (Recover-OwnedEngine) { continue }
        break
    }
    if (-not $server.HasExited) { throw 'El motor no pudo terminar de guardar sus avances.' }
    if (Test-LauncherStopping) { return 0 }
    if ($engineFailure) { [Console]::Error.WriteLine('Resumen Labs no pudo recuperar el motor. Abre su acceso directo; consulta los registros en ' + (Join-Path $DataDirectory 'logs') + '.'); return 1 }
    return $server.ExitCode
}

function Close-Tray {
    if($script:timer){try{$script:timer.Stop();$script:timer.Dispose()}catch{};$script:timer=$null}
    if($script:tray){try{$script:tray.Visible=$false;$script:tray.Dispose()}catch{};$script:tray=$null}
}

try {
    # Use the native Windows PowerShell modules even when the caller supplied
    # another PowerShell edition's module search path.
    foreach ($moduleName in @('Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Management', 'CimCmdlets')) {
        Import-Module -Name "$PSHOME\Modules\$moduleName\$moduleName.psd1" -Force -ErrorAction Stop
    }
    if ($Port -lt 1024 -or $Port -gt 65535) { throw 'El puerto local de Resumen Labs no es válido.' }
    [IO.Directory]::CreateDirectory($DataDirectory) | Out-Null
    $identity = [Text.Encoding]::UTF8.GetBytes(($installRoot.ToLowerInvariant() + '|' + $DataDirectory.ToLowerInvariant() + '|' + $Port))
    $digest = [Security.Cryptography.SHA256]::Create()
    try { $key = ([BitConverter]::ToString($digest.ComputeHash($identity))).Replace('-', '').Substring(0, 24) } finally { $digest.Dispose() }
    $stopEventName = 'Local\ResumenLabs-Stop-' + $key
    if ($Stop) {
        $existing = $null
        try {
            if ([Threading.EventWaitHandle]::TryOpenExisting($stopEventName, [ref]$existing)) {
                [void]$existing.Set()
            }
        } finally { if ($existing) { $existing.Dispose() } }
        exit 0
    }
    $mutex = [Threading.Mutex]::new($true, ('Local\ResumenLabs-' + $key), [ref]$created)
    if (-not $created) { Open-Application; exit 0 }
    $stopEvent = [Threading.EventWaitHandle]::new($false, [Threading.EventResetMode]::ManualReset, $stopEventName)

    $record = Get-Content -LiteralPath (Join-Path $installRoot 'installation.json') -Raw | ConvertFrom-Json
    if ($record.appId -ne 'resumen-labs-local-v1') { throw 'No se reconoce esta instalación. Vuelve a abrir el instalador de Resumen Labs.' }
    $node = Join-Path $installRoot 'runtimes\node\node.exe'
    $entry = Join-Path $installRoot 'app\server\src\main.mjs'
    if (-not (Test-Path -LiteralPath $node) -or -not (Test-Path -LiteralPath $entry)) { throw 'Falta un archivo de la aplicación. Vuelve a abrir el instalador para repararla; tus proyectos se conservan.' }
    $recordPath = Join-Path $DataDirectory ('desktop-runtime-' + $Port + '.json')

    # A record is only reusable if PID, process start time, executable and entry
    # match this installation. Never attach to or stop an unrelated Node process.
    if (Test-Path -LiteralPath $recordPath) {
        try {
            $previous = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
            if ($previous.installDirectory -eq $installRoot -and $previous.port -eq $Port) {
                $candidate = Get-Process -Id $previous.serverPid -ErrorAction Stop
                $details = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + $candidate.Id)
                if ($candidate.Path -eq $node -and $candidate.StartTime.ToUniversalTime().ToString('o') -eq $previous.startedAt -and $details.CommandLine -and $details.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
                    $health = Request-Local '/api/health'
                    if ($health.app -eq 'Resumen Labs' -and [IO.Path]::GetFullPath($health.system.dataDirectory) -eq $DataDirectory) { $server = $candidate; $serverOwned = $true }
                }
            }
        } catch { }
    }

    if (-not $server) {
        try {
            $health = Request-Local '/api/health'
            if ($health) { throw 'El puerto local ya está ocupado. Cierra la otra instancia desde su icono junto al reloj y vuelve a abrir Resumen Labs.' }
        } catch {
            if ($_.Exception.Message -like 'El puerto local*') { throw }
        }
        Start-OwnedEngine
        if (Test-LauncherStopping) { exit 0 }
    } else { Write-RuntimeRecord $true }

    Open-Application
    if ($NoTray) {
        exit (Wait-Headless)
    }

    $trayFailed=$false
    try {
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        [Windows.Forms.Application]::EnableVisualStyles()
        $tray = New-Object Windows.Forms.NotifyIcon
        $tray.Text = 'Resumen Labs'
        $tray.Icon = [Drawing.SystemIcons]::Application
        $menu = New-Object Windows.Forms.ContextMenuStrip
        $openItem = $menu.Items.Add('Abrir Resumen Labs')
        $openItem.add_Click({ Open-Application })
        $exitItem = $menu.Items.Add('Salir y detener el motor')
        $exitItem.add_Click({
            $tray.Visible = $false
            Stop-OwnedServer
            [Windows.Forms.Application]::Exit()
        })
        $tray.ContextMenuStrip = $menu
        $tray.add_DoubleClick({ Open-Application })
        $tray.Visible = $true
        $timer = New-Object Windows.Forms.Timer
        $timer.Interval = 1000
        $timer.add_Tick({
            if ($stopEvent.WaitOne(0)) { $tray.Visible = $false; Stop-OwnedServer; [Windows.Forms.Application]::Exit(); return }
            if ($server.HasExited) {
                # The same synchronous supervisor is used without a tray. No
                # event handler or background job can start a second engine.
                if (Recover-OwnedEngine) { return }
                $tray.Visible = $false; [Windows.Forms.Application]::Exit()
            }
        })
        $timer.Start()
        [Windows.Forms.Application]::Run()
    } catch {
        $trayFailed=$true
        Write-LauncherLog 'No se pudo mantener el icono de bandeja. El mismo motor seguirá disponible sin ese icono.' $_
    } finally { Close-Tray }
    if ($engineFailure) { exit 1 }
    if($trayFailed -or (-not $server.HasExited -and -not $stopEvent.WaitOne(0))){
        exit (Wait-Headless)
    }
} catch {
    $message = 'Resumen Labs no pudo abrirse. ' + $_.Exception.Message
    Write-LauncherLog $message $_
    # An updater owns its restart deadline and recovery. A modal startup error
    # would prevent that worker from closing this launcher and restoring the
    # previous application. Successful launches still retain their tray icon.
    if ($NoTray -or $NoErrorDialog) { [Console]::Error.WriteLine($message) }
    else {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.MessageBox]::Show($message, 'Resumen Labs', [Windows.Forms.MessageBoxButtons]::OK, [Windows.Forms.MessageBoxIcon]::Error) | Out-Null
    }
    exit 1
} finally {
    if ($created) {
        Stop-OwnedServer
        if ($recordPath -and (Test-Path -LiteralPath $recordPath)) {
            try {
                $current = Get-Content -LiteralPath $recordPath -Raw | ConvertFrom-Json
                if ($current.launcherPid -eq $PID) { Remove-Item -LiteralPath $recordPath -Force }
            } catch { }
        }
        Close-Tray
        if ($stopEvent) { $stopEvent.Dispose() }
        if ($mutex) { try { $mutex.ReleaseMutex() } catch { }; $mutex.Dispose() }
    } elseif ($mutex) { $mutex.Dispose() }
}
