#!/usr/bin/env bash
# Fail if any tracked or staged path looks like licensed GRID data.
# The only permitted files under a data/ directory are the committed web
# artifacts app/public/data/maps.json and app/public/data/opzone_bundle.json,
# plus the TypeScript source modules in app/src/data/.
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git -C "$script_dir" rev-parse --show-toplevel 2>/dev/null)" || {
  echo "check_no_data: error: scripts/ is not inside a git repository" >&2
  exit 2
}

cd "$repo_root"

mapfile -d '' tracked < <(git ls-files -z)
mapfile -d '' staged < <(git diff --cached --name-only -z --diff-filter=ACMR)

declare -A seen=()
files=()
for path in "${tracked[@]}" "${staged[@]}"; do
  if [[ -z "$path" || -n "${seen["$path"]+x}" ]]; then
    continue
  fi
  seen["$path"]=1
  files+=("$path")
done

extension_pattern='\.(zst|jsonl|parquet|sqlite|duckdb)$'
forbidden_dir_pattern='(^|/)(meta|submission|out|node_modules)/'
data_dir_pattern='(^|/)data/'
offenders=()
for path in "${files[@]}"; do
  if [[ "$path" == "app/public/data/maps.json" || "$path" == "app/public/data/opzone_bundle.json" ]]; then
    continue
  fi
  if [[ "$path" == app/src/data/*.ts && "$path" != app/src/data/*/*.ts ]]; then
    continue
  fi
  if [[ "$path" =~ $forbidden_dir_pattern ]] || [[ "$path" =~ $data_dir_pattern ]] || [[ "${path,,}" =~ $extension_pattern ]]; then
    offenders+=("$path")
  fi
done

if (( ${#offenders[@]} > 0 )); then
  echo "check_no_data: FAIL, licensed data or out-of-scope directories are tracked:" >&2
  printf '  %s\n' "${offenders[@]}" >&2
  exit 1
fi

echo "check_no_data: OK"
