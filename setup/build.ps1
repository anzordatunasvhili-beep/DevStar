# Makes dist\DevStar-Setup-<version>.exe: the setup program with the app and everything it needs inside.
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$version = ([xml](Get-Content "$root\app\DevStar.csproj")).Project.PropertyGroup.Version | Where-Object { $_ }
$work = "$root\setup\obj\package"
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
New-Item -ItemType Directory -Force "$root\dist" | Out-Null

& "$root\vpn\build.ps1"
Push-Location "$root\ui"
npm run build
$ok = $LASTEXITCODE -eq 0
Pop-Location
if (-not $ok) { throw 'The interface did not build.' }
Push-Location "$root\office"
npm run build
$ok = $LASTEXITCODE -eq 0
Pop-Location
if (-not $ok) { throw 'Dev Star Office did not build.' }
# With .NET itself, so the other computer needs nothing but Windows.
dotnet publish "$root\app\DevStar.csproj" -c Release -r win-x64 --self-contained true -p:SatelliteResourceLanguages=en -p:DebugType=none -o "$work\app" -nologo -v q
if ($LASTEXITCODE) { throw 'The app did not build.' }
dotnet build "$root\setup\Setup.csproj" -c Release "-p:Version=$version" -nologo -v q
if ($LASTEXITCODE) { throw 'The setup did not build.' }

Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::CreateFromDirectory("$work\app", "$work\app.zip", 'Optimal', $false)
$setup = "$root\dist\DevStar-Setup-$version.exe"
$out = [IO.File]::Create($setup)
try {
  foreach ($part in "$root\setup\bin\Release\net471\Setup.exe", "$work\app.zip") {
    $in = [IO.File]::OpenRead($part)
    $in.CopyTo($out)
    $in.Dispose()
  }
  $length = (Get-Item "$work\app.zip").Length
  $end = [BitConverter]::GetBytes([long]$length) + [Text.Encoding]::ASCII.GetBytes('DEVSTAR1')
  $out.Write($end, 0, $end.Length)
}
finally { $out.Dispose() }
'{0}  {1:n1} MB' -f $setup, ((Get-Item $setup).Length / 1MB)
