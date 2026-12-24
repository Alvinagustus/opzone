#!/usr/bin/env bash
# Fail if the repository tracks anything outside the project scope.
set -euo pipefail
cd "$(dirname "$0")/.."

allowed_root='^(\.gitignore|LICENSE|README\.md)$'
allowed_dirs='^(app|pipeline|docs|scripts|\.idea)/'

bad=0
while IFS= read -r path; do
  if [[ "$path" =~ $allowed_root ]] || [[ "$path" =~ $allowed_dirs ]]; then
    continue
  fi
  echo "out of scope: $path"
  bad=1
done < <(git ls-files)

if [[ $bad -ne 0 ]]; then
  echo "check_repo_scope: FAIL, tracked files outside app/, pipeline/, docs/, scripts/"
  exit 1
fi

echo "check_repo_scope: OK"
