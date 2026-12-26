# Removes Loom for the current user. Add -KeepData to keep settings, clipboard history and notes.
param([switch]$KeepData)
Get-Process Loom -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800
Remove-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'Loom' -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Loom.lnk') -ErrorAction SilentlyContinue
Remove-Item (Join-Path $env:LOCALAPPDATA 'Programs\Loom') -Recurse -Force -ErrorAction SilentlyContinue
if (-not $KeepData) { Remove-Item (Join-Path $env:APPDATA 'Loom') -Recurse -Force -ErrorAction SilentlyContinue }
Write-Host 'Loom removed.'
