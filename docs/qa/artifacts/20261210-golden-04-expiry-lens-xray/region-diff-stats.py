#!/usr/bin/env python
"""`04-expiry-lens-xray`（android-golden）区域差异统计：证明变化只落在瞬时 toast 药丸矩形内。

用法（仓库根目录，任意 Python 3 + Pillow）：

    python docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/region-diff-stats.py

口径（与 Playwright 的 ratio 不同，两套都写、别混着说）：

- 本脚本：「单像素 RGB 绝对差之和 > 60」判定为变化像素（`|ΔR|+|ΔG|+|ΔB| > 60`），
  回答「变化落在哪」：总变化像素、包围盒、toast 药丸矩形内/外各多少；
- Playwright / pixelmatch（`maxDiffPixelRatio=0.015`、默认 `threshold=0.2`、开启 anti-alias 检测）
  给出的 `ratio` 是「差异像素 / 视口像素」，用于门禁判定；本 state 那次判红打印的是
  `7835 pixels (ratio 0.03 of all image pixels) are different.`（= 7835/329160 = 0.0238）。

输入：同目录下的 `android-golden-expected.png`（origin/master 冻结基线，含 toast）
与 `android-golden-actual.png`（统一等待 toast 退净后的新渲染）。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageChops

DIFF_THRESHOLD = 60  # 单像素 |ΔR|+|ΔG|+|ΔB| 阈值

# toast 药丸矩形（右开区间）：从下面这对图的包围盒量出来的，写死在这里是为了让「矩形外 = 0」可复算。
TOAST_RECT = (97, 20, 293, 72)

HERE = Path(__file__).resolve().parent


def changed_mask(expected: Image.Image, actual: Image.Image) -> tuple[list[list[bool]], int, int]:
    if expected.size != actual.size:
        raise SystemExit(f"尺寸不一致：{expected.size} vs {actual.size}")
    diff = ImageChops.difference(expected.convert("RGB"), actual.convert("RGB"))
    width, height = diff.size
    raw = diff.tobytes()  # RGB, 3 bytes/px，避开已弃用的 getdata()
    hits = [(raw[i] + raw[i + 1] + raw[i + 2]) > DIFF_THRESHOLD for i in range(0, len(raw), 3)]
    return [hits[y * width:(y + 1) * width] for y in range(height)], width, height


def main() -> int:
    expected_path = HERE / "android-golden-expected.png"
    actual_path = HERE / "android-golden-actual.png"
    for path in (expected_path, actual_path):
        if not path.exists():
            raise SystemExit(f"缺少输入：{path.name}")

    mask, width, height = changed_mask(Image.open(expected_path), Image.open(actual_path))
    total = sum(1 for row in mask for hit in row if hit)

    rows = [y for y, row in enumerate(mask) if True in row]
    cols = [x for x in range(width) if any(mask[y][x] for y in rows)] if rows else []
    x0, y0, x1, y1 = TOAST_RECT
    inside = sum(sum(row[x0:min(x1, width)]) for row in mask[max(0, y0):min(y1, height)])

    print(f"== android-golden  390x844  (阈值 |ΔR|+|ΔG|+|ΔB| > {DIFF_THRESHOLD})")
    print(f"   变化像素: {total:,} / {width * height:,}  = {total / (width * height):.4f}")
    if rows:
        print(f"   包围盒: x {min(cols)}~{max(cols)} / y {min(rows)}~{max(rows)}")
    else:
        print("   包围盒: 无（完全一致）")
    print(f"   toast 药丸矩形 x {x0}~{x1 - 1} / y {y0}~{y1 - 1}：矩形内 {inside:,} / 矩形外 {total - inside:,}")
    print(
        "   pixelmatch 对照（Playwright 打印值）: 7835 pixels (ratio 0.03) "
        f"= {7835 / (width * height):.4f}，阈值 0.015 下判红"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
