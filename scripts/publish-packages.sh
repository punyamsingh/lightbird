#!/bin/bash
# Publish workspace packages through npm trusted publishing.
set -euo pipefail

cd "${1:-$(dirname "$0")/..}"
expected_version="${2:-}"
package_dirs=(packages/lightbird packages/ui packages/web-component)

if [[ -n "$expected_version" ]]; then
  for package_dir in "${package_dirs[@]}"; do
    version=$(node -p "require('./$package_dir/package.json').version")
    if [[ "$version" != "$expected_version" ]]; then
      echo "$package_dir is at $version, expected $expected_version" >&2
      exit 1
    fi
  done
fi

echo "Building packages..."
pnpm turbo build --filter=@lightbird/core --filter=@lightbird/player-react --filter=@lightbird/player

# A tag from before this check does not have it.
if [[ -f scripts/check-release-files.cjs ]]; then
  echo "Checking what will be published..."
  node scripts/check-release-files.cjs --release
fi

pack_dir=$(mktemp -d)
trap 'rm -f -- "$pack_dir"/*.tgz; rmdir -- "$pack_dir"' EXIT

for package_dir in "${package_dirs[@]}"; do
  manifest="./$package_dir/package.json"
  name=$(node -p 'require(process.argv[1]).name' "$manifest")
  version=$(node -p 'require(process.argv[1]).version' "$manifest")
  published=$(npm view "$name" versions --json --prefer-online | node -p \
    '[JSON.parse(require("node:fs").readFileSync(0, "utf8"))].flat().includes(process.argv[1])' "$version")
  if [[ "$published" == true ]]; then
    echo "$name@$version is already on npm."
    continue
  fi

  echo "Publishing $name@$version..."
  # pnpm pack replaces workspace: dependencies with their registry versions.
  tarball=$(pnpm --dir "$package_dir" pack --pack-destination "$pack_dir" | tail -n 1)
  npm publish "$tarball" --access public
done
