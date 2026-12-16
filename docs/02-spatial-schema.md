# 02. 5 层空间模型与参数化坐标系协议

## 1. 5 层领域模型（从原型 3 层升级）

原型 HTML 中采用 `Room → Cabinet → Item` 且单件家具仅含一个抽屉、`expDays` 为静态整数。生产规范升级为 **5 层空间模型**：

```text
Household（屋企 / 共享空间根目录）
 └── Room（房间，带 sortOrder 驱动左侧竖向阻尼滑块）
      └── Furniture（参数化家具实例：位置、尺寸、朝向、模板类型）
           └── Compartment（储物隔层 / 抽屉 / 嵌套收纳盒，支持 parentId 嵌套）
                └── Item（具体物品：绝对保质期 expireAt、换季标记、借出人、向量）
```

### 核心升级点
1. **多抽屉与嵌套收纳盒**：一件家具（如 `衣柜 A`）可挂多个 `Compartment`（如上层药箱抽屉、下层日用抽屉），支持 `parentId` 描述「抽屉里的透明分隔盒」。
2. **绝对日期保质期**：废弃静态 `expDays`，统一存储 ISO 日期 `expireAt`（如 `"2026-12-23"`），前端与后端实时按当前日期动态计算剩余天数（默认 `<= 30` 天触发临期预警）。
3. **版本化整房快照**：`Household` 携带递增 `snapshotVersion`，配合移动端本地缓存实现增量校验与无网秒开。

---

## 2. 房间三维坐标系约定

- **坐标系类型**：右手笛卡尔坐标系，**单位为米（`m`）**。
- **房间原点 `(0, 0, 0)`**：位于房间地板几何中心上表面（`Y = 0` 即地面高度，`+Y` 竖直向上；`-Z` 指向北/后墙，`+Z` 指向南/前缘；`-X` 指向左墙，`+X` 指向右墙）。
- **家具定位点 `pos: [x, y, z]`**：家具包围盒（Bounding Box）中心点坐标，通常满足 `y = size[1] / 2`（落地家具）或 `y > size[1] / 2`（如厨房吊柜 `wall_cabinet`）。
- **网格吸附与旋转（一期空间编辑器规范）**：
  - 水平移动吸附步长：`0.05 m`（精调）或 `0.10 m`（常规摆位）；
  - 绕 `Y` 轴旋转 `rotationY`：一期锁定为 `0 | 90 | 180 | 270`（度）四档，确保紧贴墙面零偏差。
- **吊柜悬空默认高度（ART-03 / SpaceBuilder Q13）**：`wall_cabinet` 默认悬空中心高度 `pos.y = 1.75 m`（需满足 `y ≥ 1.45 m` 且 `y - h/2 ≥ 0`；默认尺寸 `[2.30, 0.88, 0.55]` 时 `1.75 - 0.44 = 1.31 ≥ 0`）；落地家具默认 `y = size[1] / 2`。后端坐标校验允许 `y = 1.75`，未传 `pos` 时 `wall_cabinet` 回退 `[0.0, 1.75, -1.5]`（其余模板保持 `[0.0, 0.65, -1.5]`）。

### 布局来源 `layoutSource`（SpaceBuilder Phase B-1 / Q10）

- 房间与家具均携带来源标识 `layoutSource ∈ {MANUAL, ESTIMATED, SCANNED}`，缺省 `MANUAL`（迁移 `V10__space_layout_source.sql`，列可空 + `CHECK` 枚举约束）。
- 粒度：房间级（尺寸来源，`rooms.layout_source`）与家具级（摆放/尺寸来源，`furnitures.layout_source`），与快照 `RoomDto.layoutSource` / `FurnitureDto.layoutSource` 一一对应；历史 `NULL` 均归一为 `MANUAL`。
- 表示「当前几何值的最后写入来源」：搭空间内手动新建/修改落 `MANUAL`；扫描/估算导入且未改该实体保留 `ESTIMATED` / `SCANNED`。写入与校验口径见 `docs/04-api-contract.md` §4.1。

---

## 3. 参数化暖木家具模板库（`templateType`）

StowNest 使用轻量 JSON 参数驱动 Three.js 程序化生成，避免 `.glb` 资产带来的包体膨胀与抽屉不可拆解问题。

| `templateType` | 语义名称 | 默认尺寸 `[w, h, d]` (m) | 结构特征 | 默认抽屉/隔层形态 |
| :--- | :--- | :--- | :--- | :--- |
| `wardrobe_tall` | 高身立柜 / 玄关柜 | `[1.40, 2.20, 0.70]` | 哑光暖白壳体 + 原木门板 | 上/中/下多层抽屉或顶柜格 |
| `drawer_unit` | 多层抽屉柜 / 药箱柜 | `[1.45, 1.30, 0.72]` | 矮柜框 + 叠层原木抽屉 | 默认 2~3 个可独立滑出抽屉 |
| `bed_storage` | 储物箱床 | `[1.95, 0.56, 2.15]` | 含床垫与枕头装饰，侧面拉出 | 侧抽 `slideDir: [±0.42, 0, 0]` |
| `desk` | 原木书桌 | `[1.25, 0.84, 0.72]` | 桌面 + 桌下抽屉 | 左右/单抽屉向前滑出 |
| `low_console` | 客厅电视矮柜 | `[2.40, 0.68, 0.65]` | 宽体低矮结构 | 2~3 联横向抽屉 |
| `wall_cabinet` | 厨房/墙面吊柜 | `[2.30, 0.88, 0.55]` | 悬空安装（默认 `y = 1.75`） | 下沿开合或微滑储物格 |

### `Compartment` 几何参数规范
- `localOffset: [ox, oy, oz]`：相对所属 `Furniture` 中心的偏移（米）。
- `size: [cw, ch, cd]`：抽屉/隔层占用的相对尺寸（米）。
- `slideDir: [dx, dy, dz]`：点击聚焦或滤镜命中时，抽屉相对自身初始位置的平滑拉出位移向量（米）。如普通前拉抽屉为 `[0, 0, 0.45]`，朝向 `-Z` 的电视柜为 `[0, 0, -0.40]`。

---

## 4. 整屋空间快照 JSON 示例

```json
{
  "householdId": 1001,
  "name": "我的屋企",
  "role": "OWNER",
  "snapshotVersion": 12,
  "members": [
    { "userId": 1, "name": "我", "initials": "我", "avatarBg": "#D46B43", "role": "OWNER" },
    { "userId": 2, "name": "妈妈", "initials": "妈", "avatarBg": "#8FA38B", "role": "ADMIN" },
    { "userId": 3, "name": "爸爸", "initials": "爸", "avatarBg": "#6C849C", "role": "MEMBER" }
  ],
  "rooms": [
    {
      "id": "room_bedroom",
      "name": "主卧",
      "areaSqm": 14.5,
      "sortOrder": 0,
      "size": { "w": 5.4, "d": 4.8 },
      "layoutSource": "MANUAL",
      "furnitures": [
        {
          "id": "fur_medicine",
          "roomId": "room_bedroom",
          "name": "衣柜 A · 药箱与日用",
          "shortName": "药箱抽屉",
          "subtitle": "中层分层 · 家庭共享",
          "templateType": "drawer_unit",
          "pos": [-0.3, 0.65, -1.75],
          "size": [1.45, 1.30, 0.72],
          "rotationY": 0,
          "layoutSource": "MANUAL",
          "compartments": [
            {
              "id": "comp_med_top",
              "furnitureId": "fur_medicine",
              "parentId": null,
              "name": "上层常备药格",
              "kind": "drawer",
              "localOffset": [0, 0.24, 0.02],
              "size": [1.22, 0.36, 0.60],
              "slideDir": [0, 0, 0.50]
            },
            {
              "id": "comp_med_bottom",
              "furnitureId": "fur_medicine",
              "parentId": null,
              "name": "下层个护囤货格",
              "kind": "drawer",
              "localOffset": [0, -0.24, 0.02],
              "size": [1.22, 0.36, 0.60],
              "slideDir": [0, 0, 0.46]
            }
          ]
        }
      ]
    }
  ],
  "items": [
    {
      "id": "item_ibuprofen",
      "householdId": 1001,
      "compartmentId": "comp_med_top",
      "name": "布洛芬缓释胶囊",
      "category": "药品",
      "icon": "pill",
      "quantity": 1,
      "expireAt": "2026-12-23",
      "seasonal": false,
      "takenByUserId": null,
      "takenByName": null,
      "updatedByName": "妈妈"
    }
  ]
}
```
