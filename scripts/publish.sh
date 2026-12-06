#!/usr/bin/env bash
set -euo pipefail
export TZ=UTC
case "${RELEASE_REF:-}" in
  refs/heads/main) tag= ;;
  refs/tags/v*) tag=${RELEASE_REF#refs/tags/}; git check-ref-format "refs/tags/$tag" ;;
  *) echo 'Publish requires main or a v* release tag.' >&2; exit 1 ;;
esac
# Checkout fetches all history, but only origin/public may become a snapshot parent.
source_commit=$(git rev-parse refs/remotes/origin/main)
if [ -n "$tag" ]; then
  [ "$(git rev-parse "refs/tags/$tag^{commit}")" = "$source_commit" ] || {
    echo 'Release tag must point at current main.' >&2; exit 1;
  }
fi
umask 077
PUBLIC_SCRATCH=$(mktemp -d)
export PUBLIC_SCRATCH
trap 'rm -rf "$PUBLIC_SCRATCH"' EXIT
tree=$(bash scripts/public-tree.sh "$source_commit")
parent=()
if git show-ref --verify --quiet refs/remotes/origin/public; then
  tip=$(git rev-parse refs/remotes/origin/public)
  bash scripts/public-guard.sh "$tip"
  parent=(-p "$tip")
fi
# Identity overrides are restricted to this unsigned public snapshot job.
export GIT_AUTHOR_NAME=h1n054ur GIT_COMMITTER_NAME=h1n054ur
export GIT_AUTHOR_EMAIL=78293294+h1n054ur@users.noreply.github.com
export GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"
export GIT_AUTHOR_DATE="$(date -u '+%s') +0000" GIT_COMMITTER_DATE="$(date -u '+%s') +0000"
if [ -n "${tip:-}" ] && [ "$(git rev-parse "$tip^{tree}")" = "$tree" ]; then
  snapshot=$tip
else
  snapshot=$(git -c commit.gpgsign=false commit-tree "$tree" "${parent[@]}" -m 'chore(release): publish public snapshot')
fi
bash scripts/public-guard.sh "$snapshot"
# Retain snapshots on the private forge, even before the external repository is ready.
git push --no-follow-tags origin "$snapshot:refs/heads/public"
if [ -z "${PUBLIC_DEPLOY_KEY:-}" ]; then
  echo 'PUBLIC_DEPLOY_KEY is empty. Skipping GitHub push.'
  exit 0
fi
printf '%s\n' "$PUBLIC_DEPLOY_KEY" > "$PUBLIC_SCRATCH/key"
unset PUBLIC_DEPLOY_KEY
printf '%s\n' 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' > "$PUBLIC_SCRATCH/known_hosts"
export GIT_SSH_COMMAND="ssh -i $PUBLIC_SCRATCH/key -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$PUBLIC_SCRATCH/known_hosts"
refs=("$snapshot:refs/heads/main")
# Lightweight public tags target snapshots, never private annotated tag objects.
if [ -n "$tag" ]; then refs+=("$snapshot:refs/tags/$tag"); fi
git -c core.hooksPath=/dev/null push --atomic --no-follow-tags ssh://git@github.com/h1n054ur/cf_ai_agentify.git "${refs[@]}"
