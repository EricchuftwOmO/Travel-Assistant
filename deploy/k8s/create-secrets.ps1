# Creates (or updates) the Kubernetes Secrets from the project's .env file, so no key or password is ever
# written into a manifest or Git. Run from anywhere: powershell -File deploy\k8s\create-secrets.ps1
#   db-credentials: DB_USER, DB_PASSWORD (PostgreSQL)
#   app-secrets:    JWT_SECRET, GROQ_API_KEY, SERPAPI_API_KEY, GOOGLE_PLACES_API_KEY, GOOGLE_CLIENT_ID
#                   (empty = that feature is off; the Google client ID is public but belongs to your Google Cloud project)
# Values are passed to kubectl only; nothing is printed.
$ErrorActionPreference = 'Stop'
$root = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$envFile = if ($env:ENV_FILE) { $env:ENV_FILE } else { Join-Path $root '.env' }
$ns = 'travel-assistant'

$values = @{}
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $values[$Matches[1]] = $Matches[2].Trim().Trim('"').Trim("'") }
  }
}
function Get-Setting($name, $default = '') { if ($values[$name]) { $values[$name] } else { $default } }

# Probing kubectl for things that may not exist yet (first run) must not stop the script
function Invoke-Quiet([scriptblock]$command) {
  $saved = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { & $command 2>$null } finally { $ErrorActionPreference = $saved }
}

$jwt = Get-Setting 'JWT_SECRET'
if (-not $jwt) {
  # No JWT_SECRET in .env: keep the one already in the cluster, or make a random one
  $existing = Invoke-Quiet { kubectl -n $ns get secret app-secrets -o jsonpath='{.data.JWT_SECRET}' }
  if ($LASTEXITCODE -eq 0 -and $existing) { $jwt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($existing)) }
  else { $jwt = -join ((1..32) | ForEach-Object { '{0:x2}' -f (Get-Random -Maximum 256) }) }
}

kubectl create namespace $ns --dry-run=client -o yaml | kubectl apply -f - | Out-Null

$db = kubectl -n $ns create secret generic db-credentials `
  "--from-literal=DB_USER=$(Get-Setting 'DB_USER' 'postgres')" `
  "--from-literal=DB_PASSWORD=$(Get-Setting 'DB_PASSWORD' 'postgres')" `
  --dry-run=client -o yaml
$db | kubectl apply -f -
$app = kubectl -n $ns create secret generic app-secrets `
  "--from-literal=JWT_SECRET=$jwt" `
  "--from-literal=GROQ_API_KEY=$(Get-Setting 'GROQ_API_KEY')" `
  "--from-literal=SERPAPI_API_KEY=$(Get-Setting 'SERPAPI_API_KEY')" `
  "--from-literal=GOOGLE_PLACES_API_KEY=$(Get-Setting 'GOOGLE_PLACES_API_KEY')" `
  "--from-literal=GOOGLE_CLIENT_ID=$(Get-Setting 'GOOGLE_CLIENT_ID')" `
  --dry-run=client -o yaml
$app | kubectl apply -f -
Write-Host "Secrets db-credentials and app-secrets are ready in namespace $ns."
