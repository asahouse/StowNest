# 全自建 Docker Compose + RustFS 容灾演练脚本（`DEC-05`）

本目录服务于 `DEC-05`（全自建 Docker Compose + RustFS + HTTPS/TLS 反向代理）生产准出前的四项强验收容灾演练：

| 脚本 | 验证目标 | 对应矩阵用例 |
| :--- | :--- | :--- |
| `dr-pg-backup-restore.ps1` | PG17（含 `pgvector`）`pg_dump` / WAL 备份与空库冷恢复验证（9 张表、`VECTOR(1024)`、索引与序列自增） | `TC-OPS-001` |
| `dr-redis-restart.ps1` | Redis 7 持久化重启与 `docker kill` 强杀后 Sa-Token 会话/角色缓存回源 PG 自愈验证 | `TC-OPS-002` |
| `dr-rustfs-orphan-gc.ps1` | 自建 RustFS 卷持久化、`stownest-media` 自动建桶、5~10MB 大图 SHA-256 校验与孤儿图片回收演练 | `TC-OPS-003` |
| `dr-tls-sse-check.ps1` | HTTPS/TLS 反向代理下 SSE 首帧 `< 500ms` 无缓冲穿透与断流重连 `snapshotVersion` 补拉校验 | `TC-OPS-004` |

## 安全说明
- 所有演练脚本默认针对独立验证库/临时恢复容器或指定演练环境运行，**切勿直接对未经确认的线上生产主库执行破坏性测试**。
- 所有脚本均遵循 Windows PowerShell 5.1 语法兼容。
