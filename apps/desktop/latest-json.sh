#!/usr/bin/env bash
# Prints the manifest that Asc Desktop reads to update itself.
# Usage: latest-json.sh <folder with the packages> <version> <URL of the release files>
set -euo pipefail
folder=$1 version=$2 base=$3

entry() {
  local package
  package=$(find "$folder" -type f -name "$2")
  # Exactly one package with its signature, or the release fails.
  if [[ ! -f $package || ! -s $package.sig ]]; then
    echo "No signed package for $1" >&2
    return 1
  fi
  # GitHub replaces spaces in the names of release files with dots.
  jq -n --arg platform "$1" --arg signature "$(<"$package.sig")" \
    --arg url "$base/$(basename "$package" | tr ' ' .)" \
    '{($platform): {signature: $signature, url: $url}}'
}

arm=$(entry darwin-aarch64 '*_aarch64.app.tar.gz')
intel=$(entry darwin-x86_64 '*_x64.app.tar.gz')
windows=$(entry windows-x86_64 '*_x64-setup.exe')
linux=$(entry linux-x86_64 '*_amd64.AppImage')
jq -s --arg version "$version" --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  '{version: $version, pub_date: $date, platforms: add}' <<<"$arm $intel $windows $linux"
