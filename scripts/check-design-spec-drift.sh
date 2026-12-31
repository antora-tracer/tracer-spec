#!/bin/sh
# Fail a commit that changes a file a design-spec describes without updating
# that spec in the same commit.
#
# `antora-tracer validate` reports this drift after the fact, from the commit
# times of the module and the spec; this catches it while the commit is still
# being written. It reads the staged paths and each design-spec's `describes=`
# attribute, so it needs no graph build and runs in milliseconds.
set -eu

root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root"

specs=docs/modules/specs/partials/design-specs
[ -d "$specs" ] || exit 0

staged=$(git diff --cached --name-only --diff-filter=ACMR)
[ -n "$staged" ] || exit 0

status=0
for spec in "$specs"/*.adoc; do
  [ -e "$spec" ] || continue
  # describes= takes a space-separated list; the header separates attributes
  # with commas, so stop at the first comma or bracket.
  described=$(sed -n 's/.*describes=\([^],]*\).*/\1/p' "$spec" | head -1)
  [ -n "$described" ] || continue
  for path in $described; do
    if printf '%s\n' "$staged" | grep -qxF -- "$path"; then
      if ! printf '%s\n' "$staged" | grep -qxF -- "$spec"; then
        echo "design-spec drift: $path changed but $spec did not" >&2
        status=1
      fi
    fi
  done
done

if [ "$status" -ne 0 ]; then
  echo "Update the design-spec in the same commit, or commit the module alone." >&2
fi
exit "$status"
