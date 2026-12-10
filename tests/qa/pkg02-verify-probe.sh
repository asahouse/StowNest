#!/usr/bin/env bash
# PKG-02 独立复验探针：A~H + R1/R2 的 HTTP/SQL 实测（QA 侧自建，不触碰产品代码）。
#
# 前置：
#   1) dev profile 后端跑在 QA_BASE（默认 http://127.0.0.1:8080），库为 QA_DB（默认 stownest_qa_pkg02）。
#   2) 后端**不要**注入 STOWNEST_INVITE_JOIN_PER_USER，否则 C 段的 429 探针不会触发默认阈值；
#      登录 IP 限流请设 STOWNEST_LOGIN_IP_LIMIT=400。
#   3) 需要 stownest-postgres 容器与 stownest-redis 容器（redis 端口用 REDIS_PORT 指定，默认 6380）。
#
#   bash tests/qa/pkg02-verify-probe.sh 2>&1 | tee /tmp/pkg02-probe.log
set -uo pipefail

B=${QA_BASE:-http://127.0.0.1:8080/api/v1}
PGC=${QA_PG_CONTAINER:-stownest-postgres}
QA_DB=${QA_DB:-stownest_qa_pkg02}
REDIS_PORT=${QA_REDIS_PORT:-6380}
PASS=stownest123
BODYF=/tmp/pkg02-probe.body

psqlq() { docker exec "$PGC" psql -U stownest -d "$QA_DB" -tAc "$1"; }
psqlf() { docker exec "$PGC" psql -U stownest -d "$QA_DB" -c "$1"; }
redis_() { docker exec stownest-redis redis-cli "$@"; }
say() { printf '\n== %s ==\n' "$*"; }

# curl 包装：打印 HTTP 状态，其余输出留在 $BODYF，用 show() 截取片段。
code() { # code METHOD PATH TOKEN [BODY] [EXTRA_HEADER]
  local m=$1 p=$2 t=$3 body=${4:-} extra=${5:-}
  local args=(-s -o "$BODYF" -w '%{http_code}' -X "$m" "$B$p" -H "Authorization: Bearer $t")
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' -d "$body")
  [ -n "$extra" ] && args+=(-H "$extra")
  curl "${args[@]}"
}
show() { head -c 240 "$BODYF" 2>/dev/null; echo; }
jget() { python -c "import sys,json;d=json.load(sys.stdin);print($1)" 2>/dev/null; }
login() {
  curl -s -X POST "$B/auth/login" -H 'Content-Type: application/json' \
    -d "{\"username\":\"$1\",\"password\":\"$PASS\",\"deviceType\":\"WEB\"}" | jget "d['data']['token']"
}
# 直插 room/furniture/compartment（探针屋企没有种子空间，物品写接口需要本屋企的 compartmentId）
make_compartment() { # make_compartment HOUSEHOLD_ID -> compartmentId（单语句 CTE，避免多次 docker exec 交错）
  docker exec "$PGC" psql -U stownest -d "$QA_DB" -tAq -c "
WITH r AS (
  INSERT INTO rooms (household_id, code, name, sort_order) VALUES ($1,'qa_room','QA Room',0) RETURNING id
), f AS (
  INSERT INTO furnitures (household_id, room_id, name, short_name, template_type, pos_json, size_json)
  SELECT $1, r.id, 'QA Cabinet','QA','wardrobe_tall','[0,0,0]','[1,1,1]' FROM r RETURNING id
)
INSERT INTO compartments (household_id, furniture_id, name, kind, local_offset_json, size_json, slide_dir_json, sort_order)
SELECT $1, f.id, 'QA Compartment','drawer','[0,0,0]','[1,1,1]','[0,0,1]',0 FROM f
RETURNING id" | tr -d ' \r\n'
}

# 清空邀请码兑换限流键，避免上一次探针运行的计数影响本次（C 段会显式重建）
for uid in 1 2 3; do redis_ DEL "stownest:rl:invite:join:user:$uid" >/dev/null 2>&1; done

DT=$(login demo); MT=$(login mom); AT=$(login dad)
say "0. 登录（真实后端 /api/v1/auth/login）"
echo "demo=${DT:0:8}...  mom=${MT:0:8}...  dad=${AT:0:8}..."
DEMOID=$(psqlq "SELECT id FROM users WHERE username='demo'"); MOMID=$(psqlq "SELECT id FROM users WHERE username='mom'"); DADID=$(psqlq "SELECT id FROM users WHERE username='dad'")
echo "userId: demo=$DEMOID mom=$MOMID dad=$DADID"

# ============================================================ D + E：VIEWER 越权 / 角色即时生效
say "D-0 建探针屋企 H_D（demo=OWNER）+ 本屋企 compartment"
S=$(code POST /households "$DT" '{"name":"QAPROBE-D"}'); HD=$(jget "d['data']['householdId']" <"$BODYF"); echo "create H_D -> HTTP $S householdId=$HD"
COMPD=$(make_compartment "$HD"); echo "compartmentId=$COMPD"
CODE=$(code POST "/households/$HD/invites" "$DT" '{"defaultRole":"MEMBER"}'); INVD=$(jget "d['data']['inviteCode']" <"$BODYF"); echo "invite -> HTTP $CODE code=$INVD"
S=$(code POST /households/join "$MT" "{\"inviteCode\":\"$INVD\"}"); echo "mom join H_D -> HTTP $S"

say "E-1a MEMBER 基线：写接口 200（证明后续 403 是角色导致，不是 compartment 不匹配）"
S=$(code POST "/households/$HD/items" "$MT" "{\"compartmentId\":$COMPD,\"name\":\"qa-member-item\"}"); echo "MEMBER POST items -> HTTP $S  $(show)"
ITEMD=$(jget "d['data']['item']['id']" <"$BODYF"); echo "  itemId=$ITEMD"

say "D-1 降为 VIEWER 后逐一验证写接口 403 / 读接口 200"
S=$(code PATCH "/households/$HD/members/$MOMID/role" "$DT" '{"role":"VIEWER"}'); echo "PATCH mom->VIEWER -> HTTP $S"
S=$(code POST "/households/$HD/items" "$MT" "{\"compartmentId\":$COMPD,\"name\":\"qa-viewer-create\"}"); echo "  VIEWER POST items(create)      -> HTTP $S  $(show)"
S=$(code POST "/households/$HD/items/$ITEMD/take" "$MT" '{"expectedVersion":1}'); echo "  VIEWER POST items/{id}/take    -> HTTP $S  $(show)"
S=$(code POST "/households/$HD/items/$ITEMD/return" "$MT" '{"expectedVersion":1}'); echo "  VIEWER POST items/{id}/return  -> HTTP $S  $(show)"
S=$(code DELETE "/households/$HD/items/$ITEMD" "$MT"); echo "  VIEWER DELETE items/{id}       -> HTTP $S  $(show)"
S=$(code POST "/households/$HD/media/presign" "$MT" '{"filename":"qa.jpg","contentType":"image/jpeg","contentLength":2048}'); echo "  VIEWER POST media/presign      -> HTTP $S  $(show)"
S=$(code POST "/households/$HD/invites" "$MT" '{"defaultRole":"MEMBER"}'); echo "  VIEWER POST invites            -> HTTP $S  $(show)"
S=$(code GET "/households/$HD/members" "$MT"); echo "  VIEWER GET members  (读放行)   -> HTTP $S"
S=$(code GET "/households/$HD/snapshot" "$MT"); echo "  VIEWER GET snapshot (读放行)   -> HTTP $S"
S=$(code GET "/households/$HD/items" "$MT"); echo "  VIEWER GET items    (读放行)   -> HTTP $S"
S=$(code GET "/households/$HD/items/search?q=qa" "$MT"); echo "  VIEWER GET items/search (读放行) -> HTTP $S"

say "E-1b 同一 token 从 MEMBER→VIEWER 后紧接着写操作 403（文档 §3.2：无需重登）"
S=$(code PATCH "/households/$HD/members/$MOMID/role" "$DT" '{"role":"MEMBER"}'); echo "API mom->MEMBER -> HTTP $S"
S=$(code POST "/households/$HD/items" "$MT" "{\"compartmentId\":$COMPD,\"name\":\"qa-before-downgrade\"}"); echo "同一 token POST items -> HTTP $S（期望 200）"
S=$(code PATCH "/households/$HD/members/$MOMID/role" "$DT" '{"role":"VIEWER"}'); echo "API mom->VIEWER（同一条 token 不换） -> HTTP $S"
S=$(code POST "/households/$HD/items" "$MT" "{\"compartmentId\":$COMPD,\"name\":\"qa-after-downgrade\"}"); echo "紧接着 POST items -> HTTP $S（期望 403，无需重登）  $(show)"
S=$(code GET "/households/$HD/members" "$MT"); echo "紧接着 GET members -> HTTP $S（期望 200）"

say "E-2 SSE：MEMBER→VIEWER 不断流且仍收到广播；被移除立刻断流（文档 §3.2 第 2 条）"
S=$(code PATCH "/households/$HD/members/$MOMID/role" "$DT" '{"role":"MEMBER"}'); echo "先恢复 mom=MEMBER -> HTTP $S"
curl -sN -H "Authorization: Bearer $MT" "$B/households/$HD/events" > /tmp/pkg02-sse-mom.log 2>&1 &
SSE_PID=$!
sleep 2
echo "  建连后 mom 收到 $(( $(wc -l < /tmp/pkg02-sse-mom.log) )) 行; 首 3 行:"; head -3 /tmp/pkg02-sse-mom.log
S=$(code PATCH "/households/$HD/members/$MOMID/role" "$DT" '{"role":"VIEWER"}'); echo "  降级 mom->VIEWER -> HTTP $S"
CODE=$(code POST "/households/$HD/invites" "$DT" '{"defaultRole":"MEMBER"}'); INVD2=$(jget "d['data']['inviteCode']" <"$BODYF")
redis_ DEL "stownest:rl:invite:join:user:$DADID" >/dev/null 2>&1
S=$(code POST /households/join "$AT" "{\"inviteCode\":\"$INVD2\"}"); echo "  dad join -> HTTP $S"
S=$(code DELETE "/households/$HD/members/$DADID" "$DT"); echo "  owner 移除 dad（触发 space-changed 广播） -> HTTP $S"
sleep 2
if kill -0 $SSE_PID 2>/dev/null; then echo "  降级+广播后 mom 的 SSE 仍存活 -> PASS（降级不误杀）"; else echo "  FAIL：降级后 SSE 被误杀"; fi
echo "  广播后 mom 的 SSE 行数: $(( $(wc -l < /tmp/pkg02-sse-mom.log) ))"
echo "  是否收到 space-changed: $(grep -c 'space-changed' /tmp/pkg02-sse-mom.log)"
S=$(code DELETE "/households/$HD/members/$MOMID" "$DT"); echo "  owner 移除 mom -> HTTP $S  $(show)"
sleep 2
if kill -0 $SSE_PID 2>/dev/null; then echo "  FAIL：被移除后 SSE 仍存活"; kill $SSE_PID 2>/dev/null; else echo "  被移除后 mom 的 SSE 已断流 -> PASS（不等 30 分钟超时/25 秒心跳）"; fi
echo "  SSE 尾 3 行:"; tail -3 /tmp/pkg02-sse-mom.log
S=$(code GET "/households/$HD/members" "$MT"); echo "  被移除后 mom GET members -> HTTP $S（期望 403）"
S=$(code GET "/households/$HD/events" "$MT"); echo "  被移除后 mom 重建 SSE -> HTTP $S（期望 403）"

# ============================================================ A：最后一名 OWNER 保护
say "A-1 唯一 OWNER 主动退出（self-leave 路径，期望 409 且家庭状态不被破坏）"
S=$(code POST /households "$DT" '{"name":"QAPROBE-A"}'); HA=$(jget "d['data']['householdId']" <"$BODYF"); echo "create H_A -> HTTP $S householdId=$HA"
S=$(code POST "/households/$HA/leave" "$DT"); echo "leave(sole OWNER) -> HTTP $S  $(show)"
echo "  家庭状态: $(psqlq "SELECT count(*) FROM household_members WHERE household_id=$HA") 名成员, owner_user_id=$(psqlq "SELECT owner_user_id FROM households WHERE id=$HA")"
S=$(code GET "/households/$HA/members" "$DT"); echo "  被拒后 GET members -> HTTP $S（家庭未被破坏）"

say "A-2 唯一 OWNER 被他人 remove（被移除路径，期望 4xx 明确拒绝，非 500）"
CODE=$(code POST "/households/$HA/invites" "$DT" '{"defaultRole":"MEMBER"}'); INVA=$(jget "d['data']['inviteCode']" <"$BODYF")
S=$(code POST /households/join "$MT" "{\"inviteCode\":\"$INVA\"}"); echo "  mom join -> HTTP $S"
S=$(code PATCH "/households/$HA/members/$MOMID/role" "$DT" '{"role":"ADMIN"}'); echo "  mom -> ADMIN -> HTTP $S"
S=$(code DELETE "/households/$HA/members/$DEMOID" "$MT"); echo "  ADMIN 移除唯一 OWNER -> HTTP $S  $(show)"
S=$(code DELETE "/households/$HA/members/$DEMOID" "$DT"); echo "  OWNER 移除自己 -> HTTP $S  $(show)"
S=$(code PATCH "/households/$HA/members/$DEMOID/role" "$DT" '{"role":"VIEWER"}'); echo "  把唯一 OWNER 降级 -> HTTP $S  $(show)"
echo "  家庭状态: $(psqlq "SELECT role||':'||user_id FROM household_members WHERE household_id=$HA ORDER BY user_id" | tr '\n' ' ')"

# ============================================================ G：跨租户隔离
say "G-1 跨租户访问（期望 403，不得 404/500 泄露存在性）"
S=$(code POST /households "$MT" '{"name":"QAPROBE-G"}'); HG=$(jget "d['data']['householdId']" <"$BODYF"); echo "mom create H_G -> HTTP $S householdId=$HG"
for p in "/households/$HG/members" "/households/$HG/snapshot" "/households/$HG/items" "/households/$HG/invites"; do
  S=$(code GET "$p" "$DT"); printf '  demo(非成员) GET %-30s -> %s  %s\n' "$p" "$S" "$(show)"
done
S=$(code GET "/households/999999999/members" "$DT"); echo "  不存在的 householdId /members -> HTTP $S  $(show)"
S=$(code GET "/households/1001/items/99999999" "$DT"); echo "  未映射路由 GET /households/1001/items/{id}（成员身份，接口未定义） -> HTTP $S  $(show)"
S=$(code GET "/households/999999999/items/99999999" "$DT"); echo "  未映射路由 GET /households/999999999/items/{id} -> HTTP $S  $(show)"
echo "  邀请码不可跨家庭：H_D 的码加入的是 H_D，H_G 的码加入的是 H_G（见 F 段成员表 household_id 断言）"

# ============================================================ C：邀请码限流
say "C-1 兑换限流默认 10 次/15 分钟/user，第 11 次 429（未注入 STOWNEST_INVITE_JOIN_PER_USER）"
redis_ DEL "stownest:rl:invite:join:user:$DADID" >/dev/null 2>&1
for i in $(seq 1 10); do
  S=$(code POST /households/join "$AT" '{"inviteCode":"ZZZZZZ"}')
  printf '  #%02d -> %s\n' "$i" "$S"
done
S=$(code POST /households/join "$AT" '{"inviteCode":"ZZZZZZ"}'); echo "  #11 -> $S  $(show)   <-- 期望 429"
S=$(code POST /households/join "$AT" '{"inviteCode":"ZZZZZZ"}' "X-Forwarded-For: 203.0.113.77"); echo "  #12 换源 IP (X-Forwarded-For) -> $S（期望仍 429：键含 userId）"
S=$(code POST /households/join "$AT" '{"inviteCode":"ZZZZZZ"}' "X-Real-IP: 198.51.100.9"); echo "  #13 换 X-Real-IP -> $S（期望仍 429）"
echo "  Retry-After 响应头: $(curl -s -D - -o /dev/null -X POST "$B/households/join" -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d '{"inviteCode":"ZZZZZZ"}' | grep -i '^retry-after' | tr -d '\r')"
echo "  redis 键: $(redis_ --scan --pattern 'stownest:rl:invite:join:user:*' | tr '\n' ' ')"
echo "  TTL(user:$DADID)=$(redis_ TTL "stownest:rl:invite:join:user:$DADID") 秒"

say "C-2 不存在码 / 已过期码 / 已撤销码 的状态与文案（用全新屋企 H_F，mom/dad 均非成员）"
redis_ DEL "stownest:rl:invite:join:user:$MOMID" "stownest:rl:invite:join:user:$DADID" >/dev/null 2>&1
S=$(code POST /households "$DT" '{"name":"QAPROBE-F"}'); HF=$(jget "d['data']['householdId']" <"$BODYF"); echo "  demo create H_F -> HTTP $S householdId=$HF"
S=$(code POST /households/join "$MT" '{"inviteCode":"YYYYYY"}'); echo "  不存在码 -> HTTP $S  $(show)"
CODE=$(code POST "/households/$HF/invites" "$DT" '{"defaultRole":"MEMBER"}'); EXPINV=$(jget "d['data']['inviteCode']" <"$BODYF")
psqlq "UPDATE household_invites SET expires_at = NOW() - INTERVAL '1 minute' WHERE invite_code='$EXPINV'" >/dev/null
S=$(code POST /households/join "$MT" "{\"inviteCode\":\"$EXPINV\"}"); echo "  已过期码 -> HTTP $S  $(show)"
CODE=$(code POST "/households/$HF/invites" "$DT" '{"defaultRole":"MEMBER"}'); REVINV=$(jget "d['data']['inviteCode']" <"$BODYF")
REVID=$(psqlq "SELECT id FROM household_invites WHERE invite_code='$REVINV'")
S=$(code POST "/households/$HF/invites/$REVID/revoke" "$DT"); echo "  撤销该码 -> HTTP $S"
S=$(code POST /households/join "$MT" "{\"inviteCode\":\"$REVINV\"}"); echo "  已撤销码 -> HTTP $S  $(show)"
echo "  中性性对照：不存在=$(code POST /households/join "$MT" '{"inviteCode":"WWWWWW"}') 过期=$S"

# ============================================================ F：一次性与并发
say "F-1 max_uses=1 同一邀请码并发两人兑换（H_F 上 mom/dad 均非成员，先清限流计数）"
redis_ DEL "stownest:rl:invite:join:user:$MOMID" "stownest:rl:invite:join:user:$DADID" >/dev/null 2>&1
echo "  H_F 现有成员: $(psqlq "SELECT role||':'||user_id FROM household_members WHERE household_id=$HF ORDER BY user_id" | tr '\n' ' ')"
S=$(code POST "/households/$HF/invites" "$DT" '{"defaultRole":"MEMBER"}'); FCODE=$(jget "d['data']['inviteCode']" <"$BODYF")
FID=$(psqlq "SELECT id FROM household_invites WHERE invite_code='$FCODE'")
psqlq "UPDATE household_invites SET max_uses=1, used_count=0 WHERE id=$FID" >/dev/null
echo "  码=$FCODE  max_uses/used_count=$(psqlq "SELECT max_uses||'/'||used_count FROM household_invites WHERE id=$FID")"
curl -s -o /tmp/pkg02-f1.body -w '%{http_code}' -X POST "$B/households/join" -H "Authorization: Bearer $MT" -H 'Content-Type: application/json' -d "{\"inviteCode\":\"$FCODE\"}" > /tmp/pkg02-f1.code &
curl -s -o /tmp/pkg02-f2.body -w '%{http_code}' -X POST "$B/households/join" -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d "{\"inviteCode\":\"$FCODE\"}" > /tmp/pkg02-f2.code &
wait
echo "  并发#1(mom) -> HTTP $(cat /tmp/pkg02-f1.code)  $(head -c 200 /tmp/pkg02-f1.body)"
echo "  并发#2(dad) -> HTTP $(cat /tmp/pkg02-f2.code)  $(head -c 200 /tmp/pkg02-f2.body)"
psqlf "SELECT invite_code, max_uses, used_count FROM household_invites WHERE id=$FID"
psqlf "SELECT household_id, user_id, role FROM household_members WHERE household_id=$HF ORDER BY user_id"
echo "  household_members 行数(household=$HF): $(psqlq "SELECT count(*) FROM household_members WHERE household_id=$HF")（期望 1=只有 demo OWNER，至多 +1 胜者 = 2）"
echo "  同 (household,user) 重复行数: $(psqlq "SELECT count(*) FROM (SELECT household_id,user_id FROM household_members GROUP BY 1,2 HAVING count(*)>1) t")"
LOSE=$(cat /tmp/pkg02-f1.code); [ "$LOSE" = "200" ] && LOSE=$(cat /tmp/pkg02-f2.code)
S=$(code POST /households/join "$MT" "{\"inviteCode\":\"$FCODE\"}"); echo "  已耗尽码再兑一次(mom) -> HTTP $S  $(show)"

say "F-2 max_uses=10 时并发两人加入均成功（对照组，证明 200/409 差异来自 max_uses 而非随机）"
redis_ DEL "stownest:rl:invite:join:user:$MOMID" "stownest:rl:invite:join:user:$DADID" >/dev/null 2>&1
S=$(code POST /households "$DT" '{"name":"QAPROBE-F10"}'); HF10=$(jget "d['data']['householdId']" <"$BODYF"); echo "  demo create H_F10 -> HTTP $S householdId=$HF10"
S=$(code POST "/households/$HF10/invites" "$DT" '{"defaultRole":"MEMBER"}'); F2CODE=$(jget "d['data']['inviteCode']" <"$BODYF"); echo "  码=$F2CODE"
curl -s -o /tmp/pkg02-g1.body -w '%{http_code}' -X POST "$B/households/join" -H "Authorization: Bearer $MT" -H 'Content-Type: application/json' -d "{\"inviteCode\":\"$F2CODE\"}" > /tmp/pkg02-g1.code &
curl -s -o /tmp/pkg02-g2.body -w '%{http_code}' -X POST "$B/households/join" -H "Authorization: Bearer $AT" -H 'Content-Type: application/json' -d "{\"inviteCode\":\"$F2CODE\"}" > /tmp/pkg02-g2.code &
wait
echo "  并发#1(mom) -> HTTP $(cat /tmp/pkg02-g1.code)   并发#2(dad) -> HTTP $(cat /tmp/pkg02-g2.code)"
echo "  H_F10 成员: $(psqlq "SELECT role||':'||user_id FROM household_members WHERE household_id=$HF10 ORDER BY user_id" | tr '\n' ' ')"
echo "  used_count: $(psqlq "SELECT used_count FROM household_invites WHERE invite_code='$F2CODE'")"

# ============================================================ R2：角色缓存
say "R2-0 建 H_R（mom=OWNER，demo=MEMBER）——改 demo 的角色需要 OWNER，故由 mom 当屋主"
redis_ DEL "stownest:rl:invite:join:user:$DEMOID" >/dev/null 2>&1
S=$(code POST /households "$MT" '{"name":"QAPROBE-R"}'); HR=$(jget "d['data']['householdId']" <"$BODYF"); echo "  mom create H_R -> HTTP $S householdId=$HR"
CODE=$(code POST "/households/$HR/invites" "$MT" '{"defaultRole":"MEMBER"}'); HRINV=$(jget "d['data']['inviteCode']" <"$BODYF")
S=$(code POST /households/join "$DT" "{\"inviteCode\":\"$HRINV\"}"); echo "  demo join H_R (MEMBER) -> HTTP $S  $(show)"
COMPR=$(make_compartment "$HR"); echo "  compartmentId=$COMPR"

say "R2-1 直接改库 → ≤10 分钟陈旧窗口（文档 §3.2「已知边界」）"
S=$(code POST "/households/$HR/items" "$DT" "{\"compartmentId\":$COMPR,\"name\":\"r2-before\"}"); echo "  改库前 demo(MEMBER) POST items -> HTTP $S（期望 200，基线可写）"
psqlq "UPDATE household_members SET role='VIEWER' WHERE household_id=$HR AND user_id=$DEMOID" >/dev/null
echo "  已直接改库 demo=>VIEWER（不经业务接口）"
echo "  redis 角色键值='$(redis_ GET "stownest:hm:role:$HR:$DEMOID")'  TTL=$(redis_ TTL "stownest:hm:role:$HR:$DEMOID") 秒"
S=$(code POST "/households/$HR/items" "$DT" "{\"compartmentId\":$COMPR,\"name\":\"r2-after-db\"}"); echo "  改库后立刻 POST items -> HTTP $S（200 = 命中陈旧窗口，与文档「最多 10 分钟」一致）"
redis_ DEL "stownest:hm:role:$HR:$DEMOID" >/dev/null
S=$(code POST "/households/$HR/items" "$DT" "{\"compartmentId\":$COMPR,\"name\":\"r2-after-del\"}"); echo "  手动 DEL 缓存后 POST items -> HTTP $S（403 = 与文档「运维改库后需手动 DEL」一致）  $(show)"

say "R2-2 走 API 变更必须即时生效（文档 §3.2「写接口即时生效，无需重登」）"
S=$(code PATCH "/households/$HR/members/$DEMOID/role" "$MT" '{"role":"MEMBER"}'); echo "  API demo=>MEMBER -> HTTP $S"
S=$(code POST "/households/$HR/items" "$DT" "{\"compartmentId\":$COMPR,\"name\":\"r2-api\"}"); echo "  同一 token 立刻 POST items -> HTTP $S（200 = 即时生效，无需重登）"
S=$(code PATCH "/households/$HR/members/$DEMOID/role" "$MT" '{"role":"VIEWER"}'); echo "  API demo=>VIEWER -> HTTP $S"
S=$(code POST "/households/$HR/items" "$DT" "{\"compartmentId\":$COMPR,\"name\":\"r2-api-2\"}"); echo "  同一 token 立刻 POST items -> HTTP $S（403 = 降级即时生效，无需重登）  $(show)"

# ============================================================ H：观测性
say "H-1 activity_logs 覆盖 leave/remove/dissolve/invite_redeem（此时 leave 尚未产生，见 A 段）"
S=$(code POST "/households/$HA/leave" "$MT"); echo "  mom 退出 H_A -> HTTP $S  $(show)"
psqlf "SELECT action_type, location_label, count(*) FROM activity_logs GROUP BY 1,2 ORDER BY 1"
echo "  四类动作计数: $(psqlq "SELECT string_agg(action_type||'='||c, ' ') FROM (SELECT action_type, count(*) c FROM activity_logs WHERE action_type IN ('member_leave','member_remove','household_dissolve','invite_redeem') GROUP BY 1 ORDER BY 1) t")"
echo "  action_type 去重清单: $(psqlq "SELECT string_agg(DISTINCT action_type, ',') FROM activity_logs")"
echo "  家庭管理类 location_label 去重: $(psqlq "SELECT string_agg(DISTINCT location_label, ' | ') FROM activity_logs WHERE action_type IN ('member_leave','member_remove','household_dissolve','invite_redeem','owner_transfer')")"

# ============================================================ B + R1：解散
say "B-1 解散参数与非 OWNER 越权"
S=$(code DELETE "/households/$HA" "$DT" '{"confirmName":"WRONG-NAME"}'); echo "  confirmName 不一致 -> HTTP $S  $(show)"
S=$(code DELETE "/households/$HA" "$MT" '{"confirmName":"QAPROBE-A"}'); echo "  非 OWNER 解散 -> HTTP $S  $(show)"

say "B-2 解散后 snapshot/items/members/invites 口径一致性 + SSE 断流"
curl -sN -H "Authorization: Bearer $DT" "$B/households/$HA/events" > /tmp/pkg02-sse-owner.log 2>&1 &
SSE_O=$!
sleep 2
echo "  OWNER SSE 建连行数: $(( $(wc -l < /tmp/pkg02-sse-owner.log) ))"
S=$(code DELETE "/households/$HA" "$DT" '{"confirmName":"QAPROBE-A"}'); echo "  OWNER 解散(名字一致) -> HTTP $S  $(show)"
sleep 2
if kill -0 $SSE_O 2>/dev/null; then echo "  FAIL：解散后 OWNER SSE 仍存活"; kill $SSE_O 2>/dev/null; else echo "  解散后 OWNER SSE 已断流 -> PASS"; fi
for p in "/households/$HA/snapshot" "/households/$HA/items" "/households/$HA/members" "/households/$HA/invites" "/households/$HA/events"; do
  S=$(code GET "$p" "$DT"); printf '  GET %-30s -> %s  %s\n' "$p" "$S" "$(show)"
done
S=$(code POST "/households/$HA/leave" "$DT"); echo "  POST leave on dissolved -> HTTP $S  $(show)"
S=$(code POST /households/join "$DT" "{\"inviteCode\":\"$INVA\"}"); echo "  用已解散屋企的邀请码兑换 -> HTTP $S  $(show)"
echo "  households 行数=$(psqlq "SELECT count(*) FROM households WHERE id=$HA")  household_members 行数=$(psqlq "SELECT count(*) FROM household_members WHERE household_id=$HA")  household_invites 行数=$(psqlq "SELECT count(*) FROM household_invites WHERE household_id=$HA")"

say "R1-1 解散后 household_dissolve 行仍可按 household_ref_id 倒查（SQL）"
psqlf "SELECT id, household_id, household_ref_id, actor_user_id, action_type, location_label, summary, created_at FROM activity_logs WHERE household_ref_id=$HA ORDER BY id"
echo "  其中 household_dissolve 行 household_id 是否为 NULL: $(psqlq "SELECT household_id IS NULL FROM activity_logs WHERE household_ref_id=$HA AND action_type='household_dissolve'")"
echo "  倒查走索引? $(psqlf "EXPLAIN SELECT * FROM activity_logs WHERE household_ref_id=$HA AND action_type='household_dissolve'" | sed -n '2,4p' | tr '\n' ' ')"

say "R1-2 普通成员活动流：不报错且不出现该解散行（HTTP 实测）"
S=$(code GET "/households/1001/snapshot" "$MT"); echo "  mom GET /households/1001/snapshot -> HTTP $S"
python -c "
import io,json,sys
sys.stdout.reconfigure(encoding='utf-8')
d=json.load(io.open(r'$(cygpath -w $BODYF 2>/dev/null || echo $BODYF)',encoding='utf-8'))
logs=d['data'].get('logs') or d['data'].get('activities') or []
print('  logs_count=%d' % len(logs))
print('  contains_household_dissolve=%s' % any('dissolve' in json.dumps(x, ensure_ascii=False) for x in logs))
print('  contains_dissolved_household_ref_$HA=%s' % any('$HA' in json.dumps(x, ensure_ascii=False) for x in logs))
print('  sample=%s' % json.dumps(logs[:3], ensure_ascii=False)[:400])
"
echo "  mom 可见口径 household_dissolve 行数（应为 0）: $(psqlq "SELECT count(*) FROM activity_logs a JOIN household_members m ON m.household_id=a.household_id AND m.user_id=$MOMID WHERE a.action_type='household_dissolve'")"
echo "  mom 的 snapshot 是否报错: 见上方 HTTP 状态"

say "清理：解散探针屋企"
for pair in "$HG:$MT:QAPROBE-G" "$HD:$DT:QAPROBE-D" "$HF10:$DT:QAPROBE-F10" "$HF:$DT:QAPROBE-F" "$HR:$MT:QAPROBE-R"; do
  hh=${pair%%:*}; rest=${pair#*:}; tk=${rest%%:*}; nm=${rest#*:}
  S=$(code DELETE "/households/$hh" "$tk" "{\"confirmName\":\"$nm\"}"); echo "  dissolve $nm($hh) -> HTTP $S"
done
echo "  残留 QAPROBE 屋企: $(psqlq "SELECT count(*) FROM households WHERE name LIKE 'QAPROBE%'")"
psqlf "SELECT id, household_id, household_ref_id, action_type FROM activity_logs WHERE action_type='household_dissolve' ORDER BY id"
echo "=== 探针结束 ==="
