$ErrorActionPreference='Stop'
# Load only the polling function; never execute installers or download models.
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'test-duo-patch-windows.ps1'),[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count) { throw 'The Windows validation script has syntax errors.' }
$function=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Wait-ProjectJob'},$true)
. ([scriptblock]::Create($function.Extent.Text))
function Assert($Value,[string]$Message) { if(-not $Value) { throw $Message } }
$script:report=@{modelPilot=@{status='generating'}}
$script:calls=0
function Get-Api($Path,$Timeout) {
    $script:calls++
    Assert ($Timeout -gt 0 -and $Timeout -le 30) 'Polling exceeded the per-request limit.'
    if($script:calls -eq 1) { throw (New-Object Net.WebException('simulated transport timeout',[Net.WebExceptionStatus]::Timeout)) }
    return @{job=@{status='completed'};result=@{segments=@('real-result')}}
}
$result=Wait-ProjectJob '/test' 10
Assert ($script:calls -eq 2 -and $result.result.segments[0] -eq 'real-result') 'A transient timeout lost the actual result.'
Assert ($script:report.modelPilot.statusPollTimeouts -eq 1) 'Timeout was not recorded.'
function Get-Api($Path,$Timeout) { throw (New-Object Net.WebException('HTTP failure',[Net.WebExceptionStatus]::ProtocolError)) }
try { $null=Wait-ProjectJob '/test' 10;throw 'Expected HTTP failure.' } catch { Assert ($_.Exception.Message -eq 'HTTP failure') 'HTTP failure was hidden.' }
foreach($status in @('failed','cancelled','interrupted')) {
    $script:terminal=$status
    function Get-Api($Path,$Timeout) { return @{job=@{status=$script:terminal;message='terminal failure'}} }
    try { $null=Wait-ProjectJob '/test' 10;throw 'Expected terminal failure.' } catch { Assert ($_.Exception.Message -eq 'terminal failure') 'Terminal job failure was hidden.' }
}
$script:calls=0
function Get-Api($Path,$Timeout) { $script:calls++;Start-Sleep -Milliseconds 1100;throw (New-Object Net.WebException('slow transport',[Net.WebExceptionStatus]::Timeout)) }
try { $null=Wait-ProjectJob '/test' 1;throw 'Expected deadline.' } catch { Assert ($_.Exception.Message -like '*plazo de 1 segundos*') 'Overall deadline was not enforced.' }
Assert ($script:calls -eq 1) 'Polling continued past the overall deadline.'
Write-Output 'Passed: transient timeout, result preservation, HTTP failure, three terminal statuses, absolute deadline.'
