# Pinned Windows build tool

`nsis-3.11-setup.exe` is the unmodified official NSIS 3.11 installer (1,564,991 bytes). It is checked into source so CI does not depend on Chocolatey or a SourceForge mirror response. It is not an application payload or a release of Resumen Labs.

SHA-256: `38d49f8fe09b1c332b01d0940e57b7258f4447733643273a01c59959ad9d3b0a`.

Source: https://downloads.sourceforge.net/project/nsis/NSIS%203/3.11/nsis-3.11-setup.exe

Independent checksum: https://github.com/microsoft/winget-pkgs/blob/5b99435d994f49a075a80356528f6f423344d613/manifests/n/NSIS/NSIS/3.11/NSIS.NSIS.installer.yaml

The official installer retains its bundled license notices. NSIS license information: https://nsis.sourceforge.io/License

The workflow verifies this checksum before executing it, then checks the compiler version and required includes. Do not replace it or change its hash to accommodate an unverified download.
