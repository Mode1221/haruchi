#!/bin/sh
# 하루치 설치 (macOS, Linux). Node 가 없는 컴퓨터에서도 된다.
#   curl -fsSL https://raw.githubusercontent.com/Mode1221/haruchi/main/install.sh | sh
# Node 22.13 이상이 이미 있으면 그것을 쓴다. 없으면 nodejs.org 에서 받아 ~/.haruchi/node 에 둔다
# (관리자 권한이 필요 없고, 이 폴더 밖은 건드리지 않는다).
set -eu

REPO="Mode1221/haruchi"
NODE_LINE="latest-v24.x"
DATA="$HOME/.haruchi"
OWN="$DATA/node"

fail() { echo "$1" >&2; exit 1; }
command -v curl >/dev/null 2>&1 || fail "curl 이 필요해요."
command -v tar >/dev/null 2>&1 || fail "tar 가 필요해요."

# 이 node 가 22.13 이상인가
node_ok() {
  [ -x "$1" ] || return 1
  "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' >/dev/null 2>&1
}

NODE=""
# HARUCHI_OWN_NODE=1 이면 컴퓨터에 있는 Node 를 쓰지 않는다(자동 확인용).
if [ -z "${HARUCHI_OWN_NODE:-}" ]; then
  FOUND="$(command -v node 2>/dev/null || true)"
  if [ -n "$FOUND" ] && node_ok "$FOUND"; then NODE="$FOUND"; fi
fi
if [ -z "$NODE" ] && node_ok "$OWN/bin/node"; then NODE="$OWN/bin/node"; fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/haruchi.XXXXXX")"
trap 'rm -rf "$TMP"' EXIT

if [ -z "$NODE" ]; then
  case "$(uname -s)" in
    Darwin) OS="darwin" ;;
    Linux) OS="linux" ;;
    *) fail "이 운영체제에는 Node 를 받아 올 수 없어요. Node 22.13 이상을 먼저 깔아 주세요." ;;
  esac
  case "$(uname -m)" in
    arm64|aarch64) ARCH="arm64" ;;
    x86_64|amd64) ARCH="x64" ;;
    *) fail "이 컴퓨터용 Node 를 찾지 못했어요. Node 22.13 이상을 먼저 깔아 주세요." ;;
  esac
  echo "Node 22.13 이상이 없어서 하루치 전용으로 받아 와요: $OWN"
  LINE="$(curl -fsSL "https://nodejs.org/dist/$NODE_LINE/SHASUMS256.txt" | grep -E " node-v[0-9.]+-$OS-$ARCH\.tar\.gz\$" | head -n 1)"
  [ -n "$LINE" ] || fail "받아 올 Node 를 찾지 못했어요."
  SUM="${LINE%% *}"
  FILE="${LINE##* }"
  curl -fsSL "https://nodejs.org/dist/$NODE_LINE/$FILE" -o "$TMP/$FILE"
  if command -v sha256sum >/dev/null 2>&1; then GOT="$(sha256sum "$TMP/$FILE")"; else GOT="$(shasum -a 256 "$TMP/$FILE")"; fi
  [ "${GOT%% *}" = "$SUM" ] || fail "받은 Node 파일이 깨졌어요. 다시 해 주세요."
  rm -rf "$OWN"
  mkdir -p "$OWN"
  tar -xzf "$TMP/$FILE" -C "$OWN" --strip-components=1
  NODE="$OWN/bin/node"
  node_ok "$NODE" || fail "받은 Node 가 이 컴퓨터에서 돌지 않아요."
fi
echo "쓰는 Node: $NODE"

mkdir -p "$TMP/app"
# HARUCHI_FROM 에 커밋 번호(40자)가 있으면 그 커밋을 받는다(자동 검사용). 보통은 main.
REF="refs/heads/main"
case "${HARUCHI_FROM:-}" in ""|*[!0-9a-f]*) ;; *) [ "${#HARUCHI_FROM}" -eq 40 ] && REF="$HARUCHI_FROM" ;; esac
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$TMP/app.tgz"
tar -xzf "$TMP/app.tgz" -C "$TMP/app" --strip-components=1
"$NODE" --no-warnings "$TMP/app/bin/haruchi.mjs" install "$@"
