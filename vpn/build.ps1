# Builds vpn\bin\devstar-vpn.exe, Dev Star's WireGuard VPN, from the official WireGuard Go code.
# Needs Go (https://go.dev/dl); give its folder in $env:GOROOT_BIN if go is not on PATH.
$ErrorActionPreference = 'Stop'
$go = if ($env:GOROOT_BIN) { Join-Path $env:GOROOT_BIN 'go.exe' } else { 'go' }
Push-Location $PSScriptRoot
try {
  if (-not (Test-Path go.sum)) {
    & $go get golang.zx2c4.com/wireguard@latest
    if ($LASTEXITCODE) { throw 'The WireGuard code could not be fetched.' }
  }
  & $go mod tidy
  $env:CGO_ENABLED = '0'; $env:GOOS = 'windows'; $env:GOARCH = 'amd64'
  & $go build -trimpath -ldflags '-s -w -buildid=' -o bin\devstar-vpn.exe .
  if ($LASTEXITCODE) { throw 'The VPN did not build.' }
  # A WireGuard server for the tests (tests\vpn.test.js); not part of Dev Star.
  & $go build -trimpath -ldflags '-s -w -buildid=' -o bin\testserver.exe .\testserver
  if ($LASTEXITCODE) { throw 'The test server did not build.' }
} finally {
  Pop-Location
}
