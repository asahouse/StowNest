#!/usr/bin/env bash
# scripts/ci/warm-maven-wrapper.sh
#
# 目的（#25 CI 基建）：把 Maven Wrapper 的发行包（distributionUrl 指向的
# apache-maven-<ver>-bin.zip）在「只下载、不编译」的阶段拉取并落盘到
# ${MAVEN_USER_HOME:-$HOME/.m2}/wrapper/dists，使后面的
# ./mvnw test / verify / package 步骤直接命中本地发行包、不再走下载路径。
#
# 为什么需要它：#32 / #33 的首跑都死在
#   wget: Failed to fetch https://repo.maven.apache.org/.../apache-maven-3.9.9-bin.zip
# 也就是 Maven Wrapper 自己的一次性 wget，未进入编译。workflow 里的 actions/cache
# 负责跨 run 复用，本脚本负责「首次冷启动时下载失败可重试一次」。
#
# 重试边界（严格受限）：
#   * 上限 2 次尝试 = 首次 + 1 次重试，只针对 ./mvnw -v（仅解析/下载发行包 + 打印版本）；
#   * 绝不重试 test / verify / e2e / package 等真实构建步骤；
#   * 不用 --fail-never、不 continue-on-error、不把失败吞成绿。
#   两次都失败就 exit 1，把真正的下载问题暴露出来。
#
# 用法：
#   bash scripts/ci/warm-maven-wrapper.sh <含 mvnw 的目录>
# 例：bash "$GITHUB_WORKSPACE/scripts/ci/warm-maven-wrapper.sh" "$GITHUB_WORKSPACE/apps/server"
set -uo pipefail

MAX_ATTEMPTS=2 # 首次 + 1 次重试

log() { printf '%s\n' "$*"; }
err() {
  printf '::error title=%s::%s\n' "$1" "$2"
  shift 2
  [ "$#" -eq 0 ] || printf '%s\n' "$*"
}

wrapper_dir="${1:-.}"
if [ ! -d "$wrapper_dir" ]; then
  err "Maven wrapper dir missing" "wrapper dir not found: $wrapper_dir"
  exit 1
fi
cd "$wrapper_dir" || {
  err "Maven wrapper dir missing" "cannot cd into $wrapper_dir"
  exit 1
}

# 兜底：部分 checkout 方式会丢掉 mvnw 的可执行位（仓库里是 100755）。
chmod +x ./mvnw || true

properties=.mvn/wrapper/maven-wrapper.properties
if [ ! -f "$properties" ]; then
  err "Maven wrapper properties missing" "$PWD/$properties not found"
  exit 1
fi

distribution_url=$(sed -n 's/^distributionUrl=//p' "$properties" | tr -d '\r')
if [ -z "$distribution_url" ]; then
  err "Maven wrapper properties invalid" "no distributionUrl in $PWD/$properties"
  exit 1
fi

maven_user_home="${MAVEN_USER_HOME:-$HOME/.m2}"
dists_dir="$maven_user_home/wrapper/dists"

log "wrapper dir        : $PWD"
log "distributionUrl    : $distribution_url"
log "wrapper dists dir  : $dists_dir"
log "retry policy       : max ${MAX_ATTEMPTS} attempts for ./mvnw -v (download only; build/test steps are never retried)"

# 只清理「坏掉」的发行包目录：mvnw 的判据是 [ -d "$MAVEN_HOME" ]，
# 一个被中断的解压会留下没有 bin/mvn 的目录，导致下一次直接 exec 失败而不再下载。
purge_broken_dists() {
  [ -d "$dists_dir" ] || return 0
  local home
  while IFS= read -r home; do
    [ -n "$home" ] || continue
    if [ ! -x "$home/bin/mvn" ]; then
      log "removing incomplete wrapper distribution: $home"
      rm -rf -- "$home"
    fi
  done < <(find "$dists_dir" -mindepth 2 -maxdepth 2 -type d 2>/dev/null)
}

attempt=1
while :; do
  log "::group::./mvnw -v (attempt ${attempt}/${MAX_ATTEMPTS}, download only — no compile, no test)"
  ./mvnw -v
  status=$?
  log "::endgroup::"

  [ "$status" -eq 0 ] && break

  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    err "Maven Wrapper distribution unavailable" \
      "./mvnw -v failed after ${MAX_ATTEMPTS} attempt(s) in $PWD (exit ${status}); distributionUrl=${distribution_url}."
    log "--- $dists_dir ---"
    find "$dists_dir" -maxdepth 3 2>/dev/null | head -40 || true
    log "--- end ---"
    exit 1
  fi

  attempt=$((attempt + 1))
  log "::warning title=Retrying Maven Wrapper download::attempt ${attempt}/${MAX_ATTEMPTS} — retry covers ONLY the wrapper distribution download (./mvnw -v); test/verify/package/e2e steps are never retried."
  purge_broken_dists
done

# 断言发行包确实就位：否则后续 ./mvnw 步骤仍可能走下载路径，缓存也就没有意义。
maven_home=""
while IFS= read -r home; do
  [ -n "$home" ] || continue
  if [ -x "$home/bin/mvn" ]; then
    maven_home="$home"
  fi
done < <(find "$dists_dir" -mindepth 2 -maxdepth 2 -type d 2>/dev/null | sort)

if [ -z "$maven_home" ]; then
  err "Maven Wrapper distribution not materialized" \
    "./mvnw -v succeeded but no executable maven home found under $dists_dir — subsequent ./mvnw steps would still download at build time."
  exit 1
fi

log "maven home        : $maven_home"
log "maven home size   : $(du -sh "$maven_home" 2>/dev/null | cut -f1)"
log "OK: Maven Wrapper distribution is warmed up; ./mvnw test/verify/package will reuse $maven_home instead of downloading."
