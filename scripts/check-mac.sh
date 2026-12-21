#!/bin/sh
set -eu
# Check the local Docker runtime before attempting Rattle's Linux bootstrap.
docker run --rm -i --platform linux/amd64 alpine:3.23 sh -eu <<'CHECK'
uname -sm
apk add --no-cache gcc musl-dev >/dev/null
echo 'int main(void) { __asm__ volatile("vpaddd %ymm0, %ymm0, %ymm0"); return 0; }' |
  gcc -x c - -o /tmp/avx2
/tmp/avx2
echo 'AVX2 instruction passed'
awk '/MemTotal/ {
  printf "Linux VM memory: %.1f GiB (Rattle bootstrap needs 32 GiB)\n", $2/1048576
  if ($2 < 32*1048576) exit 1
}' /proc/meminfo
CHECK
