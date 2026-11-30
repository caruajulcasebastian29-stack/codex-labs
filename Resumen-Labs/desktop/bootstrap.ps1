[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $true)][string]$PayloadZip,
    [Parameter(Mandatory = $true)][string]$PayloadSha256,
    [Parameter(Mandatory = $true)][string]$CatalogPath,
    [Parameter(Mandatory = $true)][string]$SourceDir,
    [Parameter(Mandatory = $true)][string]$StatePath,
    [Parameter(Mandatory = $true)][string]$CancelPath,
    [switch]$Silent
)

# This script is embedded in the installer. No remote script is executed.
Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$appId = 'resumen-labs-local-v1'
$stage = $null
$rollback = $null
$published = New-Object System.Collections.ArrayList
$backedUp = New-Object System.Collections.ArrayList
$committed = $false
$installRoot = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
$installMutex = $null
$mutexOwned = $false

function Write-State([string]$Status, [int]$Percent, [string]$Message, [string]$Detail = '') {
    $safeMessage = ($Message -replace '[\r\n]', ' ').Replace('[', '(').Replace(']', ')')
    $safeDetail = ($Detail -replace '[\r\n]', ' ').Replace('[', '(').Replace(']', ')')
    $text = "[progress]$([Environment]::NewLine)status=$Status$([Environment]::NewLine)percent=$Percent$([Environment]::NewLine)message=$safeMessage$([Environment]::NewLine)detail=$safeDetail$([Environment]::NewLine)"
    $temporary = $StatePath + '.new'
    [IO.File]::WriteAllText($temporary, $text, [Text.Encoding]::Unicode)
    Move-Item -LiteralPath $temporary -Destination $StatePath -Force
}

function Assert-NotCancelled {
    if (Test-Path -LiteralPath $CancelPath) {
        throw [OperationCanceledException]::new('Preparación cancelada. Tus proyectos se conservan.')
    }
}

function Get-ResumenCommandArguments([string]$CommandLine) {
    # Parse Windows argv, not substrings: an inspector mentioning launch.ps1
    # inside -Command is not an application launcher.
    if (-not ('ResumenLabs.InstallerArguments' -as [type])) {
        # NSIS extracts its native System.dll in the working directory. Use
        # absolute .NET references so C# never treats that x86 plugin as an
        # assembly when this bootstrap runs under 64-bit PowerShell.
        $framework = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
        Add-Type -ReferencedAssemblies @((Join-Path $framework 'System.dll'), (Join-Path $framework 'System.Core.dll')) -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace ResumenLabs {
    public static class InstallerArguments {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CommandLineToArgvW(string command, out int count);
        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr memory);
        public static string[] Split(string command) {
            int count;
            IntPtr memory = CommandLineToArgvW(command, out count);
            if (memory == IntPtr.Zero) throw new InvalidOperationException("No se pudieron comprobar los procesos locales.");
            try {
                string[] result = new string[count];
                for (int i = 0; i < count; i++) result[i] = Marshal.PtrToStringUni(Marshal.ReadIntPtr(memory, i * IntPtr.Size));
                return result;
            } finally { LocalFree(memory); }
        }
    }
}
'@
    }
    [ResumenLabs.InstallerArguments]::Split($CommandLine)
}

function Get-ResumenLauncherTarget([string[]]$Arguments, [string]$Root) {
    $fileIndex = -1
    for ($i = 1; $i -lt $Arguments.Count; $i++) {
        $hostArg = $Arguments[$i]
        if ($hostArg.StartsWith('-') -and ('-Command'.StartsWith($hostArg, [StringComparison]::OrdinalIgnoreCase) -or '-EncodedCommand'.StartsWith($hostArg, [StringComparison]::OrdinalIgnoreCase) -or '-CommandWithArgs'.StartsWith($hostArg, [StringComparison]::OrdinalIgnoreCase) -or $hostArg -eq '-ec')) { return $null }
        if ($Arguments[$i] -in @('-File', '-f')) { $fileIndex = $i + 1; break }
    }
    if ($fileIndex -lt 0 -or $fileIndex -ge $Arguments.Count) { return $null }
    try {
        if (-not [IO.Path]::IsPathRooted($Arguments[$fileIndex])) { return $null }
        if ([IO.Path]::GetFullPath($Arguments[$fileIndex]) -ne (Join-Path $Root 'launch.ps1')) { return $null }
        $data = if ($env:RESUMEN_DATA_DIR) { $env:RESUMEN_DATA_DIR } else { Join-Path $env:APPDATA 'ResumenLabs' }
        $port = 3711
        for ($i = $fileIndex + 1; $i -lt $Arguments.Count; $i++) {
            $arg = $Arguments[$i]
            if ($arg -eq '-DataDirectory') { if (++$i -ge $Arguments.Count) { return $null }; $data = $Arguments[$i] }
            elseif ($arg -like '-DataDirectory:*') { $data = $arg.Substring(15) }
            elseif ($arg -eq '-Port') { if (++$i -ge $Arguments.Count -or -not [int]::TryParse($Arguments[$i], [ref]$port)) { return $null } }
            elseif ($arg -like '-Port:*') { if (-not [int]::TryParse($arg.Substring(6), [ref]$port)) { return $null } }
        }
        if (-not [IO.Path]::IsPathRooted($data) -or $port -lt 1024 -or $port -gt 65535) { return $null }
        return [pscustomobject]@{DataDirectory=[IO.Path]::GetFullPath($data);Port=$port}
    } catch { return $null }
}

function Get-ResumenInstallationProcesses {
    $launchers = @()
    $node = Join-Path $installRoot 'runtimes\node\node.exe'
    $engines = @()
    foreach ($candidate in @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'pwsh.exe' OR Name = 'node.exe'" -ErrorAction Stop)) {
        if ($candidate.ProcessId -eq $PID) { continue }
        if ($candidate.Name -eq 'node.exe') {
            # Any use of this installation's private executable must finish
            # before replacing it. Other Node installations are left alone.
            if ($candidate.ExecutablePath -eq $node) { $engines += $candidate }
        } elseif ($candidate.CommandLine) {
            $arguments = @(Get-ResumenCommandArguments $candidate.CommandLine)
            $target = Get-ResumenLauncherTarget $arguments $installRoot
            if ($target) { $launchers += $target }
        }
    }
    return [pscustomobject]@{Launchers=$launchers;Engines=$engines}
}

function Close-ResumenForInstallation([int]$Percent) {
    $processes = Get-ResumenInstallationProcesses
    if (-not $processes.Launchers.Count -and -not $processes.Engines.Count) { return }
    Write-State 'running' $Percent 'Cerrando el motor de Resumen Labs que sigue en segundo plano...' 'Esperando a que guarde sus avances. Tus películas, voces y modelos se conservan.'
    $deadline = [DateTime]::UtcNow.AddSeconds(40)
    do {
        Assert-NotCancelled
        foreach ($launcher in $processes.Launchers) {
            # Same stop protocol as launch.ps1 -Stop. No script from the old
            # installation is executed and no process is killed by name/PID.
            $identity = [Text.Encoding]::UTF8.GetBytes(($installRoot.ToLowerInvariant() + '|' + $launcher.DataDirectory.ToLowerInvariant() + '|' + $launcher.Port))
            $digest = [Security.Cryptography.SHA256]::Create()
            try { $key = ([BitConverter]::ToString($digest.ComputeHash($identity))).Replace('-', '').Substring(0, 24) } finally { $digest.Dispose() }
            $event = $null
            try {
                if ([Threading.EventWaitHandle]::TryOpenExisting(('Local\ResumenLabs-Stop-' + $key), [ref]$event)) { [void]$event.Set() }
            } finally { if ($event) { $event.Dispose() } }
        }
        Start-Sleep -Milliseconds 250
        $processes = Get-ResumenInstallationProcesses
        if (-not $processes.Launchers.Count -and -not $processes.Engines.Count) { return }
    } while ([DateTime]::UtcNow -lt $deadline)
    if (-not $processes.Launchers.Count -and $processes.Engines.Count) {
        throw 'Queda una herramienta de esta instalación sin un controlador que confirme el cierre. Reinicia Windows y ejecuta este instalador antes de abrir Resumen Labs. Tus proyectos se conservan.'
    }
    throw 'El motor de Resumen Labs no confirmó el cierre. Reinicia Windows y vuelve a ejecutar este instalador antes de abrir la app. Tus proyectos se conservan.'
}

function Get-VerifiedDownload($Descriptor, [string]$Name, [int]$From, [int]$To) {
    Assert-NotCancelled
    if ($Descriptor.url -notmatch '^https://' -or $Descriptor.sha256 -notmatch '^[0-9a-fA-F]{64}$' -or $Descriptor.archive -notin @('zip', 'exe')) {
        throw "El catálogo de $Name no contiene una descarga HTTPS verificada compatible."
    }
    $cache = Join-Path $env:LOCALAPPDATA 'ResumenLabs\InstallerCache'
    [IO.Directory]::CreateDirectory($cache) | Out-Null
    $extension = if ($Descriptor.archive -eq 'exe') { '.exe' } else { '.zip' }
    $destination = Join-Path $cache ($Name + '-' + $Descriptor.sha256.Substring(0, 20) + $extension)
    if ((Test-Path -LiteralPath $destination) -and (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash -eq $Descriptor.sha256) {
        Write-State 'running' $To "Reutilizando descarga comprobada de $Name."
        return $destination
    }
    $partial = $destination + '.partial-' + [Guid]::NewGuid().ToString('N')
    $response = $null
    $inputStream = $null
    $outputStream = $null
    try {
        Write-State 'running' $From "Descargando $Name desde su fuente oficial..."
        # TLS and the platform certificate chain remain enabled.
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $request = [Net.HttpWebRequest]::Create($Descriptor.url)
        $request.UserAgent = 'ResumenLabs-Installer/1.0'
        $request.Timeout = 30000
        $request.ReadWriteTimeout = 30000
        $response = $request.GetResponse()
        if ($response.ResponseUri.Scheme -ne 'https') { throw 'La fuente intentó continuar por una conexión sin TLS. No se descargará.' }
        $length = [long]$response.ContentLength
        if ($length -gt 1GB) { throw "La descarga de $Name supera el tamaño permitido." }
        $inputStream = $response.GetResponseStream()
        $outputStream = [IO.File]::Create($partial)
        $buffer = New-Object byte[] 131072
        $received = [long]0
        $lastReport = [DateTime]::UtcNow.AddSeconds(-1)
        while (($read = $inputStream.Read($buffer, 0, $buffer.Length)) -gt 0) {
            Assert-NotCancelled
            $outputStream.Write($buffer, 0, $read)
            $received += $read
            if ($received -gt 1GB) { throw "La descarga de $Name supera el tamaño permitido." }
            if (([DateTime]::UtcNow - $lastReport).TotalMilliseconds -gt 350) {
                $percent = $From
                if ($length -gt 0) { $percent += [int](($To - $From) * $received / $length) }
                $amount = [Math]::Round($received / 1MB, 1)
                Write-State 'running' $percent "Descargando ${Name}: $amount MB recibidos."
                $lastReport = [DateTime]::UtcNow
            }
        }
        $outputStream.Dispose(); $outputStream = $null
        $inputStream.Dispose(); $inputStream = $null
        $response.Dispose(); $response = $null
        if ($length -ge 0 -and $received -ne $length) { throw "La descarga de $Name quedó incompleta. Puedes volver a intentarlo." }
        Assert-NotCancelled
        if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $Descriptor.sha256) {
            throw "La descarga de $Name no coincide con su comprobación de seguridad. No se instalará."
        }
        Move-Item -LiteralPath $partial -Destination $destination -Force
        Write-State 'running' $To "Descarga de $Name comprobada."
        return $destination
    } finally {
        if ($outputStream) { $outputStream.Dispose() }
        if ($inputStream) { $inputStream.Dispose() }
        if ($response) { $response.Dispose() }
        if (Test-Path -LiteralPath $partial) { Remove-Item -LiteralPath $partial -Force }
    }
}

function Expand-CheckedArchive([string]$Archive, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $root = [IO.Path]::GetFullPath($Destination).TrimEnd('\') + '\'
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $total = [long]0
        $files = @{}
        foreach ($entry in $zip.Entries) {
            Assert-NotCancelled
            $full = [IO.Path]::GetFullPath((Join-Path $Destination $entry.FullName.Replace('/', '\')))
            if (-not $full.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and $full.TrimEnd('\') -ne $root.TrimEnd('\')) {
                throw 'Un archivo descargado contiene una ruta insegura. No se instalará.'
            }
            if (($entry.ExternalAttributes -band 0xF0000000) -eq 0xA0000000) { throw 'El archivo contiene enlaces no admitidos.' }
            $total += $entry.Length
            if ($total -gt 2GB) { throw 'El contenido descargado supera el tamaño permitido.' }
            if ($entry.Name -and $files.ContainsKey($full.ToLowerInvariant())) { throw 'El archivo contiene entradas duplicadas.' }
            if ($entry.Name) { $files[$full.ToLowerInvariant()] = $true }
        }
    } finally { $zip.Dispose() }
    [IO.Directory]::CreateDirectory($Destination) | Out-Null
    [IO.Compression.ZipFile]::ExtractToDirectory($Archive, $Destination)
    Assert-NotCancelled
}

function Extract-Node([string]$Archive, $Descriptor, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Directory]::CreateDirectory($Destination) | Out-Null
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        $prefix = $Descriptor.extractDirectory.TrimEnd('/') + '/'
        foreach ($name in @('node.exe', 'LICENSE')) {
            $entry = $zip.GetEntry($prefix + $name)
            if (-not $entry) { throw "La descarga de Node no contiene $name." }
            $inputStream = $entry.Open()
            $outputStream = [IO.File]::Create((Join-Path $Destination $name))
            try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose(); $inputStream.Dispose() }
        }
    } finally { $zip.Dispose() }
    Assert-NotCancelled
}

function Test-Executable([string]$Executable, [string]$Arguments, [string]$Expected) {
    Assert-NotCancelled
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = $Executable
    $info.Arguments = $Arguments
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    if (-not $process.Start()) { throw 'No se pudo iniciar una herramienta descargada.' }
    try {
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit(20000)) { $process.Kill(); throw 'Una herramienta descargada no respondió a la comprobación.' }
        $text = $stdoutTask.Result + $stderrTask.Result
        if ($process.ExitCode -ne 0 -or $text -notmatch $Expected) { throw 'Una herramienta descargada no funciona en este equipo. No se cambió la instalación anterior.' }
    } finally { $process.Dispose() }
}

function Get-VisualCppVersion {
    $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine, [Microsoft.Win32.RegistryView]::Registry64)
    $key = $null
    try {
        $key = $baseKey.OpenSubKey('SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64')
        if (-not $key -or $key.GetValue('Installed', 0) -ne 1) { return $null }
        $version = ([string]$key.GetValue('Version', '')).TrimStart('v', 'V')
        if ($version -notmatch '^\d+\.\d+\.\d+(?:\.\d+)?$') { return $null }
        return [version]$version
    } finally { if ($key) { $key.Dispose() }; $baseKey.Dispose() }
}

function Ensure-VisualCpp($Descriptor) {
    $minimum = [version]$Descriptor.version
    $detected = Get-VisualCppVersion
    if ($detected -and $detected -ge $minimum) {
        return @{ minimumVersion = $minimum.ToString(); detectedVersion = $detected.ToString(); installedThisRun = $false }
    }
    $download = Get-VerifiedDownload $Descriptor 'Microsoft-VisualCpp' 2 12
    $signature = Get-AuthenticodeSignature -LiteralPath $download
    if ($signature.Status -ne 'Valid' -or -not $signature.SignerCertificate -or $signature.SignerCertificate.Subject -notmatch '(?:^|,\s*)O=Microsoft Corporation(?:,|$)') {
        throw 'La firma de Microsoft Visual C++ no pudo verificarse. No se ejecutó el archivo. Comprueba Internet, la fecha de Windows y vuelve a intentarlo.'
    }
    Assert-NotCancelled
    Write-State 'running' 12 'Preparando el componente oficial de Microsoft. Acepta el aviso de Windows si aparece y espera a que termine.'
    $arguments = if ($Silent) { '/install /quiet /norestart' } else { '/install /passive /norestart' }
    # Normal Windows UAC elevation is only requested for this signed Microsoft
    # system prerequisite. Program files and project data remain per-user.
    $process = Start-Process -FilePath $download -ArgumentList $arguments -Verb RunAs -PassThru
    try {
        $until = [DateTime]::UtcNow.AddMinutes(15)
        while (-not $process.WaitForExit(500)) {
            if ([DateTime]::UtcNow -gt $until) { throw 'El componente de Microsoft sigue esperando. Termina su instalación y vuelve a abrir el instalador de Resumen Labs.' }
        }
        $result = $process.ExitCode
    } finally { $process.Dispose() }
    if ($result -eq 3010 -or $result -eq 1641) { throw 'Microsoft Visual C++ necesita reiniciar Windows. Guarda tu trabajo, reinicia y vuelve a abrir este instalador; las descargas comprobadas se conservarán.' }
    if ($result -notin @(0, 1638)) { throw 'No se pudo preparar Microsoft Visual C++. Acepta su aviso de Windows o vuelve a intentar la instalación.' }
    $detected = Get-VisualCppVersion
    if (-not $detected -or $detected -lt $minimum) { throw 'El componente de Microsoft no confirmó una versión compatible. Reinicia Windows y vuelve a abrir el instalador.' }
    Assert-NotCancelled
    return @{ minimumVersion = $minimum.ToString(); detectedVersion = $detected.ToString(); installedThisRun = $true }
}

function Publish-Directory([string]$Source, [string]$Relative) {
    $destination = Join-Path $installRoot $Relative
    if (Test-Path -LiteralPath $destination) {
        $backup = Join-Path $rollback $Relative
        [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($backup)) | Out-Null
        Move-Item -LiteralPath $destination -Destination $backup
        [void]$backedUp.Add($Relative)
    }
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($destination)) | Out-Null
    Move-Item -LiteralPath $Source -Destination $destination
    [void]$published.Add($Relative)
}

try {
    # A parent PowerShell 7 process can leave its module search path in the
    # environment. Load this Windows PowerShell installation's own modules
    # explicitly; checksum and signature checks must not depend on that path.
    foreach ($moduleName in @('Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Management', 'Microsoft.PowerShell.Security', 'CimCmdlets')) {
        Import-Module -Name "$PSHOME\Modules\$moduleName\$moduleName.psd1" -Force -ErrorAction Stop
    }
    Write-State 'running' 0 'Comprobando Windows, la carpeta y los componentes...'
    Assert-NotCancelled
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Esta versión necesita Windows de 64 bits.' }
    if ([Environment]::OSVersion.Version.Major -lt 10) { throw 'Esta versión necesita Windows 10 u 11.' }
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { throw 'Esta versión está preparada para Windows x64; ARM64 todavía no está validado.' }
    $identity = [Security.Cryptography.SHA256]::Create()
    try { $installKey = ([BitConverter]::ToString($identity.ComputeHash([Text.Encoding]::UTF8.GetBytes($installRoot.ToLowerInvariant())))).Replace('-', '').Substring(0, 24) } finally { $identity.Dispose() }
    $installMutex = [Threading.Mutex]::new($false, ('Local\ResumenLabs-Installer-' + $installKey))
    try { $mutexOwned = $installMutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $mutexOwned = $true }
    if (-not $mutexOwned) { throw 'Ya hay un instalador de Resumen Labs trabajando en esta carpeta. Espera a que termine.' }
    $markerPath = Join-Path $installRoot 'installation.json'
    if (Test-Path -LiteralPath $installRoot) {
        if (Test-Path -LiteralPath $markerPath) {
            $old = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
            if ($old.appId -ne $appId) { throw 'La carpeta seleccionada pertenece a otra aplicación.' }
        } elseif (@(Get-ChildItem -LiteralPath $installRoot -Force).Count -gt 0) {
            throw 'La carpeta seleccionada contiene otros archivos. Elige una carpeta vacía para Resumen Labs.'
        }
    }
    Close-ResumenForInstallation 0
    if ($PayloadSha256 -notmatch '^[0-9a-fA-F]{64}$' -or (Get-FileHash -LiteralPath $PayloadZip -Algorithm SHA256).Hash -ne $PayloadSha256) {
        throw 'El instalador contiene archivos incompletos. Vuelve a descargarlo.'
    }
    $catalog = Get-Content -LiteralPath $CatalogPath -Raw | ConvertFrom-Json
    if ($catalog.schemaVersion -ne 1) { throw 'El catálogo de componentes no es compatible.' }
    $parent = [IO.Path]::GetDirectoryName($installRoot)
    [IO.Directory]::CreateDirectory($parent) | Out-Null
    $stage = Join-Path $parent ('.ResumenLabs-stage-' + [Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($stage) | Out-Null
    $visualCpp = Ensure-VisualCpp $catalog.components.vcredist
    $nodeArchive = Get-VerifiedDownload $catalog.components.node 'Node' 12 40
    $ffmpegArchive = Get-VerifiedDownload $catalog.components.ffmpeg 'FFmpeg' 40 75
    Write-State 'running' 76 'Preparando herramientas locales sin cambiar el PATH de Windows...'
    $nodeStage = Join-Path $stage 'node'
    Extract-Node $nodeArchive $catalog.components.node $nodeStage
    $ffmpegUnpacked = Join-Path $stage 'ffmpeg-unpacked'
    Expand-CheckedArchive $ffmpegArchive $ffmpegUnpacked
    $ffmpegStage = Join-Path $ffmpegUnpacked $catalog.components.ffmpeg.extractDirectory
    $ffmpegExecutable = Join-Path $ffmpegStage $catalog.components.ffmpeg.executable
    $ffprobeExecutable = Join-Path $ffmpegStage $catalog.components.ffmpeg.ffprobe
    if (-not (Test-Path -LiteralPath $ffmpegExecutable) -or -not (Test-Path -LiteralPath $ffprobeExecutable)) { throw 'La descarga no contiene FFmpeg y FFprobe.' }
    Write-State 'running' 83 'Preparando la aplicación y comprobando las descargas...'
    $appStage = Join-Path $stage 'app'
    Expand-CheckedArchive $PayloadZip $appStage
    if (-not (Test-Path -LiteralPath (Join-Path $appStage 'server\src\main.mjs')) -or -not (Test-Path -LiteralPath (Join-Path $appStage 'dist\index.html'))) { throw 'El instalador no contiene la aplicación compilada completa.' }
    Test-Executable (Join-Path $nodeStage 'node.exe') '--version' '^v(2[2-9]|[3-9][0-9])\.'
    Test-Executable $ffmpegExecutable '-version' 'ffmpeg version'
    Test-Executable $ffprobeExecutable '-version' 'ffprobe version'
    Assert-NotCancelled
    # A shortcut may have been opened during the downloads. Check again before
    # publishing; failed/uncertain shutdown must never overwrite a live engine.
    Close-ResumenForInstallation 90
    Write-State 'running' 92 'Guardando la instalación; tus proyectos se mantienen en su carpeta de datos...'
    [IO.Directory]::CreateDirectory($installRoot) | Out-Null
    $rollback = Join-Path $installRoot ('.rollback-' + [Guid]::NewGuid().ToString('N'))
    [IO.Directory]::CreateDirectory($rollback) | Out-Null
    Publish-Directory $appStage 'app'
    Publish-Directory $nodeStage 'runtimes\node'
    Publish-Directory $ffmpegStage 'runtimes\ffmpeg'
    foreach ($name in @('launch.ps1', 'apply-update.ps1', 'update-tools.mjs', 'runtime-catalog.json')) {
        $source = if ($name -eq 'runtime-catalog.json') { $CatalogPath } else { Join-Path $SourceDir $name }
        $copy = Join-Path $stage $name
        Copy-Item -LiteralPath $source -Destination $copy
        Publish-Directory $copy $name
    }
    $version = (Get-Content -LiteralPath (Join-Path $installRoot 'app\package.json') -Raw | ConvertFrom-Json).version
    $record = @{
        schemaVersion = 1; appId = $appId; installedAt = [DateTime]::UtcNow.ToString('o'); appVersion = $version; launcherProtocol = 2
        prerequisites = @{ visualCpp = $visualCpp }
        runtimes = @{
            node = @{ version = $catalog.components.node.version; path = (Join-Path $installRoot 'runtimes\node\node.exe') }
            ffmpeg = @{ version = $catalog.components.ffmpeg.version; path = (Join-Path $installRoot ('runtimes\ffmpeg\' + $catalog.components.ffmpeg.executable)); ffprobe = (Join-Path $installRoot ('runtimes\ffmpeg\' + $catalog.components.ffmpeg.ffprobe)) }
        }
    }
    $recordFile = Join-Path $stage 'installation.json'
    [IO.File]::WriteAllText($recordFile, ($record | ConvertTo-Json -Depth 6), (New-Object Text.UTF8Encoding($false)))
    Publish-Directory $recordFile 'installation.json'
    $committed = $true
    if ($rollback -and (Test-Path -LiteralPath $rollback)) { Remove-Item -LiteralPath $rollback -Recurse -Force; $rollback = $null }
    Write-State 'success' 100 'Instalación completada. Abre Resumen Labs para preparar los modelos locales desde sus botones.'
    exit 0
} catch {
    $errorText = $_.Exception.Message
    # The old installation is restored if replacing one component fails.
    if (-not $committed) {
        foreach ($relative in $published) {
            $destination = Join-Path $installRoot $relative
            if (Test-Path -LiteralPath $destination) { Remove-Item -LiteralPath $destination -Recurse -Force -ErrorAction SilentlyContinue }
        }
        foreach ($relative in $backedUp) {
            $backup = Join-Path $rollback $relative
            if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination (Join-Path $installRoot $relative) -ErrorAction SilentlyContinue }
        }
    }
    $cancelled = $_.Exception -is [OperationCanceledException]
    if ($cancelled) { Write-State 'cancelled' 0 'Preparación cancelada. Los proyectos se conservan.' }
    else { Write-State 'failed' 0 'No se pudo completar la preparación. Puedes volver a intentarlo.' $errorText }
    if ($cancelled) { exit 2 }
    exit 1
} finally {
    if ($stage -and (Test-Path -LiteralPath $stage)) { Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue }
    if ($mutexOwned -and $installMutex) { try { $installMutex.ReleaseMutex() } catch { } }
    if ($installMutex) { $installMutex.Dispose() }
}
