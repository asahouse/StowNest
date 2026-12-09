# 04. StowNest 首期核心 REST 与 SSE API 契约

- **Base Path**: `/api/v1`
- **认证 Header**: `Authorization: Bearer <saToken>`（由 Sa-Token 签发，登录/注册/健康检查接口除外）
- **家庭上下文**: 涉及具体屋企资源的接口，通过 URL 路径 `{householdId}` 传入（亦支持 Header `X-Household-Id` 辅助校验，若同时存在且不一致则拒绝请求）。

---

## 1. 统一响应信封与错误码

```json
{
  "code": "OK",
  "message": "success",
  "data": {},
  "timestamp": "2026-12-09T12:00:00Z"
}
```

| 错误码 `code` | HTTP 状态码 | 含义 |
| :--- | :--- | :--- |
| `OK` | 200 | 请求成功 |
| `BAD_REQUEST` | 400 | 参数校验失败 / 缺少 `householdId` |
| `UNAUTHORIZED` | 401 | 未登录或 Sa-Token 已失效 |
| `FORBIDDEN` / `HOUSEHOLD_ACCESS_DENIED` | 403 | 非该屋企成员或角色等级不足 |
| `RESOURCE_NOT_FOUND` | 404 | 屋企 / 房间 / 家具 / 抽屉 / 物品不存在 |
| `CONFLICT` | 409 | 乐观锁冲突（物品已被家人同时修改/拿走） |
| `AI_SERVICE_UNAVAILABLE` | 503 | AI 识图供应商暂不可用或限流 |

---

## 2. 认证与跨端会话（`AuthController`）

| 方法与路径 | 说明 | 核心请求体 / 响应 |
| :--- | :--- | :--- |
| `POST /auth/login` | 账号登录（支持跨端设备类型 `ANDROID` / `IOS` / `WEB`） | Req: `{ username, password, deviceType }` → Resp: `{ token, userId, nickname, defaultHouseholdId }` |
| `POST /auth/logout` | 退出当前设备登录 | 仅注销当前设备 Token |
| `GET /auth/me` | 获取当前账号资料及所属屋企摘要列表 | Resp: `{ user, households: [{ householdId, name, role }] }` |

---

## 3. 屋企与多家庭交叉成员协作（`HouseholdController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households` | 登录用户 | 列出当前账号所属的全部屋企及各自角色（`OWNER / ADMIN / MEMBER / VIEWER`） |
| `POST /households` | 登录用户 | 创建新屋企，创建者自动成为 `OWNER` |
| `POST /households/{householdId}/invites` | `ADMIN` | 生成短期 6 位邀请码（可选默认授予角色 `MEMBER` / `VIEWER`） |
| `POST /households/join` | 登录用户 | 输入邀请码加入他人屋企（不影响自己名下已有屋企） |
| `PATCH /households/{householdId}/members/{memberUserId}/role` | `OWNER` | 变更成员角色，并即时驱逐 Redis 角色缓存 |

---

## 4. 3D 空间快照与布局编辑（`SpaceController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households/{householdId}/snapshot` | `VIEWER` | 返回前端渲染 3D 所需整屋快照（`rooms + furnitures + compartments + items + members + snapshotVersion`） |
| `POST /households/{householdId}/rooms` | `ADMIN` | 新增房间（支持设置尺寸 `widthM`, `depthM` 与 `sortOrder`） |
| `PATCH /households/{householdId}/rooms/reorder` | `ADMIN` | 批量更新房间顺序，同步左侧竖向阻尼滑块顺序 |
| `POST /households/{householdId}/rooms/{roomId}/furnitures` | `ADMIN` | 根据家具模板放置家具（自动生成默认抽屉 `Compartment`） |
| `PATCH /households/{householdId}/furnitures/{furnitureId}` | `ADMIN` | 更新坐标 `pos`、尺寸 `size` 或 `rotationY`（网格吸附结果落库） |

---

## 5. 物品管理、混合寻物与拿取状态（`ItemController`）

| 方法与路径 | 最低角色 | 说明 |
| :--- | :--- | :--- |
| `GET /households/{householdId}/items` | `VIEWER` | 按房间 / 柜格 / `filter=all\|expiry\|seasonal\|taken` 查询 2D 清单 |
| `GET /households/{householdId}/items/search?q=...` | `VIEWER` | 关键词模糊（`pg_trgm`）+ 语义向量（`pgvector`）混合寻物，返回精确定位路径以驱动 3D 镜头飞往目标 |
| `POST /households/{householdId}/items` | `MEMBER` | 单件或批量确认入库，并自动记录一条家庭动态 |
| `POST /households/{householdId}/items/{itemId}/take` | `MEMBER` | 标记「我拿走了」（带 `version` 乐观锁防并发冲突） |
| `POST /households/{householdId}/items/{itemId}/return` | `MEMBER` | 标记「已放回原位」 |

---

## 6. 照片直传与 AI 识物（`AiScanController`）

1. **申请直传凭证**：`POST /households/{householdId}/media/presign`（`MEMBER`）→ 返回 MinIO/S3 Presigned PUT URL 与 `objectKey`。
2. **触发拍照识物**：`POST /households/{householdId}/ai/photo-scan`（`MEMBER`）
   - 请求：`{ compartmentId, imageUrl, hintText }`
   - 响应（由 `stownest-ai-spi` 统一 DTO 输出，绝不暴露 AgentScope 内部类型）：
   ```json
   {
     "code": "OK",
     "data": {
       "provider": "mock-agentscope",
       "candidates": [
         {
           "name": "日式退烧贴 (6片)",
           "category": "药品",
           "quantity": 1,
           "suggestedExpireDays": 28,
           "seasonal": false,
           "confidence": 0.96,
           "bbox": [0.18, 0.22, 0.44, 0.51]
         }
       ]
     }
   }
   ```

---

## 7. 家庭实时动态推送（`HouseholdEventController`）

- `GET /households/{householdId}/events`（`VIEWER`，`text/event-stream`）
- 服务端按 `householdId` 分组维护 `SseEmitter` 连接池；成员新增物品、拿走/放回或空间编辑提交后，广播轻量事件通知同屋企在线端刷新快照或动态列表：
  - `event: item-changed` / `event: space-changed`
  - `data: { "householdId": 1001, "snapshotVersion": 13, "actorName": "爸爸", "summary": "拿走了「家用剪刀」" }`
