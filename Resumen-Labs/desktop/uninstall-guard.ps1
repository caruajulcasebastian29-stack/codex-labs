[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$InstallDir,
    [Parameter(Mandatory = $true)][string]$StatePath
)

Set-StrictMode -Version 2
$ErrorActionPreference = 'Stop'

function Write-Result([string]$Status, [string]$Message) {
    $safe = ($Message -replace '[\r\n]', ' ').Replace('[', '(').Replace(']', ')')
    [IO.File]::WriteAllText($StatePath, "[progress]`r`nstatus=$Status`r`nmessage=$safe`r`n", [Text.Encoding]::Unicode)
}

try {
    # Do not rely on module discovery inherited from a PowerShell 7 caller.
    foreach ($moduleName in @('Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Management', 'CimCmdlets')) {
        Import-Module -Name "$PSHOME\Modules\$moduleName\$moduleName.psd1" -Force -ErrorAction Stop
    }
    $root = [IO.Path]::GetFullPath($InstallDir).TrimEnd('\')
    if (-not [IO.Path]::IsPathRooted($root) -or $root.Length -lt 6 -or $root -eq [IO.Path]::GetPathRoot($root).TrimEnd('\')) {
        throw 'La carpeta de instalación no es válida. No se eliminaron archivos.'
    }
    foreach ($protected in @($env:WINDIR, $env:USERPROFILE, $env:LOCALAPPDATA, $env:APPDATA, $env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:APPDATA 'ResumenLabs'))) {
        if ($protected -and $root -eq [IO.Path]::GetFullPath($protected).TrimEnd('\')) { throw 'La carpeta seleccionada contiene datos ajenos a la aplicación. No se eliminaron archivos.' }
    }
    $item = Get-Item -LiteralPath $root -Force
    if (-not $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'La instalación usa un enlace de carpeta no admitido. No se eliminaron archivos.' }
    $markerPath = Join-Path $root 'installation.json'
    $markerItem = Get-Item -LiteralPath $markerPath -Force
    if ($markerItem.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'La marca de instalación no es válida. No se eliminaron archivos.' }
    $marker = Get-Content -LiteralPath $markerPath -Raw | ConvertFrom-Json
    if ($marker.schemaVersion -ne 1 -or $marker.appId -ne 'resumen-labs-local-v1') { throw 'Esta carpeta no pertenece a Resumen Labs. No se eliminaron archivos.' }
    $launcher = Join-Path $root 'launch.ps1'
    $entry = Join-Path $root 'app\server\src\main.mjs'
    $node = Join-Path $root 'runtimes\node\node.exe'
    foreach ($process in @(Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe' OR Name = 'node.exe'")) {
        if ($process.ProcessId -eq $PID -or -not $process.CommandLine) { continue }
        $ownedLauncher = $process.Name -eq 'powershell.exe' -and $process.CommandLine.IndexOf($launcher, [StringComparison]::OrdinalIgnoreCase) -ge 0
        $ownedEngine = $process.Name -eq 'node.exe' -and $process.ExecutablePath -eq $node -and $process.CommandLine.IndexOf($entry, [StringComparison]::OrdinalIgnoreCase) -ge 0
        if ($ownedLauncher -or $ownedEngine) { throw 'Resumen Labs está abierto. Ciérralo desde su icono junto al reloj y vuelve a desinstalar. Tus proyectos se conservarán.' }
    }
    # Check each managed directory without following links before NSIS removes
    # it. Never inspect or delete the separate AppData data directory.
    $pending = New-Object 'System.Collections.Generic.Stack[string]'
    foreach ($name in @('app', 'runtimes')) {
        $directory = Join-Path $root $name
        if (Test-Path -LiteralPath $directory) { $pending.Push($directory) }
    }
    while ($pending.Count -gt 0) {
        $directory = Get-Item -LiteralPath $pending.Pop() -Force
        if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Hay enlaces dentro de los archivos del programa. No se eliminaron archivos; revisa la instalación.' }
        foreach ($child in @(Get-ChildItem -LiteralPath $directory.FullName -Force)) {
            if ($child.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Hay enlaces dentro de los archivos del programa. No se eliminaron archivos; revisa la instalación.' }
            if ($child.PSIsContainer) { $pending.Push($child.FullName) }
        }
    }
    Write-Result 'success' 'Instalación comprobada. Los proyectos y modelos se conservarán.'
    exit 0
} catch {
    Write-Result 'failed' $_.Exception.Message
    exit 1
}
