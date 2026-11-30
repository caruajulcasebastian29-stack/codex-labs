[CmdletBinding()]
param([Parameter(Mandatory=$true)][string]$PackagePath,[Parameter(Mandatory=$true)][string]$EnvelopePath,[Parameter(Mandatory=$true)][string]$StatePath,[Parameter(Mandatory=$true)][ValidatePattern('^\d+\.\d+\.\d+$')][string]$TargetVersion,[ValidateRange(1024,65535)][int]$Port=3711,[switch]$Silent)
Set-StrictMode -Version 2
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$data=$null
$verificationStage=$null
$logPath=$null
function Journal([string]$Event,$Detail){
    try{
        if(-not $script:logPath){return}
        $entry=@{at=[DateTime]::UtcNow.ToString('o');pid=$PID;event=$Event;detail=$Detail}|ConvertTo-Json -Depth 5 -Compress
        [IO.File]::AppendAllText($script:logPath,$entry+[Environment]::NewLine,(New-Object Text.UTF8Encoding($false)))
    }catch{}
}
function State([string]$Status,[string]$Message){
    $clean=($Message -replace '[\r\n\x00]',' ').Substring(0,[Math]::Min(1500,($Message -replace '[\r\n\x00]',' ').Length))
    $text="[privateUpdate]`r`nstatus=$Status`r`nmessage=$clean`r`n"
    $temporary=$StatePath+'.'+$PID+'.tmp'
    [IO.File]::WriteAllText($temporary,$text,[Text.Encoding]::Unicode)
    if([IO.File]::Exists($StatePath)){[IO.File]::Replace($temporary,$StatePath,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($temporary,$StatePath)}
    Journal 'state' @{status=$Status;message=$clean}
    try { $folder=Join-Path $env:LOCALAPPDATA 'ResumenLabs\InstallerCache';[IO.Directory]::CreateDirectory($folder)|Out-Null;[IO.File]::WriteAllText((Join-Path $folder 'last-private-update.ini'),$text,[Text.Encoding]::Unicode) } catch { }
}
function Local([string]$Route){return Invoke-RestMethod -UseBasicParsing -Uri ('http://127.0.0.1:'+$Port+$Route) -MaximumRedirection 0 -TimeoutSec 5}
function Open-Studio([string]$Version){
    if($Silent){return}
    try{Start-Process -FilePath ('http://127.0.0.1:'+$Port+'/?actualizado='+[Uri]::EscapeDataString($Version))|Out-Null}
    catch{Journal 'browser-open-failed' @{message=$_.Exception.Message;url=('http://127.0.0.1:'+$Port)}}
}
function Check-RecoveryFiles {
    $directory=Join-Path $PSScriptRoot 'recovery'
    $catalog=Get-Content -LiteralPath (Join-Path $directory 'files.json') -Raw|ConvertFrom-Json
    if(@($catalog.PSObject.Properties).Count -ne 3){throw 'El archivo de corrección está incompleto. Descarga nuevamente la corrección.'}
    foreach($name in @('launch.ps1','apply-update.ps1','update-tools.mjs')){
        $property=$catalog.PSObject.Properties[$name]
        if(-not $property -or $property.Value -notmatch '^[a-f0-9]{64}$'){throw 'El archivo de corrección no contiene un inventario válido.'}
        $file=Join-Path $directory $name
        $item=Get-Item -LiteralPath $file -Force
        if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.Length -gt 2MB -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLowerInvariant() -ne $property.Value){throw 'Un archivo de reparación está incompleto o cambió. No se modificó la instalación.'}
    }
    return $catalog
}
function Verify-LocalPackage([string]$Node,[string]$Tools,[string]$Destination){
    Journal 'verify-start' @{node=$Node;tools=$Tools;archive=$PackagePath;destination=$Destination;cwd=[IO.Directory]::GetCurrentDirectory()}
    $info=New-Object Diagnostics.ProcessStartInfo
    $info.FileName=$Node;$info.Arguments='"'+$Tools+'" stage --package "'+[IO.Path]::GetFullPath($PackagePath)+'" --envelope "'+[IO.Path]::GetFullPath($EnvelopePath)+'" --destination "'+$Destination+'"'
    $info.UseShellExecute=$false;$info.CreateNoWindow=$true;$info.RedirectStandardOutput=$true;$info.RedirectStandardError=$true
    $process=New-Object Diagnostics.Process;$process.StartInfo=$info
    try{
        if(-not $process.Start()){throw 'No se pudo iniciar la comprobación de la corrección.'}
        $output=$process.StandardOutput.ReadToEndAsync();$errors=$process.StandardError.ReadToEndAsync()
        if(-not $process.WaitForExit(60000)){$process.Kill();throw 'La comprobación de la corrección tardó demasiado. No se modificó la aplicación.'}
        $process.WaitForExit()
        $verificationError=[string]$errors.Result
        Journal 'verify-exit' @{exitCode=$process.ExitCode;stderr=$verificationError.Substring(0,[Math]::Min(6000,$verificationError.Length))}
        if($process.ExitCode -ne 0){throw ('No se aceptó el paquete firmado (código '+$process.ExitCode+'). '+$verificationError.Trim())}
        return ([string]$output.Result|ConvertFrom-Json).manifest
    }finally{$process.Dispose()}
}
function Restore-MissingFiles([string]$Root,$Catalog){
    foreach($name in @('launch.ps1','apply-update.ps1','update-tools.mjs')){
        $destination=Join-Path $Root $name
        Journal 'repair-check' @{file=$destination}
        $item=Get-Item -LiteralPath $destination -Force -ErrorAction SilentlyContinue
        $refreshLauncher=$false
        $previousHash=$null
        if($item){
            if($item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'La instalación contiene un archivo auxiliar que no se puede comprobar.'}
            if($name -eq 'launch.ps1'){
                $previousHash=(Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
                $refreshLauncher=$previousHash -in @('bf94259e510735da13487a2cc743c423cbc0f6d50848b805e8e5286c5d9a0ce4','c89911c376ef1b5ec4130c2b23a234d4347376ac46c2c41c63bef1c31e1d5e93') -and $previousHash -ne $Catalog.PSObject.Properties[$name].Value
            }
            if(-not $refreshLauncher){continue}
        }
        $temporary=Join-Path $Root ('.repair-'+[Guid]::NewGuid().ToString('N')+'.tmp')
        try{
            [IO.File]::WriteAllBytes($temporary,[IO.File]::ReadAllBytes((Join-Path (Join-Path $PSScriptRoot 'recovery') $name)))
            if((Get-FileHash -LiteralPath $temporary -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Catalog.PSObject.Properties[$name].Value){throw 'No se pudo comprobar el archivo auxiliar reparado.'}
            if($refreshLauncher){
                if((Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant() -ne $previousHash){throw 'El lanzador cambió durante la reparación. Se conservó sin reemplazarlo.'}
                $backupDirectory=Join-Path $Root '.repair-backups'
                if(Test-Path -LiteralPath $backupDirectory){if(-not [IO.Directory]::Exists($backupDirectory) -or -not (Test-ResumenOrdinaryPath $backupDirectory)){throw 'La carpeta de respaldo del lanzador no se puede comprobar.'}}
                else{[IO.Directory]::CreateDirectory($backupDirectory)|Out-Null}
                $backup=Join-Path $backupDirectory ('launch-'+[Guid]::NewGuid().ToString('N')+'.ps1')
                [IO.File]::Replace($temporary,$destination,$backup)
                Journal 'pristine-launcher-updated' @{file=$destination;backup=$backup;previousSha256=$previousHash}
            }else{[IO.File]::Move($temporary,$destination)}
            Journal 'repair-restored' @{file=$destination;exists=[IO.File]::Exists($destination)}
        }finally{if(Test-Path -LiteralPath $temporary){Remove-Item -LiteralPath $temporary -Force -ErrorAction SilentlyContinue}}
    }
}
function Assert-LocalIdle {
    $components=Local '/api/components';$updates=Local '/api/updates'
    if($components.job.status -eq 'running' -or $updates.job.status -in @('checking','downloading','applying')){throw 'Hay una preparación o actualización en curso. Espera a que termine antes de aplicar esta corrección.'}
    $projects=Local '/api/projects'
    foreach($project in $projects.projects){
        if($project.id -notmatch '^[A-Za-z0-9_-]{1,100}$'){throw 'No se pudo comprobar la identidad de un proyecto.'}
        foreach($kind in @('processing','analysis','story','script','voice','vision','montage','highlights')){
            $state=Local ('/api/projects/'+$project.id+'/'+$kind)
            if($state.job.status -eq 'running'){throw 'Hay un proyecto procesándose. Espera a que termine o cancélalo desde el estudio antes de actualizar.'}
        }
    }
}
try {
    # Resolve once against the script directory, independent of later cwd.
    foreach($value in @($PackagePath,$EnvelopePath,$StatePath)){if($value -match '[\r\n"]'){throw 'Una ruta de actualización no es válida.'}}
    if(-not [IO.Path]::IsPathRooted($PackagePath)){$PackagePath=Join-Path $PSScriptRoot $PackagePath};$PackagePath=[IO.Path]::GetFullPath($PackagePath)
    if(-not [IO.Path]::IsPathRooted($EnvelopePath)){$EnvelopePath=Join-Path $PSScriptRoot $EnvelopePath};$EnvelopePath=[IO.Path]::GetFullPath($EnvelopePath)
    if(-not [IO.Path]::IsPathRooted($StatePath)){$StatePath=Join-Path $PSScriptRoot $StatePath};$StatePath=[IO.Path]::GetFullPath($StatePath)
    $logPath=$StatePath+'.log'
    Journal 'driver-start' @{version=$PSVersionTable.PSVersion.ToString();languageMode=[string]$ExecutionContext.SessionState.LanguageMode;cwd=[IO.Directory]::GetCurrentDirectory();state=$StatePath;silent=[bool]$Silent}
    foreach($name in @('Microsoft.PowerShell.Utility','Microsoft.PowerShell.Management','CimCmdlets')) { Import-Module -Name "$PSHOME\Modules\$name\$name.psd1" -Force -ErrorAction Stop }
    . (Join-Path $PSScriptRoot 'find-installation.ps1')
    State 'running' 'Localizando la instalación que usa realmente el estudio…'
    $installation=Resolve-ResumenInstallation -Port $Port -AllowMissingLauncher
    $root=$installation.Root
    Journal 'installation-found' @{root=$root;running=[bool]$installation.Health}
    if($installation.Health){Assert-LocalIdle}
    # Repair fixed, inventoried helpers shipped by this executable first.
    # Application bytes remain untouched until their signature is verified.
    # A failed upgrade must not prevent the installed studio from starting.
    State 'running' 'Comprobando y restaurando los archivos de inicio del estudio…'
    $catalog=Check-RecoveryFiles
    Restore-MissingFiles $root $catalog
    if(-not $installation.Health){
        Journal 'launcher-start' @{root=$root;port=$Port}
        $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+(Join-Path $root 'launch.ps1')+'" -Port '+$Port+' -NoBrowser -NoErrorDialog'
        if($Silent){$arguments+=' -NoTray'}
        Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WindowStyle Hidden|Out-Null
        for($i=0;$i -lt 30;$i++){
            Start-Sleep -Milliseconds 500
            $installation=Resolve-ResumenInstallation -Port $Port
            if($installation.Health){break}
        }
    }
    if(-not $installation.Health -or -not $installation.Health.ready){throw 'El motor local no confirmó su conexión. Abre Resumen Labs y vuelve a ejecutar esta corrección.'}
    $root=$installation.Root;$health=$installation.Health;$data=$installation.DataDirectory
    Journal 'engine-ready' @{root=$root;data=$data;version=$health.version}
    # Readiness must survive initialization of the optional Windows tray.
    # A single early health response could precede a launcher/UI failure.
    Start-Sleep -Seconds 2
    $stable=Resolve-ResumenInstallation -Port $Port
    if(-not $stable.Health -or -not $stable.Health.ready -or $stable.Root -ne $root -or $stable.Runtime.serverPid -ne $installation.Runtime.serverPid){throw 'El motor se cerró al iniciar. El diagnóstico conserva los detalles del arranque.'}
    Assert-LocalIdle
    if([version]$health.version -ge [version]$TargetVersion){
        State 'success' ('Resumen Labs '+$health.version+' ya está actualizado. Se han comprobado sus archivos auxiliares y conservado tus proyectos.')
        Open-Studio $health.version
        exit 0
    }
    State 'running' 'El estudio está conectado. Comprobando la firma de la actualización…'
    $verificationStage=Join-Path $PSScriptRoot ('verified-'+[Guid]::NewGuid().ToString('N'))
    $release=Verify-LocalPackage (Join-Path $root 'runtimes\node\node.exe') (Join-Path (Join-Path $PSScriptRoot 'recovery') 'update-tools.mjs') $verificationStage
    if($release.version -ne $TargetVersion){throw 'El paquete firmado no corresponde a la versión de este reparador. El estudio actual permanece abierto.'}
    $worker=Join-Path $root 'apply-update.ps1'
    $arguments='-NoLogo -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'+$worker+'" -InstallDir "'+$root+'" -DataDirectory "'+$data+'" -Port '+$Port+' -PackagePath "'+[IO.Path]::GetFullPath($PackagePath)+'" -EnvelopePath "'+[IO.Path]::GetFullPath($EnvelopePath)+'"'
    if($Silent){$arguments+=' -NoTray'}
    State 'running' 'Aplicando el paquete firmado. Se conservan las películas, modelos, herramientas y avances…'
    $process=Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WindowStyle Hidden -PassThru
    $null=$process.Handle
    if(-not $process.WaitForExit(360000)){throw 'El actualizador sigue trabajando. Espera a que el estudio vuelva a abrirse antes de reintentarlo. No se ha forzado su cierre.'}
    $process.WaitForExit();$exitCode=$process.ExitCode;$process.Dispose()
    $result=Get-Content -LiteralPath (Join-Path $data 'updates\status.json') -Raw|ConvertFrom-Json
    if($null -eq $exitCode -or $exitCode -ne 0 -or $result.status -ne 'completed'){throw ([string]$result.message)}
    $health=Local '/api/health'
    if($health.app -ne 'Resumen Labs' -or $health.version -ne $result.version -or -not $health.ready -or [IO.Path]::GetFullPath($health.system.dataDirectory).TrimEnd('\') -ne $data){throw 'La actualización terminó, pero el estudio necesita volver a comprobar su conexión.'}
    $reopened=Resolve-ResumenInstallation -Port $Port
    Start-Sleep -Seconds 2
    $confirmed=Resolve-ResumenInstallation -Port $Port
    if(-not $confirmed.Health -or -not $confirmed.Health.ready -or $confirmed.Root -ne $root -or $confirmed.Health.version -ne $result.version -or $confirmed.Runtime.serverPid -ne $reopened.Runtime.serverPid){throw 'El motor actualizado no mantuvo su conexión. El diagnóstico conserva los detalles del arranque.'}
    State 'success' ('Resumen Labs '+$health.version+' actualizado. Tus proyectos, modelos y avances se han conservado.')
    Open-Studio $health.version
    exit 0
} catch {
    $failure=$_
    Journal 'driver-failed' @{message=$failure.Exception.Message;stack=$failure.ScriptStackTrace}
    try{State 'failed' ('No se pudo completar la actualización. '+$failure.Exception.Message)}catch{
        Journal 'state-write-failed' @{message=$_.Exception.Message;original=$failure.Exception.Message}
        [Console]::Error.WriteLine('No se pudo completar la actualización: '+$failure.Exception.Message+'. No se pudo guardar el resultado: '+$_.Exception.Message)
    }
    exit 1
} finally {
    if($verificationStage -and (Test-Path -LiteralPath $verificationStage)){Remove-Item -LiteralPath $verificationStage -Recurse -Force -ErrorAction SilentlyContinue}
}
