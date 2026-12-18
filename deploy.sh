#!/usr/bin/env bash
# Build and deploy javara-events-api from the commit at the tip of origin/main.
#
# What is deployed is always one commit that CI has passed:
#   - HEAD must equal origin/main, with no uncommitted changes to tracked files.
#   - The CI workflow must have succeeded on that commit.
#   - The build uploads `git archive HEAD`, so untracked files on this machine
#     (.env, dist/, node_modules/, notes) never reach the image.
# Both images (API and migrate) are tagged with the commit, so any deploy can
# be rolled back to a known image.
#
# Steps: build both images -> run the migrate job -> deploy the service ->
# smoke test. The migration runs while the old revision still serves traffic,
# so migrations must stay backward compatible with the live code.
#
# Only the image changes on the service and the job. Every other setting (env
# vars, secrets, service account, CPU/memory, access) is kept as it is on
# Cloud Run, so a deploy cannot drop an env var by accident. The service and
# the job must already exist; to create them, follow docs/deployment.md.
#
#   ./deploy.sh                  # deploy
#   DRY_RUN=1 ./deploy.sh        # check and print the commands only
#   SKIP_MIGRATE=1 ./deploy.sh   # deploy without running the migrate job
#
# Settings (environment variables, defaults in brackets):
#   PROJECT   GCP project            [gcloud config get-value project]
#   REGION    Cloud Run region       [asia-southeast2]
#   AR_REPO   Artifact Registry repo [cloud-run-source-deploy]
#   SERVICE   Cloud Run service      [javara-events-api]
#   JOB       Cloud Run migrate job  [javara-events-api-migrate]
set -euo pipefail

cd "$(dirname "$0")"

DRY_RUN=${DRY_RUN:-0}
SKIP_MIGRATE=${SKIP_MIGRATE:-0}
REGION=${REGION:-asia-southeast2}
AR_REPO=${AR_REPO:-cloud-run-source-deploy}
SERVICE=${SERVICE:-javara-events-api}
JOB=${JOB:-javara-events-api-migrate}
PROJECT=${PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}

fail() {
  echo "error: $*" >&2
  exit 1
}

run() {
  printf '+'
  printf ' %q' "$@"
  printf '\n'
  if [[ "$DRY_RUN" != 1 ]]; then
    "$@"
  fi
}

[[ -n "$PROJECT" ]] || fail "no GCP project; set PROJECT or run 'gcloud config set project ...'"
command -v gh >/dev/null || fail "gh (GitHub CLI) is needed to check the CI result"
command -v curl >/dev/null || fail "curl is needed for the smoke test"

# 1. Deploy only the commit at the tip of origin/main.
git fetch --quiet origin main
SHA=$(git rev-parse HEAD)
[[ "$SHA" == "$(git rev-parse origin/main)" ]] ||
  fail "HEAD is not origin/main; run 'git switch main && git pull' first"
git diff --quiet HEAD ||
  fail "tracked files have uncommitted changes; they would not be deployed. Commit or stash them"
SHORT_SHA=$(git rev-parse --short=7 HEAD)

# 2. ...and only once CI has passed on it.
CI=$(gh run list --commit "$SHA" --workflow ci.yml --limit 1 \
  --json status,conclusion --jq '.[0] | "\(.status) \(.conclusion)"')
case "$CI" in
"completed success") ;;
"") fail "no CI run found for $SHORT_SHA" ;;
completed*) fail "CI failed for $SHORT_SHA ($CI); fix main before deploying" ;;
*) fail "CI is still running for $SHORT_SHA ($CI); wait for it to finish" ;;
esac

# 3. The service and the job must exist: this script only swaps their image.
gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --format 'value(metadata.name)' >/dev/null 2>&1 ||
  fail "service $SERVICE not found in $PROJECT/$REGION; create it first (docs/deployment.md)"
if [[ "$SKIP_MIGRATE" != 1 ]]; then
  gcloud run jobs describe "$JOB" --project "$PROJECT" --region "$REGION" \
    --format 'value(metadata.name)' >/dev/null 2>&1 ||
    fail "job $JOB not found in $PROJECT/$REGION; create it first (docs/deployment.md)"
fi

IMAGE_BASE="$REGION-docker.pkg.dev/$PROJECT/$AR_REPO"
IMAGE="$IMAGE_BASE/$SERVICE:$SHORT_SHA"
MIGRATE_IMAGE="$IMAGE_BASE/javara-events-api-migrate:$SHORT_SHA"
PREVIOUS=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --format 'value(status.latestReadyRevisionName)')
echo "project=$PROJECT region=$REGION service=$SERVICE commit=$SHORT_SHA"
echo "image=$IMAGE"
echo "current revision=$PREVIOUS (roll back to it if the smoke test fails)"

# 4. Build both images from the committed files only.
SRC=$(mktemp -d)
trap 'rm -rf "$SRC"' EXIT
git archive HEAD | tar -x -C "$SRC"
run gcloud builds submit "$SRC" \
  --project "$PROJECT" \
  --config "$SRC/cloudbuild.yaml" \
  --substitutions "_TAG=$SHORT_SHA,_REGION=$REGION,_REPOSITORY=$AR_REPO"

# 5. Apply migrations with the migrate image of the same commit.
if [[ "$SKIP_MIGRATE" == 1 ]]; then
  echo "SKIP_MIGRATE=1: migrate job not run"
else
  run gcloud run jobs update "$JOB" \
    --project "$PROJECT" \
    --region "$REGION" \
    --image "$MIGRATE_IMAGE"
  run gcloud run jobs execute "$JOB" \
    --project "$PROJECT" \
    --region "$REGION" \
    --wait
fi

# 6. Roll out the new image. Settings not named here stay as they are.
run gcloud run deploy "$SERVICE" \
  --project "$PROJECT" \
  --region "$REGION" \
  --image "$IMAGE"

if [[ "$DRY_RUN" == 1 ]]; then
  echo "dry run: nothing deployed"
  exit 0
fi

# 7. Smoke test: the serving revision runs the new image, and the API answers.
LIVE_IMAGE=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --format 'value(spec.template.spec.containers[0].image)')
[[ "$LIVE_IMAGE" == "$IMAGE" ]] ||
  fail "service runs $LIVE_IMAGE, expected $IMAGE"
URL=$(gcloud run services describe "$SERVICE" --project "$PROJECT" --region "$REGION" \
  --format 'value(status.url)')
for attempt in 1 2 3 4 5; do
  if HEALTH=$(curl -fsS --max-time 20 "$URL/api/v1/health"); then
    curl -fsS --max-time 20 -o /dev/null "$URL/api/v1/events" ||
      fail "$URL/api/v1/health answers, but GET /api/v1/events fails; check the Cloud Run logs or roll back to $PREVIOUS"
    echo "done: $URL is live at $SHORT_SHA"
    echo "$HEALTH"
    echo "rollback: gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions $PREVIOUS=100"
    exit 0
  fi
  echo "waiting for $URL/api/v1/health (attempt $attempt)"
  sleep 5
done
fail "deployed, but $URL/api/v1/health does not answer; check the Cloud Run logs or roll back to $PREVIOUS"
