#!/bin/sh
# Point core.hooksPath at .githooks so the design-spec drift check runs before a
# commit. Run by `pnpm run hooks:install` and by `pnpm install` through the
# `prepare` script.
#
# It does nothing outside a git worktree that holds .githooks, so an install
# from an unpacked tarball or a non-git directory does not fail here.
set -eu

root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
[ -d "$root/.githooks" ] || exit 0
git config core.hooksPath "$root/.githooks"
