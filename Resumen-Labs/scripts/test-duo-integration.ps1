$ErrorActionPreference='Stop'
# Exercise the validators without installers, model downloads or a running app.
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot 'test-duo-patch-windows.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count) { throw 'The Windows validation script has syntax errors.' }
foreach($name in @('Assert-PilotNarration','Assert-PilotMontage')) {
    $function=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
    . ([scriptblock]::Create($function.Extent.Text))
}
function Fixture {
    $cast=@{gato='voice-a';burro='voice-b'}
    $scriptDoc=@{revision='revision';segments=@(@{id='event';start=2;end=8;sourceRanges=@(@{start=2;end=4},@{start=5;end=8});turns=@(@{id='t1';speaker='gato';kind='story';text='Relato.'},@{id='t2';speaker='burro';kind='comment';text='Comentario.'})})}
    $voice=@{runId='voice';scriptRevision='revision';duration=2;segments=@()}
    $index=0
    foreach($turn in $scriptDoc.segments[0].turns) {
        $voice.segments+=@(@{id=('event:'+$turn.id);parentId='event';speaker=$turn.speaker;kind=$turn.kind;text=$turn.text;voice=$cast[$turn.speaker];sourceStart=2;sourceEnd=8;sourceRanges=@(@{start=2;end=4},@{start=5;end=8});samples=48000;start=$index;end=($index+1)})
        $index++
    }
    $plan=@{voiceRunId='voice';totalFrames=60;duration=2;clips=@(@{paragraphId='event:t1';text='Relato.';sourceStart=2;frameStart=0;frames=30},@{paragraphId='event:t2';text='Comentario.';sourceStart=5;frameStart=30;frames=30})}
    return @{scriptDoc=$scriptDoc;voice=$voice;cast=$cast;plan=$plan}
}
$f=Fixture
if((Assert-PilotNarration $f.scriptDoc $f.voice $f.cast) -ne 96000) { throw 'Incorrect sample total.' }
Assert-PilotMontage $f.plan $f.voice
$cases=@(
    @{name='spoken text';edit={param($f) $f.voice.segments[1].text='Changed'}},
    @{name='speaker voice';edit={param($f) $f.voice.segments[1].voice='voice-a'}},
    @{name='source reference';edit={param($f) $f.voice.segments[1].sourceRanges[0].start=1}},
    @{name='timeline gap';edit={param($f) $f.voice.segments[1].start=1.1}},
    @{name='stale revision';edit={param($f) $f.voice.scriptRevision='old'}}
)
foreach($case in $cases) {
    $f=Fixture;& $case.edit $f;$rejected=$false
    try { $null=Assert-PilotNarration $f.scriptDoc $f.voice $f.cast } catch { $rejected=$true }
    if(-not $rejected) { throw ('Accepted incorrect '+$case.name) }
}
$cases=@(
    @{name='wrong audio';edit={param($f) $f.plan.voiceRunId='old'}},
    @{name='cut in uncited gap';edit={param($f) $f.plan.clips[0].sourceStart=4}},
    @{name='missing frames';edit={param($f) $f.plan.clips[1].frames=29}},
    @{name='missing turn';edit={param($f) $f.plan.clips[1].paragraphId='event:t1';$f.plan.clips[1].text='Relato.'}},
    @{name='video gap';edit={param($f) $f.plan.clips[1].frameStart=31}}
)
foreach($case in $cases) {
    $f=Fixture;& $case.edit $f;$rejected=$false
    try { Assert-PilotMontage $f.plan $f.voice } catch { $rejected=$true }
    if(-not $rejected) { throw ('Accepted incorrect '+$case.name) }
}
Write-Output 'Passed: exact script/audio/montage correspondence and ten corruption cases.'
