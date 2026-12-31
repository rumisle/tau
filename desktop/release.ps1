# Builds the Windows app to publish, on Windows: an installer to download and an archive the app updates itself from.
# Neither is signed. scripts/release.sh runs it (docs/release.md). Usage: release.ps1 <build number>  -> .nsh\release\
param([Parameter(Mandatory)][int]$Build)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$env:Path = "$env:LOCALAPPDATA\nsh\bin;$env:USERPROFILE\.cargo\bin;$env:Path"
if ((nsh --version) -notmatch '^nsh 0\.12\.') { throw "the app needs NSH 0.12, not $(nsh --version)" }
$out = "$PSScriptRoot\.nsh\release"
Remove-Item $out, "$PSScriptRoot\.nsh\out" -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory $out | Out-Null

# Visual C++'s runtime goes in the app: Windows does not come with it.
$env:CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS = '-C target-feature=+crt-static'
cmd /c "nsh package App.tsx --target windows --build $Build 2>&1"
if ($LASTEXITCODE) { throw 'nsh package failed' }
$exe = "$PSScriptRoot\.nsh\out\tau\tau.exe"
if ([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe)) -match 'VCRUNTIME140') { throw "tau.exe needs Visual C++'s runtime" }

# It starts, with data of its own, and says nothing of an error. A task runs it, as ssh has no desktop to open a window on.
$data = Join-Path ([IO.Path]::GetTempPath()) "tau-smoke-$PID"
New-Item -ItemType Directory $data | Out-Null
$start = New-ScheduledTaskAction -Execute cmd.exe -Argument "/c set `"APPDATA=$data`"&& `"$exe`" > `"$data\out.log`" 2>&1"
$user = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive
$running = { Get-Process tau -ErrorAction SilentlyContinue | Where-Object Path -eq $exe }
try {
    Register-ScheduledTask tau-smoke -Action $start -Principal $user -Force | Out-Null
    Start-ScheduledTask tau-smoke
    Start-Sleep 10
    $said = Get-ChildItem $data -Recurse -Filter *.log | Get-Content
    if (-not (& $running) -or -not (Test-Path "$data\dev.tau.desktop") -or $said -match 'ERROR|panicked') { throw "the app does not start: $said" }
    'the app starts'
} finally {
    & $running | Stop-Process -Force
    Unregister-ScheduledTask tau-smoke -Confirm:$false -ErrorAction SilentlyContinue
    Start-Sleep 1
    Remove-Item $data -Recurse -Force -ErrorAction SilentlyContinue
}
Copy-Item "$PSScriptRoot\.nsh\out\tau-setup.exe", "$PSScriptRoot\.nsh\out\tau-*-windows-*.zip" $out
Get-ChildItem $out | Format-Table Name, Length
