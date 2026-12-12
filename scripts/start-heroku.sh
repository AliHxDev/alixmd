#!/bin/sh
set -e

# Prevent glibc multi-arena native memory fragmentation (Sharp/libvips + SQLite + libuv)
# on 512MB Heroku dynos. MUST be exported before `exec node` starts!
export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
export UV_THREADPOOL_SIZE="${UV_THREADPOOL_SIZE:-4}"

# Determine true container/dyno RAM (MB) to compute a safe V8 --max-old-space-size
# so V8 runs Mark-Sweep GC well before total RSS hits Heroku's 512MB R14 quota.
RAM_MB=""

if [ -n "${CONTAINER_RAM_MB:-}" ] && [ "${CONTAINER_RAM_MB}" -ge 256 ] 2>/dev/null; then
  RAM_MB="${CONTAINER_RAM_MB}"
elif [ -n "${MEMORY_AVAILABLE:-}" ] && [ "${MEMORY_AVAILABLE}" -ge 256 ] 2>/dev/null; then
  RAM_MB="${MEMORY_AVAILABLE}"
elif [ -r /sys/fs/cgroup/memory.max ]; then
  RAW_V2="$(cat /sys/fs/cgroup/memory.max 2>/dev/null || true)"
  case "${RAW_V2}" in
    ""|*[!0-9]*) ;;
    *)
      if [ "${RAW_V2}" -ge 134217728 ] 2>/dev/null && [ "${RAW_V2}" -le 549755813888 ] 2>/dev/null; then
        RAM_MB="$((RAW_V2 / 1048576))"
      fi
      ;;
  esac
elif [ -r /sys/fs/cgroup/memory/memory.limit_in_bytes ]; then
  RAW_V1="$(cat /sys/fs/cgroup/memory/memory.limit_in_bytes 2>/dev/null || true)"
  case "${RAW_V1}" in
    ""|*[!0-9]*) ;;
    *)
      if [ "${RAW_V1}" -ge 134217728 ] 2>/dev/null && [ "${RAW_V1}" -le 549755813888 ] 2>/dev/null; then
        RAM_MB="$((RAW_V1 / 1048576))"
      fi
      ;;
  esac
fi

if [ -z "${RAM_MB}" ] && [ -n "${WEB_MEMORY:-}" ] && [ "${WEB_MEMORY}" -ge 256 ] 2>/dev/null; then
  RAM_MB="${WEB_MEMORY}"
fi

# Default to conservative 512MB profile on Heroku dynos when RAM cannot be detected
if [ -z "${RAM_MB}" ]; then
  if [ -n "${DYNO:-}" ] || [ -n "${HEROKU_APP_NAME:-}" ]; then
    RAM_MB="512"
  else
    RAM_MB="1024"
  fi
fi

if [ -n "${NODE_MAX_OLD_SPACE_MB:-}" ] && [ "${NODE_MAX_OLD_SPACE_MB}" -ge 160 ] 2>/dev/null; then
  OLD_SPACE_MB="${NODE_MAX_OLD_SPACE_MB}"
elif [ "${RAM_MB}" -le 640 ]; then
  OLD_SPACE_MB="220"
elif [ "${RAM_MB}" -le 1280 ]; then
  OLD_SPACE_MB="560"
elif [ "${RAM_MB}" -le 3072 ]; then
  OLD_SPACE_MB="1536"
else
  OLD_SPACE_MB="2048"
fi

# Run pre-bundled dist/server.mjs directly (zero tsx / zero esbuild RAM overhead, <1s boot).
# Falls back to tsx only if dist/server.mjs has not been built yet.
if [ -f "dist/server.mjs" ]; then
  exec node --expose-gc --max-old-space-size="${OLD_SPACE_MB}" dist/server.mjs
else
  exec node --import tsx --expose-gc --max-old-space-size="${OLD_SPACE_MB}" server.ts
fi
