-- PKG-04（P0-3 物品生命周期）：批量入库批次号
-- 背景：批量入库要求「一次提交多件 + 部分失败逐条可见」。批次号是这条链路的落库痕迹：
--   * 同一次提交的每一行共享同一个 batch_id，端侧清单行可据此回显「批量批次」；
--   * 单件入库（POST /items）不写 batch_id（保持 NULL），历史数据与旧客户端行为零回归；
--   * 仅新增可空列 + 部分索引，不改任何既有列/约束，也不动迁移号策略（V1..V7 原样未动）。
ALTER TABLE items ADD COLUMN IF NOT EXISTS batch_id VARCHAR(64);

COMMENT ON COLUMN items.batch_id IS '批量入库批次号（PKG-04）；单件入库为 NULL';

-- 部分索引：只有批量入库的物品才有 batch_id，索引不为 NULL 的行即可（回读按 household_id + batch_id 过滤）。
CREATE INDEX IF NOT EXISTS idx_items_household_batch
    ON items(household_id, batch_id) WHERE batch_id IS NOT NULL;
