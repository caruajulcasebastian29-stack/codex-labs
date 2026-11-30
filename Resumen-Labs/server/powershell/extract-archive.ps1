param(
 [Parameter(Mandatory=$true)][string]$Archive,
 [Parameter(Mandatory=$true)][string]$Destination
)
$ErrorActionPreference = 'Stop'
# Component preparation inherits the launcher's environment. Resolve Add-Type
# from this PowerShell installation rather than an inherited module search path.
Import-Module -Name "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -Force -ErrorAction Stop
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = [IO.Path]::GetFullPath($Destination)
$prefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
[IO.Directory]::CreateDirectory($root) | Out-Null
$zip = [IO.Compression.ZipFile]::OpenRead([IO.Path]::GetFullPath($Archive))
try {
 foreach ($entry in $zip.Entries) {
  $relative = $entry.FullName.Replace('\', '/')
  if ($relative.StartsWith('/') -or $relative.Contains(':') -or $relative.Contains([char]0) -or ($relative.Split('/') -contains '..')) {
   throw 'El archivo comprimido contiene una ruta no admitida.'
  }
  $target = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $entry.FullName))
  if (-not $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
   throw 'El archivo comprimido contiene una ruta fuera de su carpeta.'
  }
  # ZIP Unix symlinks are never installed as component files.
  if ((([long]$entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000 -or ($entry.ExternalAttributes -band 0x400) -ne 0) {
   throw 'El archivo comprimido contiene un enlace no admitido.'
  }
 }
} finally { $zip.Dispose() }
[IO.Compression.ZipFile]::ExtractToDirectory([IO.Path]::GetFullPath($Archive), $root)
