#!/bin/sh
# Point core.hooksPath at the repository's .githooks so the commit hooks run in
# every worktree. Run by `pnpm run hooks:install` and by `pnpm install` through
# the `prepare` script.
#
# core.hooksPath is repository configuration, shared by every worktree, so it
# must name one stable directory: the main worktree's `.githooks`, found through
# the common git directory. Naming the worktree the script runs in lets a second
# worktree overwrite it, and a removed worktree leaves the path dangling — which
# disables every hook silently, since a missing hooks directory is not an error.
#
# It does nothing outside a git worktree that holds .githooks, so an install
# from an unpacked tarball or a non-git directory does not fail here.
set -eu

common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || exit 0
root=$(dirname "$common")
[ -d "$root/.githooks" ] || exit 0
git config core.hooksPath "$root/.githooks"
