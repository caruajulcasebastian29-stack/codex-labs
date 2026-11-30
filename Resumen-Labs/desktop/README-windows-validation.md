# Windows validation and delivery

`test-windows.ps1` must run on an actual Windows x64 worker. It does not turn a
Linux build, a PE file inspection or a simulated model response into Windows
validation.

The workflow in `.github/workflows/windows-installer.yml` targets the dedicated
`instalador-resumen-labs` branch. It checks out the source, uses the catalog's
pinned Node version, verifies the public FFmpeg archive checksum, runs the test
suite, builds the self-contained payload and compiles the small NSIS installer.
Chocolatey keeps its normal artifact checksum verification enabled when preparing
the NSIS compiler.

The installed-application check then:

- Installs silently to a per-user directory containing spaces. The installer,
  launcher and uninstaller inherit a controlled custom `PSModulePath` that does
  not provide Windows PowerShell's system modules. The production scripts must
  resolve their own trusted built-ins; the pwsh test harness's environment is
  restored immediately after spawning each process.
- Verifies the application, its private Node/FFmpeg/FFprobe runtimes and shortcuts.
- Launches through the actual PowerShell launcher, using an isolated data folder.
- Requests the compiled page, its JavaScript, engine health and preparation API.
- Runs the real one-second FFmpeg video-and-audio export diagnostic.
- With `-PreparePythonPackages`, prepares private Python through the production
  API, installs the pinned Windows wheels with mandatory hashes and imports
  their native libraries.
- With `-PrepareMainComponents`, downloads the main local components through the
  production API, loads Whisper and Piper, and receives a one-token response
  from the real local story model. CI enables both switches. The visual model
  remains optional.
- Synthesizes a Spanish sentence through the real Piper CLI after preparing the
  main components. Private FFprobe verifies that the result is a mono PCM WAV
  with a positive duration; this exercises phonemization and audio inference but
  does not assess how natural or accurate the voice sounds.
- Uses the actual local story model through production `Continuity` to extract
  events from synthetic Spanish dialogue in multiple narrative windows and two
  processing blocks. Checks exact current-source citations and absolute original
  timestamps while carrying previous-block memory, then runs the production
  global audit/integration and checks its references, source hash and revelation
  order. Uncertain events retain their actual flags; an empty editorial selection
  is allowed. Records the real model digest
  and `realDialogueCitationsVerified`; it does not evaluate a real movie or claim
  semantic/narrative quality. This developer check uses the source checkout's
  `tsx` dependency, which is not required by the installed user application.
- Rejects the signed historical 0.8.1 candidate on the current installed
  application. Verifies the specific downgrade error, unchanged version, engine
  ownership, application entry point and installation metadata.
- Uses the installed production verifier to authenticate and extract the signed
  0.8.0 baseline into a separate temporary installation. Copies the current
  launcher, updater, verifier and private video runtimes there, without changing
  the current installation or its model data. Exercises the existing signed
  0.8.1 replacement and broken 0.8.2 rollback against this historical baseline,
  including data/tool preservation. Confirms the current application remains
  unchanged and stops/removes only the separate test instance.
- Records the historical update scope explicitly. `realWebUpdateVerified` and
  `updateRollbackVerified` cover these signed historical fixtures with the
  current installed updater. `currentVersionUpgradeVerified` remains false:
  testing an upgrade from the current version requires a later signed release.
  No signature or older-version guard is weakened to make the check pass.
- Starts a second launcher and verifies that it reuses the current engine.
- Repeats installation and uninstalls, checking that existing project sentinels
  outside the program directory survive and that shortcuts are removed.

Only test-owned process trees and temporary directories are cleaned up. It does
not terminate an unrelated Ollama service or delete the default projects folder.

The report records the installer SHA256, byte size, Authenticode status, Windows
execution results and exact workflow source commit. A successful automated smoke
test does **not** mean the unsigned installer has a trusted publisher, that
SmartScreen was evaluated, that all GUI interactions were inspected, or that
speech recognition accuracy, voice naturalness, movie comprehension or narrative
quality were validated. Model loading and a minimal inference response are
technical checks with separate report flags. No paid API is used.

After a successful Windows test and successful unit suite, CI commits
`entregas/ResumenLabs-Instalar.exe`, its checksum and
`entregas/validacion-windows.json` to that same dedicated branch. On failure it
commits a failure report without publishing a newly built installer. Report
publication requires GitHub Actions and a repository `GITHUB_TOKEN` with content
write permission. A token-generated commit does not trigger an endless new push
workflow. A source commit arriving during validation safely prevents a stale
non-fast-forward delivery.

If GitHub rejects creation of the workflow, Actions is disabled, the worker never
starts or report publication is denied, there is no real Windows result. Inspect
the actual workflow/report outcome before providing a tested-installer download.

For a developer with a prepared Windows machine, the same check can be run from
the application directory with:

```powershell
./desktop/test-windows.ps1 -Installer ./desktop/dist/ResumenLabs-Instalar.exe -ReportPath ../entregas/validacion-windows.json
```

These are developer validation commands, not installation steps for the end user.
The end user receives the single installer executable after validation succeeds.
