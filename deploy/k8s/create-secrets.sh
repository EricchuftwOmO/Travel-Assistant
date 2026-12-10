#!/usr/bin/env sh
# Creates (or updates) the Kubernetes Secrets from the project's .env file, so no key or password is ever
# written into a manifest or Git. Run from anywhere: sh deploy/k8s/create-secrets.sh
#   db-credentials: DB_USER, DB_PASSWORD (PostgreSQL)
#   app-secrets:    JWT_SECRET, GROQ_API_KEY, SERPAPI_API_KEY, GOOGLE_PLACES_API_KEY, GOOGLE_CLIENT_ID
#                   (empty = that feature is off; the Google client ID is public but belongs to your Google Cloud project)
# Values are passed to kubectl only; nothing is printed.
set -e
cd "$(dirname "$0")/../.."
ENV_FILE=${ENV_FILE:-.env}
NS=travel-assistant

get() { # the value of $1 in .env (last one wins), without surrounding quotes
  [ -f "$ENV_FILE" ] || return 0
  grep -E "^$1=" "$ENV_FILE" | tail -n 1 | cut -d= -f2- | tr -d '\r' | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

DB_USER=$(get DB_USER); DB_USER=${DB_USER:-postgres}
DB_PASSWORD=$(get DB_PASSWORD); DB_PASSWORD=${DB_PASSWORD:-postgres}
JWT_SECRET=$(get JWT_SECRET)
if [ -z "$JWT_SECRET" ]; then
  # No JWT_SECRET in .env: keep the one already in the cluster, or make a random one
  JWT_SECRET=$(kubectl -n "$NS" get secret app-secrets -o jsonpath='{.data.JWT_SECRET}' 2>/dev/null | base64 -d 2>/dev/null || true)
  [ -n "$JWT_SECRET" ] || JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
fi

kubectl create namespace "$NS" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
kubectl -n "$NS" create secret generic db-credentials \
  --from-literal=DB_USER="$DB_USER" \
  --from-literal=DB_PASSWORD="$DB_PASSWORD" \
  --dry-run=client -o yaml | kubectl apply -f -
kubectl -n "$NS" create secret generic app-secrets \
  --from-literal=JWT_SECRET="$JWT_SECRET" \
  --from-literal=GROQ_API_KEY="$(get GROQ_API_KEY)" \
  --from-literal=SERPAPI_API_KEY="$(get SERPAPI_API_KEY)" \
  --from-literal=GOOGLE_PLACES_API_KEY="$(get GOOGLE_PLACES_API_KEY)" \
  --from-literal=GOOGLE_CLIENT_ID="$(get GOOGLE_CLIENT_ID)" \
  --dry-run=client -o yaml | kubectl apply -f -
echo "Secrets db-credentials and app-secrets are ready in namespace $NS."
