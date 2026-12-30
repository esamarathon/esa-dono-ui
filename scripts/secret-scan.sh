#!/usr/bin/env bash
# Scan for secrets with the pinned gitleaks and .gitleaks.toml.
#   staged           what is about to be committed (pre-commit hook)
#   push <remote>    commits the remote does not have yet; refs on stdin (pre-push hook)
#   all              the checkout and its whole history (CI)
# Any problem, a failed download included, exits non-zero: no scan, no commit or push.
set -euo pipefail

VERSION=8.18.2
cd "$(git rev-parse --show-toplevel)"

fail() {
  echo "secret-scan: $*" >&2
  exit 1
}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) asset=linux_x64 sum=6298c9235dfc9278c14b28afd9b7fa4e6f4a289cb1974bd27949fc1e9122bdee ;;
  Linux-aarch64) asset=linux_arm64 sum=4df25683f95b9e1dbb8cc71dac74d10067b8aba221e7f991e01cafa05bcbd030 ;;
  Darwin-x86_64) asset=darwin_x64 sum=b2dc4f853128062856273d422e2f29791a036641c1655feb83192078970fbfc0 ;;
  Darwin-arm64) asset=darwin_arm64 sum=7be53fa77d7ec10cb8a7085d6ebcf375d55dd4c71f2cf6e7e6bf11554847a095 ;;
  *) asset='' sum='' ;;
esac

if [ -n "$asset" ]; then
  cache="${XDG_CACHE_HOME:-$HOME/.cache}/esa-dono-ui/gitleaks-$VERSION"
  gitleaks="$cache/gitleaks"
  if [ ! -x "$gitleaks" ]; then
    mkdir -p "$cache"
    tmp=$(mktemp -d "$cache/download.XXXXXX")
    curl -fsSL -o "$tmp/gitleaks.tar.gz" \
      "https://github.com/gitleaks/gitleaks/releases/download/v$VERSION/gitleaks_${VERSION}_$asset.tar.gz" ||
      fail "could not download gitleaks $VERSION"
    actual=$( (sha256sum "$tmp/gitleaks.tar.gz" 2>/dev/null || shasum -a 256 "$tmp/gitleaks.tar.gz") | cut -d' ' -f1)
    [ "$actual" = "$sum" ] || fail "gitleaks $VERSION has the wrong checksum"
    tar -xzf "$tmp/gitleaks.tar.gz" -C "$tmp" gitleaks
    mv "$tmp/gitleaks" "$gitleaks"
    rm "$tmp/gitleaks.tar.gz"
    rmdir "$tmp"
  fi
else
  gitleaks=$(command -v gitleaks) || fail "install gitleaks for this platform first"
fi

scan() {
  "$gitleaks" "$@" --config .gitleaks.toml --no-banner --redact --verbose ||
    fail "possible secret found (or the scan failed). Remove it, and rotate it if it is real."
}

case "${1:-}" in
  staged) scan protect --staged ;;
  push)
    remote=${2:?remote name}
    while read -r _ local_sha _ _; do
      [[ $local_sha =~ ^0+$ ]] && continue # deleting a remote branch
      scan detect --log-opts "$local_sha --not --remotes=$remote"
    done
    ;;
  all)
    scan detect --no-git
    scan detect
    ;;
  *) fail "usage: secret-scan.sh staged | push <remote> | all" ;;
esac
