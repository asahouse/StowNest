# StowNest k6 性能压测与 5,000 物品向量造数工程

## 1. 数据造数（5,000 物品 + 1024 维 `VECTOR(1024)`）
将 [seed_perf_5k.sql](./data/seed_perf_5k.sql) 导入独立压测 PostgreSQL 17 (`pgvector`) 实例（不会覆盖 `V2__seed_demo_data.sql` 的 `1001/1002` 种子记录）：
```powershell
Get-Content tests/perf/data/seed_perf_5k.sql | docker exec -i stownest-postgres psql -U stownest -d stownest
```

## 2. k6 压测剧本与 SLA 门禁
| 脚本 | 负载模型 | 核心 SLA 指标 |
| :--- | :--- | :--- |
| `hybrid-search-load.js` | `20 -> 50 -> 100 VU` 阶梯 5 分钟 | 混合检索错误率 `< 0.1%`，`P95 < 250ms`，`P99 < 500ms` |
| `sse-fanout.js` | `200~500` 并发 SSE + `10` 写入 VU | 建连成功率 `100%`，广播到达 `P95 < 500ms` |
| `sse-tls-proxy.js` | `200~500` 并发经 HTTPS/TLS 反代 10 分钟 | 首帧 `< 500ms` 无缓冲、跨代理超时零异常断流、重载自动重连补拉 |
| `ai-ratelimit-verify.js` | 单账号 `20` 并发冲击 `/ai/photo-scan` | 精准前 `10 次/分` 与 `100 次/日` 放行，第 `11 / 101` 起 100% 返回 `429` |
| `mixed-api-soak.js` | `60 VU` 恒定运行 30 分钟混合业务 | 非预期 5xx 错误率 `< 0.5%`（允许并发 409 冲突），`P95 < 400ms` |

## 3. 执行示例
```powershell
k6 run -e BASE_URL=http://localhost:8080/api/v1 tests/perf/hybrid-search-load.js
k6 run -e BASE_URL=https://api.stownest.local/api/v1 -e SSE_DURATION=10m tests/perf/sse-tls-proxy.js
k6 run -e BASE_URL=http://localhost:8080/api/v1 tests/perf/ai-ratelimit-verify.js
```
