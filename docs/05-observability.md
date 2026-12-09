# 05. 全栈可观测性与 Web 可视化监控体系

## 1. 全技术层监控架构

StowNest 构建了从 **前端 Vue 3 / Three.js 3D 渲染 → Java 21 / Spring Boot 4 / AgentScope AI → PostgreSQL 17 → Redis 7 → RustFS S3** 的全链路可观测性体系，所有数据均可通过 Web 可视化控制台实时查看。

```mermaid
flowchart LR
    subgraph Client["前端移动端 (apps/mobile)"]
        RUM["skywalking-client-js (Web Vitals / JS&API Error / sw8)"]
        ThreeProbe["Three.js 3D 探针 (frameMs / drawCalls / geometries)"]
    end

    subgraph Backend["Java 后端 (apps/server + SkyWalking Java Agent 9.8.0)"]
        Api["stownest-api (Boot 4 + Micrometer Prometheus)"]
        Ai["stownest-ai-agentscope (@Trace / @Tag)"]
        ProbeS3["S3 健康探针 (定时探测 /health)"]
    end

    subgraph Infra["底层基础设施 (Docker)"]
        PG["PostgreSQL 17 (pgvector)"]
        Redis["Redis 7"]
        S3["RustFS S3"]
        PgExp["postgres-exporter :9187"]
        RedisExp["redis-exporter :9121"]
    end

    subgraph Vis["监控采集与 Web 可视化"]
        OAP["SkyWalking OAP :11800 / :12800"]
        SwStore["PostgreSQL (skywalking库) / 生产可选 BanyanDB"]
        SwUI["SkyWalking UI :8088"]
        Prom["Prometheus :9091"]
        Grafana["Grafana :3000 (StowNest 全栈大盘)"]
    end

    RUM -->|"/browser -> :12800"| OAP
    RUM -->|"sw8 Trace Header"| Api
    ThreeProbe -->|"POST /api/v1/telemetry/frontend"| Api
    Api -->|"-javaagent gRPC :11800"| OAP
    Ai --> Api
    ProbeS3 --> S3
    OAP --> SwStore
    SwUI --> OAP

    Api -->|"/actuator/prometheus"| Prom
    PG --> PgExp --> Prom
    Redis --> RedisExp --> Prom
    Prom --> Grafana
```

---

## 2. Web 可视化控制台入口

| 监控平台 | Web 访问地址 | 用途说明 |
| :--- | :--- | :--- |
| **Apache SkyWalking UI** | `http://localhost:8088` | 服务拓扑图、分布式 Trace 追踪（含前端 `sw8` 透传到 Java/SQL/Redis/AgentScope）、接口耗时分布、慢端点与浏览器端监控（Browser） |
| **Grafana 全栈大盘** | `http://localhost:3000` | 已预置自动加载「StowNest 全栈可观测性总览」大盘（匿名免密直进，展示业务/AI、3D 渲染、JVM/虚拟线程、PostgreSQL、Redis、S3 一体化视图） |
| **Prometheus 原生控制台** | `http://localhost:9091` | Targets 抓取状态查看（`/targets`）与 PromQL 即席查询 |
| **Spring Boot Actuator** | `http://localhost:8080/actuator/prometheus` | Java 后端实时暴露的原始指标文本与 `/actuator/health` 详细状态 |

---

## 3. 核心自定义指标说明

| 指标名称 | 类型 | 含义与来源 |
| :--- | :--- | :--- |
| `stownest_ai_scan_total` / `stownest_ai_scan_duration` | Counter / Timer | 按 `provider` 统计 AI 拍照识物调用次数与耗时 |
| `stownest_rbac_denied_total` | Counter | 多家庭交叉权限切面触发 403 越权拦截次数（安全监控） |
| `stownest_item_mutations_total` | Counter | 物品入库 (`add`)、拿走 (`take`)、放回 (`return`) 吞吐量 |
| `stownest_sse_connections` | Gauge | 当前在线订阅屋企实时动态的 SSE 连接数 |
| `stownest_media_presign_total` | Counter | 客户端申请直传 S3 预签名凭证次数 |
| `stownest_s3_up` / `stownest_s3_latency_ms` | Gauge | 后端每 15 秒探测 RustFS S3 `/health` 暴露的可用性与延迟 |
| `stownest_frontend_frame_ms` | Gauge | 前端 Three.js 单帧渲染耗时（ms） |
| `stownest_frontend_draw_calls` / `geometries` | Gauge | 前端 WebGL Draw Calls 与活跃几何体数量（监控 3D 场景复杂度与内存泄漏） |
| `stownest_frontend_errors_total` | Counter | 前端 WebGL 上下文丢失 / 运行时错误计数 |

---

## 4. 挂载 SkyWalking Java Agent 启动后端

监控 Agent 已提取至本地 `.monitoring/skywalking-agent/`（通过 `apache/skywalking-java-agent:9.8.0-alpine` 提取，原生兼容 **JDK 21/25 与 Spring Boot 4**），运行以下命令即可挂载启动：

```powershell
.\scripts\start-server-with-skywalking.ps1
```

日志格式已通过 `logback-spring.xml` 配置 `TraceIdPatternLogbackLayout`（`[%tid]`），当请求经过后端时控制台日志会自动打印真实 SkyWalking `TID` 方便排查。
