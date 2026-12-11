# Creates Desktop and Start menu shortcuts (with resources\icon.ico) that
# starts the built app. Run it through `npm run shortcut`, which builds first.
$ErrorActionPreference = 'Stop'

$app = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $app 'node_modules\electron\dist\electron.exe'
$resources = Join-Path $app 'resources'
$ico = Join-Path $resources 'icon.ico'

if (-not (Test-Path $electron)) { throw "Electron is missing. Run npm install in $app first." }
if (-not (Test-Path (Join-Path $app 'out\main\index.js'))) { throw 'The app is not built. Run npm run build first.' }

# ---- Icon: resources\icon.ico, built from icon.svg by `npm run icon` ----
if (-not (Test-Path $ico)) { throw "The icon is missing. Run npm run icon in $app first." }

# ---- Shortcuts: Desktop and Start menu (so Windows search finds "Dev Star") ----
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in [Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) {
    # Shortcuts from before the rename to Dev Star.
    $old = Join-Path $folder 'Sonico Browser.lnk'
    if (Test-Path $old) { Remove-Item $old }
    $lnk = Join-Path $folder 'Dev Star.lnk'
    $s = $shell.CreateShortcut($lnk)
    $s.TargetPath = $electron
    $s.Arguments = "`"$app`""
    $s.WorkingDirectory = $app
    $s.IconLocation = "$ico,0"
    $s.Description = 'Dev Star'
    $s.Save()
    Write-Host "Shortcut created: $lnk"
}

# ---- Taskbar pin: updated in place (deleting or renaming a pinned shortcut unpins it) ----
$pinned = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
if (Test-Path $pinned) {
    Get-ChildItem $pinned -Filter *.lnk | ForEach-Object {
        $s = $shell.CreateShortcut($_.FullName)
        if ($s.TargetPath -eq $electron -and $s.Arguments -eq "`"$app`"") {
            $s.IconLocation = "$ico,0"
            $s.Description = 'Dev Star'
            $s.Save()
            Write-Host "Taskbar pin updated: $($_.FullName)"
        }
    }
}

# ---- Make Windows drop its cached copy of the old icon ----
& "$env:SystemRoot\System32\ie4uinit.exe" -show
