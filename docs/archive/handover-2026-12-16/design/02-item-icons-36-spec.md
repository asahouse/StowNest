# StowNest 物品分类视觉图标集规范（首批 20 已用 SVG + 16 扩展共 36 键值）

> 产出角色：`屋企3D收纳-美术设计师` | 对齐：PO M0 裁定 & `02-ui-3d-asset-integration-spec.md` 第 4 章 & `UX-06` | 日期：2026-12-09  
> SVG 交付目录：`memory/assets/icons-v1/*.svg`

---

## 1. SVG 技术规格与洁癖约束（全 20 枚已达标）

所有交付的 SVG 严格遵循以下统一标准，可直接作为前端 `src/constants/itemIconRegistry.ts` 内联组件或 SVGR 引入，**彻底替换 `BottomSheetPanel.vue` 写死的 `<Package />`**：

1. **统一画布与安全区**：`viewBox="0 0 24 24"`，所有矢量路径落在 `[2, 22]` 安全框内（四周留白 `>= 2px`），渲染容器尺寸 `w-4 h-4`（`16px`）或 `w-5 h-5`（`20px`），外包 `w-10 h-10 rounded-xl` 圆形/圆角徽章。
2. **统一线宽与线帽**：`fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"`，与底部 5-Tab 导航细线图标保持同等视觉密度。
3. **动态 `currentColor`**：零硬编码 Hex 色值；零无用 `<g>`、`<defs>`、`<clipPath>`、`<title>`；单文件体积全部 `<= 700 B`（远低于 `<= 2 KB` 上限）。

---

## 2. 状态着色与品类着色五级优先级（解决多态冲突）

当物品同时具备品类徽章底色与业务状态时，前端按以下**由高到低唯一优先级**渲染徽章底色与图标主色：

| 优先级 | 物品状态判断 | 徽章底色 | 图标主色 (`currentColor`) | 附加视觉修饰 |
| :---: | :--- | :---: | :---: | :--- |
| **1** | 已借出（`Boolean(takenByName)`） | `#F3F1EC` | `#827B72` | 整行降透明 `opacity-60` + 删除线 |
| **2** | 已过期 / 今日到期（`days <= 0`） | `#FDECE8` | `#B03720` | `ring-1 ring-[#C84B31]/25` |
| **3** | 临期预警（`1 <= days <= 30`） | `#FDF5E6` | `#8E5D09` | `ring-1 ring-[#D99B26]/25` |
| **4** | 换季物品（`seasonal === true`） | `#FBF0EB` | `#AE4722` | 无边框，柔和暖调 |
| **5** | 常规状态（Default） | 按下表品类淡彩底色 | 按下表品类主色（均过 AA 对比） | 缺省兜底使用 `package`（`#F6F3EC` / `#7C6549`） |

---

## 3. A 组：首批 20 个现网已用 `item.icon` 完整清单（已 100% 交付 SVG）

对应 `mockHousehold.ts`（L319–L338, L449–L452）与数据库 `V2__seed_demo_data.sql` 全量现网键值：

| 序号 | Key (`item.icon`) | 文件路径 | 分类归属与代表物品 | 常规徽章底色 | 常规图标色 |
| :---: | :--- | :--- | :--- | :---: | :---: |
| 1 | `pill` | `assets/icons-v1/pill.svg` | 药品：布洛芬缓释胶囊、阿司匹林 | `#FDECE8` | `#B03720` |
| 2 | `heart-pulse` | `assets/icons-v1/heart-pulse.svg` | 医疗/保健：复合维生素、电子血压计 | `#FDF5E6` | `#8E5D09` |
| 3 | `bandage` | `assets/icons-v1/bandage.svg` | 外伤护理：防水透气创可贴 | `#FBF0EB` | `#AE4722` |
| 4 | `shirt` | `assets/icons-v1/shirt.svg` | 衣物/冬装：长款防风羽绒服 | `#EEF2F6` | `#4A6178` |
| 5 | `layers` | `assets/icons-v1/layers.svg` | 织物叠被：澳洲羊毛冬被 | `#F4F0E8` | `#7C6549` |
| 6 | `package` | `assets/icons-v1/package.svg` | **默认兜底**/压缩袋：真空压缩收纳袋 | `#F6F3EC` | `#7C6549` |
| 7 | `snowflake` | `assets/icons-v1/snowflake.svg` | 换季配饰：冬季羊绒围巾与手套 | `#EDF5F8` | `#3F6B80` |
| 8 | `bed-double` | `assets/icons-v1/bed-double.svg` | 床品套件：备用纯棉四件套 | `#F4F0E8` | `#7C6549` |
| 9 | `book-open` | `assets/icons-v1/book-open.svg` | 证件册子：护照与港澳通行证 | `#EFF3EC` | `#3F6B42` |
| 10 | `scissors` | `assets/icons-v1/scissors.svg` | 文具裁剪：家用剪刀与封箱胶带 | `#F3F1EC` | `#5E5850` |
| 11 | `key-round` | `assets/icons-v1/key-round.svg` | 钥匙门禁：备用家门钥匙 | `#FDF5E6` | `#8E5D09` |
| 12 | `sparkles` | `assets/icons-v1/sparkles.svg` | 清洁消杀：便携消毒湿巾、洗衣凝珠 | `#EDF6F3` | `#396B5B` |
| 13 | `coffee` | `assets/icons-v1/coffee.svg` | 咖啡茶饮：挂耳咖啡礼盒、十年陈皮 | `#F5EFE8` | `#755235` |
| 14 | `package-open` | `assets/icons-v1/package-open.svg` | 整箱囤货：原味抽纸整箱（18 包） | `#F4F0E8` | `#7C6549` |
| 15 | `battery-charging` | `assets/icons-v1/battery-charging.svg` | 数码能源：五号/七号碱性电池 | `#EEF2F6` | `#4A6178` |
| 16 | `wrench` | `assets/icons-v1/wrench.svg` | 五金工具：家用精密螺丝刀套装 | `#EFECE6` | `#4D4842` |
| 17 | `wheat` | `assets/icons-v1/wheat.svg` | 烘焙粮油：烘焙低筋面粉 | `#FDF5E6` | `#8E5D09` |
| 18 | `soup` | `assets/icons-v1/soup.svg` | 南北干货：花菇干货礼盒 | `#FBF0EB` | `#AE4722` |
| 19 | `droplet` | `assets/icons-v1/droplet.svg` | 调味油品：特级初榨橄榄油 | `#FDF5E6` | `#8E5D09` |
| 20 | `cup-soda` | `assets/icons-v1/cup-soda.svg` | 整箱饮品：无糖乌龙茶（整箱） | `#EDF5F8` | `#3F6B80` |

### 前端注册表接入建议（架构师参考）

```ts
// apps/mobile/src/constants/itemIconRegistry.ts（建议实现结构）
export const ITEM_ICON_WHITELIST = [
  'pill', 'heart-pulse', 'bandage', 'shirt', 'layers', 'package', 'snowflake',
  'bed-double', 'book-open', 'scissors', 'key-round', 'sparkles', 'coffee',
  'package-open', 'battery-charging', 'wrench', 'wheat', 'soup', 'droplet', 'cup-soda'
] as const;

export function resolveItemIconKey(rawKey?: string | null): ItemIconKey {
  return ITEM_ICON_WHITELIST.includes(rawKey as ItemIconKey)
    ? (rawKey as ItemIconKey)
    : 'package';
}
```

---

## 4. B 组：其余 16 个一期扩展键值规划映射表（合共 36 键值词典）

对齐 `02-ui-3d-asset-integration-spec.md` §4.2-B，并同步规划第二批次切图排期（在 M1 后半段 AI 识物白名单联调前交付 SVG）：

| 序号 | 扩展 Key (`item.icon`) | 适用家庭场景 | 视觉意象设计规则（24×24 / 1.75px） | 规划徽章底色 | 规划图标色 |
| :---: | :--- | :--- | :--- | :---: | :---: |
| 21 | `smartphone` | 手机/备用机/平板配件 | 竖屏矩形圆角框 + 底部 Home 短线 | `#EEF2F6` | `#4A6178` |
| 22 | `plug` | 插排/电源适配器/充电头 | 两孔插头轮廓 + 弧形连接线 | `#EFECE6` | `#4D4842` |
| 23 | `camera` | 相机/镜头/拍立得 | 机身矩形带顶取景窗 + 居中圆镜头 | `#EEF2F6` | `#4A6178` |
| 24 | `headphones` | 头戴/蓝牙耳机影音 | 顶部弧形头梁 + 双侧耳罩外廓 | `#EEF2F6` | `#4A6178` |
| 25 | `glasses` | 眼镜/老花镜/墨镜 | 经典双圆框鼻梁架 + 两侧镜腿 | `#F3F1EC` | `#5E5850` |
| 26 | `watch` | 手表/手环/首饰 | 圆形表盘指针 + 上下表带收窄 | `#F5EFE8` | `#755235` |
| 27 | `umbrella` | 折叠伞/晴雨伞 | 敞开拱形伞面 + 弯钩伞柄 | `#EDF5F8` | `#3F6B80` |
| 28 | `shopping-bag` | 购物袋/帆布包/环保袋 | 梯形袋体 + 半圆双提手 | `#F4F0E8` | `#7C6549` |
| 29 | `footprints` | 鞋履/拖鞋/鞋套 | 左右错位双脚印鞋底轮廓 | `#F5EFE8` | `#755235` |
| 30 | `baby` | 母婴用品/奶瓶/尿不湿 | 奶瓶或婴儿圆脸微笑极简轮廓 | `#FBF0EB` | `#AE4722` |
| 31 | `paw-print` | 宠物粮/猫砂/宠物玩具 | 中央掌垫 + 4 枚椭圆趾印 | `#F5EFE8` | `#755235` |
| 32 | `spray-can` | 驱蚊喷雾/家居香氛/美妆喷雾 | 细长瓶身 + 顶喷按压头 + 2 条虚线雾点 | `#F9EEF2` | `#91465F` |
| 33 | `utensils` | 餐具/筷勺/烘焙模具 | 垂直叉勺并列细线轮廓 | `#F6F3EC` | `#7C6549` |
| 34 | `cookie` | 零食/饼干/甜点囤货 | 圆饼外廓（右上小缺口）+ 3 枚巧克力点 | `#FDF5E6` | `#8E5D09` |
| 35 | `file-text` | 发票/保修卡/说明书/合同 | 折角文档框 + 3 条横文本线 | `#EFF3EC` | `#3F6B42` |
| 36 | `gift` | 礼品/节日装饰/伴手礼 | 礼盒方框 + 十字丝带 + 顶蝴蝶结 | `#F9EEF2` | `#91465F` |

> **词典冲突说明**：需求分析师草案第 24 号曾提议 `dumbbell`（运动户外），PO M0 已裁定词典统一对齐架构师 36 键值矩阵；`dumbbell` 建议列为 **#37 运动户外扩展候选**，待后续新增健身品类时纳入。

> **二期 16 枚 SVG 交付记录（2026-12-16）**：已交付 16 个 SVG 至 `memory/assets/icons-v1/`（`smartphone`、`plug`、`camera`、`headphones`、`glasses`、`watch`、`umbrella`、`shopping-bag`、`footprints`、`baby`、`paw-print`、`spray-can`、`utensils`、`cookie`、`file-text`、`gift`），自检全部通过：`viewBox="0 0 24 24"`、`stroke-width="1.75"`、`currentColor`、单文件 253B–654B（均 ≤2KB）、无外链/内联脚本。
