#!/bin/sh
# Resilient POSIX launcher for Heroku-24 / Linux containers.
# Never uses fragile `set -e` around integer parsing so decimal/whitespace env vars never abort boot.

# Prevent glibc multi-arena native memory fragmentation (Sharp/libvips + SQLite + libuv)
# on 512MB Heroku dynos. MUST be exported before `exec node` starts!
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
export UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-4}"

parse_int_mb() {
  RAW_VAL="$1"
  # Trim whitespace and drop any trailing decimal part (e.g. "512.0" -> "512")
  CLEAN_VAL="$(printf '%s' "$RAW_VAL" | tr -d ' \t\r\n' | cut -d. -f1)"
  case "$CLEAN_VAL" in
    ""|*[!0-9]*)
      printf ''
      ;;
    *)
      printf '%s' "$CLEAN_VAL"
      ;;
  esac
}

RAM_MB=""

CAND="$(parse_int_mb "${CONTAINER_RAM_MB:-}")"
if [ -n "$CAND" ] && [ "$CAND" -ge 256 ] 2>/dev/null; then
  RAM_MB="$CAND"
fi

if [ -z "$RAM_MB" ]; then
  CAND="$(parse_int_mb "${MEMORY_AVAILABLE:-}")"
  if [ -n "$CAND" ] && [ "$CAND" -ge 256 ] 2>/dev/null; then
    RAM_MB="$CAND"
  fi
fi

if [ -z "$RAM_MB" ] && [ -r /sys/fs/cgroup/memory.max ]; then
  RAW_V2="$(parse_int_mb "$(cat /sys/fs/cgroup/memory.max 2>/dev/null)")"
  if [ -n "$RAW_V2" ] && [ "$RAW_V2" -ge 134217728 ] 2>/dev/null && [ "$RAW_V2" -le 549755813888 ] 2>/dev/null; then
    RAM_MB="$((RAW_V2 / 1048576))"
  fi
fi

if [ -z "$RAM_MB" ] && [ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]; then
  RAW_V1="$(parse_int_mb "$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null)")"
  if [ -n "$RAW_V1" ] && [ "$RAW_V1" -ge 134217728 ] 2>/dev/null && [ "$RAW_V1" -le 549755813888 ] 2>/dev/null; then
    RAM_MB="$((RAW_V1 / 1048576))"
  fi
fi

if [ -z "$RAM_MB" ]; then
  CAND="$(parse_int_mb "${WEB_MEMORY:-}")"
  if [ -n "$CAND" ] && [ "$CAND" -ge 256 ] 2>/dev/null; then
    RAM_MB="$CAND"
  fi
fi

# Default to conservative 512MB profile on Heroku dynos when RAM cannot be detected
if [ -z "$RAM_MB" ]; then
  if [ -n "${DYNO:-}" ] || [ -n "${HEROKU_APP_NAME:-}" ]; then
    RAM_MB="512"
  else
    RAM_MB="1024"
  fi
fi

OLD_SPACE_OVERRIDE="$(parse_int_mb "${NODE_MAX_OLD_SPACE_MB:-}")"
if [ -n "$OLD_SPACE_OVERRIDE" ] && [ "$OLD_SPACE_OVERRIDE" -ge 160 ] 2>/dev/null; then
  OLD_SPACE_MB="$OLD_SPACE_OVERRIDE"
elif [ "$RAM_MB" -le 640 ] 2>/dev/null; then
  # 288MB gives V8 enough headroom for multi-session reconnects + GitHub Vault JSON without SIGABRT
  # while keeping total RSS well under Heroku's 512MB R14 / 1024MB R15 ceiling.
  OLD_SPACE_MB="288"
elif [ "$RAM_MB" -le 1280 ] 2>/dev/null; then
  OLD_SPACE_MB="560"
elif [ "$RAM_MB" -le 3072 ] 2>/dev/null; then
  OLD_SPACE_MB="1536"
else
  OLD_SPACE_MB="2048"
fi

# Run pre-bundled dist/server.mjs directly (zero tsx / zero esbuild RAM overhead, <1s boot).
# Falls back to tsx only if dist/server.mjs has not been built yet.
if [ -f "dist/server.mjs" ]; then
  echo "[MR ALI MD] Launching production bundle dist/server.mjs (ram=${RAM_MB}MB, old-space=${OLD_SPACE_MB}MB, malloc-arenas=${MALLOC_ARENA_MAX})"
  exec node --expose-gc --max-old-space-size="${OLD_SPACE_MB}" dist/server.mjs
else
  echo "[MR ALI MD] Launching server.ts via tsx fallback (ram=${RAM_MB}MB, old-space=${OLD_SPACE_MB}MB, malloc-arenas=${MALLOC_ARENA_MAX})"
  exec node --import tsx --expose-gc --max-old-space-size="${OLD_SPACE_MB}" server.ts
fi
