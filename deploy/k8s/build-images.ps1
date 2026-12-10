# Builds the 9 images the manifests use: <Registry>/<service>:<Tag> (defaults travel-assistant, 1.1, the tag in the manifests).
#   Local cluster:  powershell -File deploy\k8s\build-images.ps1     (Docker Desktop Kubernetes uses them directly)
#   GKE:            powershell -File deploy\k8s\build-images.ps1 -Registry us-west1-docker.pkg.dev/<project>/travel-assistant -Push
# The frontend is built with VITE_API_URL=/ so the browser calls the API on the frontend's own address;
# its nginx forwards /api and /graphql to the gateway Service.
param([string]$Registry = 'travel-assistant', [string]$Tag = '1.1', [switch]$Push)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
Set-Location $root

$values = @{}
if (Test-Path .env) {
  foreach ($line in Get-Content .env) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim().Trim('"') }
  }
}
$services = 'gateway', 'user-service', 'trip-service', 'flight-service', 'hotel-service', 'car-rental-service', 'activity-service', 'llm-service'
foreach ($s in $services) {
  docker build -t "$Registry/${s}:$Tag" "backend/$s"
  if ($LASTEXITCODE -ne 0) { throw "build of $s failed" }
}
# Sign in with Google only works on https or localhost, so a build for the cloud (-Push) leaves the button out
$clientId = if ($Push) { '' } else { $values['GOOGLE_CLIENT_ID'] }
$mapsKey = if ($values['GOOGLE_MAPS_API_KEY']) { $values['GOOGLE_MAPS_API_KEY'] } else { $values['GOOGLE_PLACES_API_KEY'] }
docker build -t "$Registry/frontend:$Tag" `
  --build-arg VITE_API_URL=/ `
  --build-arg "VITE_GOOGLE_MAPS_API_KEY=$mapsKey" `
  --build-arg "VITE_GOOGLE_MAP_ID=$($values['GOOGLE_MAP_ID'])" `
  --build-arg "VITE_GOOGLE_CLIENT_ID=$clientId" `
  frontend
if ($LASTEXITCODE -ne 0) { throw 'build of frontend failed' }

if ($Push) {
  foreach ($s in $services + 'frontend') { docker push "$Registry/${s}:$Tag"; if ($LASTEXITCODE -ne 0) { throw "push of $s failed" } }
}
Write-Host "Built $Registry/*:$Tag"
