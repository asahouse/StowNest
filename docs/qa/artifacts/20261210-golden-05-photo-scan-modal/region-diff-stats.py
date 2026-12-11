#!/usr/bin/env python
"""Golden 05-photo-scan-modal 区域差异统计（可复核脚本）。

用法（仓库根目录，任意 Python 3 + Pillow）：

    python docs/qa/artifacts/20261210-golden-05-photo-scan-modal/region-diff-stats.py

口径说明（与 Playwright 的 ratio 不同，两套数字不要混着说）：

- 本脚本：「单像素 RGB 绝对差之和 > 60」判定为变化像素（`|ΔR|+|ΔG|+|ΔB| > 60`），
  只统计「变化落在哪」，给出总变化像素、包围盒与指定区域内的变化像素数；
- Playwright / pixelmatch（`maxDiffPixelRatio=0.015`、默认 `threshold=0.2`、开启 anti-alias 检测）
  给出的 `ratio` 是「差异像素 / 全部像素」，用于阈值判定。两者分母相同（视口像素数），
  但阈值函数不同，所以同一对图像的两套数字不相等（见 README 的对照表）。

输入：同目录下的 `<project>-actual.png` 与 `<project>-expected.png`。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageChops

DIFF_THRESHOLD = 60  # 单像素 |ΔR|+|ΔG|+|ΔB| 阈值

# 模态矩形（右开区间）：从 actual 里量出来的「弹窗本体」外框。用于回答最关键的一句话：
# 「变化是不是只发生在弹窗自己身上」。最终 UI 的弹窗比旧基线更高，会覆盖顶栏/底部导航所在的带区，
# 所以固定带区的变化数本身没有说服力，必须看「矩形外」是否为 0。
MODAL_RECT: dict[str, tuple[int, int, int, int]] = {
    "desktop-preview": (496, 54, 944, 860),
    "android-golden": (0, 101, 390, 843),
}

# 每个视口的「关注区域」：名称 -> (x0, y0, x1, y1)（右开区间；None 表示到边界）
REGIONS: dict[str, dict[str, tuple[int | None, int | None, int | None, int | None]]] = {
    "desktop-preview": {
        "3D 画布 / 左栏（x < 480）": (0, 0, 480, None),
        "模态列（x 453~987）": (453, 0, 988, None),
        "右栏（x > 1050）": (1051, 0, None, None),
        "顶栏（y < 100）": (0, 0, None, 100),
        "底部（y ≥ 800）": (0, 800, None, None),
        "正中模态区（x 453~987 且 y 100~799）": (453, 100, 988, 800),
    },
    "android-golden": {
        "顶栏（y < 160）": (0, 0, None, 160),
        "模态区（y 160~758）": (0, 160, None, 759),
        "底部导航（y ≥ 759）": (0, 759, None, None),
    },
}

HERE = Path(__file__).resolve().parent
PROJECTS = ("android-golden", "desktop-preview")


def changed_rows(expected: Image.Image, actual: Image.Image) -> list[list[bool]]:
    """逐像素判定是否越过 DIFF_THRESHOLD，返回 [y][x] 掩码。"""
    if expected.size != actual.size:
        raise SystemExit(f"尺寸不一致：{expected.size} vs {actual.size}")
    diff = ImageChops.difference(expected.convert("RGB"), actual.convert("RGB"))
    width, height = diff.size
    raw = diff.tobytes()  # RGB, 3 bytes/px，避开已弃用的 getdata()
    hits = [
        (raw[i] + raw[i + 1] + raw[i + 2]) > DIFF_THRESHOLD
        for i in range(0, len(raw), 3)
    ]
    return [hits[y * width:(y + 1) * width] for y in range(height)]


def bbox(mask: list[list[bool]], width: int, height: int) -> tuple[int, int, int, int] | None:
    min_x, min_y, max_x, max_y = width, height, -1, -1
    for y, row in enumerate(mask):
        if True not in row:
            continue
        min_y = min(min_y, y)
        max_y = max(max_y, y)
        min_x = min(min_x, row.index(True))
        max_x = max(max_x, width - 1 - row[::-1].index(True))
    if max_y < 0:
        return None
    return min_x, min_y, max_x, max_y


def count_in_region(
    mask: list[list[bool]],
    box: tuple[int | None, int | None, int | None, int | None],
    width: int,
    height: int,
) -> int:
    x0, y0, x1, y1 = box
    x0 = 0 if x0 is None else max(0, x0)
    y0 = 0 if y0 is None else max(0, y0)
    x1 = width if x1 is None else min(width, x1)
    y1 = height if y1 is None else min(height, y1)
    return sum(sum(row[x0:x1]) for row in mask[max(0, y0):max(0, y1)])


def main() -> int:
    for project in PROJECTS:
        expected_path = HERE / f"{project}-expected.png"
        actual_path = HERE / f"{project}-actual.png"
        if not expected_path.exists() or not actual_path.exists():
            raise SystemExit(f"缺少输入：{expected_path.name} / {actual_path.name}")

        expected = Image.open(expected_path)
        actual = Image.open(actual_path)
        width, height = expected.size
        mask = changed_rows(expected, actual)
        changed = sum(1 for row in mask for hit in row if hit)
        box = bbox(mask, width, height)

        print(f"== {project}  {width}x{height}  (阈值 |ΔR|+|ΔG|+|ΔB| > {DIFF_THRESHOLD})")
        print(f"   变化像素: {changed:,} / {width * height:,}  = {changed / (width * height):.4f}")
        if box is None:
            print("   包围盒: 无（完全一致）")
        else:
            x1, y1, x2, y2 = box
            print(f"   包围盒: x {x1}~{x2} / y {y1}~{y2}（宽 {x2 - x1 + 1} × 高 {y2 - y1 + 1}）")
        for name, region in REGIONS[project].items():
            print(f"   区域「{name}」变化像素: {count_in_region(mask, region, width, height):,}")

        x0, y0, x1, y1 = MODAL_RECT[project]
        inside = sum(
            sum(row[x0:min(x1, width)]) for row in mask[max(0, y0):min(y1, height)]
        )
        print(f"   模态矩形 x {x0}~{x1 - 1} / y {y0}~{y1 - 1}：矩形内变化 {inside:,} / 矩形外变化 {changed - inside:,}")
        print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
