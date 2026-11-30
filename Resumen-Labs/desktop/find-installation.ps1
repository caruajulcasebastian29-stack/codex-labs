# Dot-source from the private updater. Discovery is read-only and never scans
# drives. Missing updater files are intentionally allowed so they can be repaired.
function Test-ResumenOrdinaryPath {
    param([Parameter(Mandatory=$true)][string]$Path,[switch]$Leaf)
    try {
        $item=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
        if($Leaf -and $item -is [IO.DirectoryInfo]){return $false}
        while($item){
            if($item.Attributes -band [IO.FileAttributes]::ReparsePoint){return $false}
            # Parent/Directory return native objects without the filesystem
            # provider's PSIsContainer property under StrictMode.
            $item=if($item -is [IO.DirectoryInfo]){$item.Parent}else{$item.Directory}
        }
        return $true
    } catch { return $false }
}

function Get-ResumenInstallationCandidate {
    param([Parameter(Mandatory=$true)][string]$Root,[switch]$AllowMissingLauncher)
    try {
        if(-not $Root -or $Root -match '[\r\n"]' -or -not [IO.Path]::IsPathRooted($Root) -or $Root.StartsWith('\\')){return $null}
        $full=[IO.Path]::GetFullPath($Root).TrimEnd('\')
        if($full -eq [IO.Path]::GetPathRoot($full).TrimEnd('\') -or -not (Test-ResumenOrdinaryPath $full)){return $null}
        foreach($relative in @('installation.json','runtimes\node\node.exe','app\server\src\main.mjs','app\package.json')){
            if(-not (Test-ResumenOrdinaryPath (Join-Path $full $relative) -Leaf)){return $null}
        }
        $launchPath=Join-Path $full 'launch.ps1'
        $launchItem=Get-Item -LiteralPath $launchPath -Force -ErrorAction SilentlyContinue
        if($launchItem){
            if(-not (Test-ResumenOrdinaryPath $launchPath -Leaf)){return $null}
        } elseif(-not $AllowMissingLauncher){return $null}
        $marker=Get-Content -LiteralPath (Join-Path $full 'installation.json') -Raw -ErrorAction Stop|ConvertFrom-Json
        $package=Get-Content -LiteralPath (Join-Path $full 'app\package.json') -Raw -ErrorAction Stop|ConvertFrom-Json
        if($marker.appId -ne 'resumen-labs-local-v1' -or $marker.schemaVersion -ne 1 -or $marker.launcherProtocol -ne 2 -or $marker.appVersion -notmatch '^\d+\.\d+\.\d+$'){return $null}
        if($package.name -ne 'resumen-labs-runtime' -or $package.type -ne 'module' -or $package.version -ne $marker.appVersion){return $null}
        return [pscustomobject]@{Root=$full;Version=[string]$marker.appVersion}
    } catch { return $null }
}

function Get-ResumenOwnedRunningInstallation {
    param([Parameter(Mandatory=$true)][int]$Port,[switch]$AllowMissingLauncher)
    try {
        $health=Invoke-RestMethod -UseBasicParsing -Uri ('http://127.0.0.1:'+$Port+'/api/health') -MaximumRedirection 0 -TimeoutSec 5 -ErrorAction Stop
        if($health.app -ne 'Resumen Labs' -or $health.version -notmatch '^\d+\.\d+\.\d+$' -or $health.system.dataDirectory -isnot [string]){return $null}
        $data=[string]$health.system.dataDirectory
        if($data -match '[\r\n"]' -or -not [IO.Path]::IsPathRooted($data) -or $data.StartsWith('\\')){return $null}
        $data=[IO.Path]::GetFullPath($data).TrimEnd('\')
        $recordPath=Join-Path $data ('desktop-runtime-'+$Port+'.json')
        if(-not (Test-ResumenOrdinaryPath $recordPath -Leaf)){return $null}
        $record=Get-Content -LiteralPath $recordPath -Raw -ErrorAction Stop|ConvertFrom-Json
        $candidate=Get-ResumenInstallationCandidate -Root ([string]$record.installDirectory) -AllowMissingLauncher:$AllowMissingLauncher
        if(-not $candidate -or $candidate.Version -ne $health.version -or $record.schemaVersion -ne 1 -or $record.port -ne $Port -or [IO.Path]::GetFullPath([string]$record.dataDirectory).TrimEnd('\') -ne $data){return $null}
        $serverId=[int]$record.serverPid;$launcherId=[int]$record.launcherPid
        if($serverId -le 0 -or $launcherId -le 0){return $null}
        $server=Get-Process -Id $serverId -ErrorAction Stop
        $node=Join-Path $candidate.Root 'runtimes\node\node.exe'
        if($server.Path -ne $node -or $server.StartTime.ToUniversalTime().Ticks -ne ([DateTimeOffset]$record.startedAt).UtcDateTime.Ticks){return $null}
        $serverInfo=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$serverId) -ErrorAction Stop
        $entry=Join-Path $candidate.Root 'app\server\src\main.mjs'
        if(-not $serverInfo.CommandLine -or $serverInfo.ExecutablePath -ne $node -or $serverInfo.CommandLine.IndexOf($entry,[StringComparison]::OrdinalIgnoreCase) -lt 0){return $null}
        $launcher=Get-Process -Id $launcherId -ErrorAction Stop
        $launcherInfo=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$launcherId) -ErrorAction Stop
        $launchScript=Join-Path $candidate.Root 'launch.ps1'
        if($launcher.ProcessName -ne 'powershell' -or -not $launcherInfo.CommandLine -or $launcherInfo.CommandLine.IndexOf($launchScript,[StringComparison]::OrdinalIgnoreCase) -lt 0){return $null}
        # Health and the ownership record must refer to the actual listener,
        # rather than an unrelated local process returning a similar response.
        $listeners=@(Get-CimInstance -Namespace 'root/StandardCimv2' -ClassName MSFT_NetTCPConnection -Filter ('LocalPort = '+$Port+' AND State = 2') -ErrorAction Stop)
        if(-not @($listeners|Where-Object {$_.OwningProcess -eq $serverId}).Count){return $null}
        return [pscustomobject]@{Root=$candidate.Root;Health=$health;DataDirectory=$data;Runtime=$record}
    } catch { return $null }
}

function Resolve-ResumenInstallation {
    [CmdletBinding()]
    param([ValidateRange(1024,65535)][int]$Port=3711,[switch]$AllowMissingLauncher)
    $running=Get-ResumenOwnedRunningInstallation -Port $Port -AllowMissingLauncher:$AllowMissingLauncher
    if($running){return $running}
    $roots=@()
    foreach($view in @([Microsoft.Win32.RegistryView]::Registry32,[Microsoft.Win32.RegistryView]::Registry64)){
        $registry=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,$view)
        try {
            foreach($name in @('Software\Microsoft\Windows\CurrentVersion\Uninstall\ResumenLabs','Software\Classes\resumenlabs')){
                $key=$registry.OpenSubKey($name)
                if($key){try{$value=[string]$key.GetValue('InstallLocation');if($value){$roots+=$value}}finally{$key.Dispose()}}
            }
        } finally {$registry.Dispose()}
    }
    if($env:LOCALAPPDATA){$roots+=Join-Path $env:LOCALAPPDATA 'Programs\Resumen Labs'}
    $valid=@()
    foreach($root in $roots){$candidate=Get-ResumenInstallationCandidate -Root $root -AllowMissingLauncher:$AllowMissingLauncher;if($candidate -and -not @($valid|Where-Object {$_.Root -eq $candidate.Root}).Count){$valid+=$candidate}}
    if($valid.Count -eq 0){throw 'No se pudo comprobar una instalación compatible de Resumen Labs. Abre el estudio desde su acceso directo y vuelve a aplicar la corrección; tus proyectos no se han modificado.'}
    if($valid.Count -gt 1){throw 'Hay varias instalaciones compatibles de Resumen Labs. Abre únicamente la que deseas actualizar y vuelve a aplicar la corrección; no se eligió ninguna carpeta al azar.'}
    return [pscustomobject]@{Root=$valid[0].Root;Health=$null;DataDirectory=$null;Runtime=$null}
}
