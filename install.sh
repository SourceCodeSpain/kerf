#!/bin/sh
# Installs the standalone kerf binary: no Node needed. Linux and macOS.
#
#   curl -fsSL https://kerfcss.dev/install.sh | sh
#
# Settings, as environment variables:
#   KERF_VERSION=0.8.0         a version (default: the latest release)
#   KERF_INSTALL=~/.kerf       where it goes (the binary in $KERF_INSTALL/bin)
#   KERF_NO_MODIFY_PATH=1      don't add it to your shell's PATH
#   KERF_DOWNLOAD_BASE=…       a mirror of the release files
#
# Run it again to update. To remove Kerf, delete the folder and the PATH line.
set -eu

repo="SourceCodeSpain/kerf"
install="${KERF_INSTALL:-$HOME/.kerf}"
bin="$install/bin"

fail() {
  echo "kerf install: $1" >&2
  exit 1
}

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW* | MSYS* | CYGWIN*) fail "on Windows, use PowerShell: irm https://kerfcss.dev/install.ps1 | iex" ;;
  *) fail "no binary for $(uname -s); install with npm instead: npm i -D @kerfcss/kerf" ;;
esac

case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) fail "no binary for $(uname -m); install with npm instead: npm i -D @kerfcss/kerf" ;;
esac

# An x64 shell on Apple Silicon (Rosetta): the native binary is faster.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
  arch=arm64
fi

# Alpine and other musl Linux need the musl build.
target="$os-$arch"
if [ "$os" = linux ] && { [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; }; then
  target="$target-musl"
fi

if [ -n "${KERF_DOWNLOAD_BASE:-}" ]; then
  base="$KERF_DOWNLOAD_BASE"
elif [ -n "${KERF_VERSION:-}" ]; then
  base="https://github.com/$repo/releases/download/v${KERF_VERSION#v}"
else
  base="https://github.com/$repo/releases/latest/download"
fi

command -v curl >/dev/null || fail "needs curl"
command -v tar >/dev/null || fail "needs tar"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

archive="kerf-$target.tar.gz"
echo "Downloading ${archive}..."
curl -fL --progress-bar "$base/$archive" -o "$tmp/$archive" || fail "couldn't download $base/$archive"
curl -fsSL "$base/SHA256SUMS" -o "$tmp/SHA256SUMS" || fail "couldn't download the checksums"

# Check the download against the release's checksums.
want="$(grep " $archive\$" "$tmp/SHA256SUMS" | cut -d' ' -f1)"
if command -v sha256sum >/dev/null; then
  got="$(sha256sum "$tmp/$archive" | cut -d' ' -f1)"
else
  got="$(shasum -a 256 "$tmp/$archive" | cut -d' ' -f1)"
fi
[ -n "$want" ] && [ "$want" = "$got" ] || fail "the download doesn't match its checksum; try again"

mkdir -p "$bin"
tar -xzf "$tmp/$archive" -C "$tmp"
mv "$tmp/kerf" "$bin/kerf"
chmod +x "$bin/kerf"
if ! version="$("$bin/kerf" --version 2>/dev/null)"; then
  case "$target" in
    *-musl) fail "kerf is in $bin but doesn't run: it needs libstdc++ (on Alpine: apk add libstdc++ libgcc)" ;;
    *) fail "kerf is in $bin but doesn't run on this system; install with npm instead: npm i -D @kerfcss/kerf" ;;
  esac
fi
echo "✓ kerf $version installed in $bin"

# Add the folder to PATH in the shell's startup file, once.
case ":$PATH:" in
  *":$bin:"*) exit 0 ;;
esac
if [ -n "${KERF_NO_MODIFY_PATH:-}" ]; then
  echo "Add it to your PATH: export PATH=\"$bin:\$PATH\""
  exit 0
fi
case "$(basename "${SHELL:-sh}")" in
  zsh) profile="${ZDOTDIR:-$HOME}/.zshrc"; line="export PATH=\"$bin:\$PATH\"" ;;
  bash) profile="$HOME/.bashrc"; [ "$os" = darwin ] && profile="$HOME/.bash_profile"; line="export PATH=\"$bin:\$PATH\"" ;;
  fish) profile="$HOME/.config/fish/config.fish"; line="fish_add_path \"$bin\"" ;;
  *) profile="$HOME/.profile"; line="export PATH=\"$bin:\$PATH\"" ;;
esac
if ! grep -qsF "$bin" "$profile"; then
  mkdir -p "$(dirname "$profile")"
  printf '\n# Kerf\n%s\n' "$line" >>"$profile"
  echo "✓ added $bin to PATH in $profile"
fi
echo "Open a new terminal, or run: $line"
