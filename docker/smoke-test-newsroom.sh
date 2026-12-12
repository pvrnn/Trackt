#!/bin/sh
# Smoke test for the apps/newsroom image: every compiled module and the prompt
# bundles load as the runtime user, and the agent refuses to start without its
# configuration. A real run needs a catalog and a model endpoint, so none is
# attempted. Used by CI on every PR; runs locally too:
#
#   docker build -t trackt-newsroom:smoke -f apps/newsroom/Dockerfile . \
#     && docker/smoke-test-newsroom.sh trackt-newsroom:smoke
set -eu

IMAGE="${1:-trackt-newsroom:smoke}"

docker run --rm "$IMAGE" node --input-type=module -e "
  await import('/app/apps/newsroom/dist/run.js');
  const { loadPrompts, PROMPT_STEPS } = await import('/app/apps/newsroom/dist/prompts.js');
  const prompts = loadPrompts();
  for (const step of PROMPT_STEPS) prompts.resolve(step, 'any-model');
  console.log('[smoke] modules and prompt bundles load: ' + PROMPT_STEPS.join(', '));
"

if out=$(docker run --rm "$IMAGE" 2>&1); then
  echo "[smoke] the agent started without CATALOG_ADMIN_TOKEN" >&2
  exit 1
fi
if ! echo "$out" | grep -q 'CATALOG_ADMIN_TOKEN'; then
  echo "$out" >&2
  echo "[smoke] the agent failed for another reason than its missing configuration" >&2
  exit 1
fi
echo "[smoke] refuses to start unconfigured"
