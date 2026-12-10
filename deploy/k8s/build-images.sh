#!/usr/bin/env sh
# Builds the 9 images the manifests use: <REGISTRY>/<service>:<TAG> (defaults travel-assistant, 1.1, the tag in the manifests).
#   Local cluster:  sh deploy/k8s/build-images.sh            (Docker Desktop Kubernetes uses them directly)
#   GKE:            REGISTRY=us-west1-docker.pkg.dev/<project>/travel-assistant PUSH=1 sh deploy/k8s/build-images.sh
# The frontend is built with VITE_API_URL=/ so the browser calls the API on the frontend's own address;
# its nginx forwards /api and /graphql to the gateway Service.
set -e
cd "$(dirname "$0")/../.."
REGISTRY=${REGISTRY:-travel-assistant}
TAG=${TAG:-1.1}
get() { [ -f .env ] && grep -E "^$1=" .env | tail -n 1 | cut -d= -f2- | tr -d '\r"' || true; }

SERVICES="gateway user-service trip-service flight-service hotel-service car-rental-service activity-service llm-service"
for s in $SERVICES; do
  docker build -t "$REGISTRY/$s:$TAG" "backend/$s"
done
# Sign in with Google only works on https or localhost, so a build for the cloud (PUSH=1) leaves the button out
CLIENT_ID=$(get GOOGLE_CLIENT_ID); [ "$PUSH" = "1" ] && CLIENT_ID=
MAPS_KEY=$(get GOOGLE_MAPS_API_KEY); [ -n "$MAPS_KEY" ] || MAPS_KEY=$(get GOOGLE_PLACES_API_KEY)
docker build -t "$REGISTRY/frontend:$TAG" \
  --build-arg VITE_API_URL=/ \
  --build-arg VITE_GOOGLE_MAPS_API_KEY="$MAPS_KEY" \
  --build-arg VITE_GOOGLE_MAP_ID="$(get GOOGLE_MAP_ID)" \
  --build-arg VITE_GOOGLE_CLIENT_ID="$CLIENT_ID" \
  frontend

if [ "$PUSH" = "1" ]; then
  for s in $SERVICES frontend; do docker push "$REGISTRY/$s:$TAG"; done
fi
echo "Built $REGISTRY/*:$TAG"
