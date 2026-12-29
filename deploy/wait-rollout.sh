#!/usr/bin/env bash
# Waits until an ECS service answers only with the new task definition.
#   deploy/wait-rollout.sh <cluster> <service> <task-definition-arn>
#
# `aws ecs wait services-stable` also waits for the old task to be torn down (network interface included):
# about 90 seconds in which every request already gets the new code. This stops as soon as the new tasks
# run and no old one does. ECS stops the old tasks only after the new ones pass their health check, so the
# guarantee is the same: when this returns 0, nobody can reach the old version.
set -uo pipefail
cluster="$1" service="$2" arn="$3"
pause="${WAIT_PAUSE:-5}" max="${WAIT_MAX:-600}"
fine=$((SECONDS + max)) prima=""
query="services[0].[desiredCount, sum(deployments[?taskDefinition=='$arn'].runningCount), sum(deployments[?taskDefinition!='$arn'].runningCount)]"

while [ "$SECONDS" -lt "$fine" ]; do
  # A failed read is not an answer: try again until the time is up.
  if read -r voluti nuovi vecchi < <(aws ecs describe-services --cluster "$cluster" --services "$service" --query "$query" --output text) \
    && [ -n "${vecchi:-}" ]; then
    ora="new $nuovi/$voluti, old $vecchi"
    [ "$ora" = "$prima" ] || echo "$ora"
    prima="$ora"
    if [ "${nuovi%.*}" -ge "${voluti%.*}" ] 2>/dev/null && [ "${vecchi%.*}" -eq 0 ] 2>/dev/null; then
      echo "Rollout done: only the new revision answers."
      exit 0
    fi
  fi
  sleep "$pause"
done

echo "::error::The rollout did not finish in ${max}s (${prima:-service never read})."
aws ecs describe-services --cluster "$cluster" --services "$service" --output json \
  --query 'services[0].{desired:desiredCount,running:runningCount,pending:pendingCount,deployments:deployments[].{status:status,rollout:rolloutState,reason:rolloutStateReason},events:events[:5].message}'
exit 1
