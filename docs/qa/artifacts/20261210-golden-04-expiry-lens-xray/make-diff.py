#!/usr/bin/env python
"""生成 golden 04-expiry-lens-xray（android-golden）的像素差可视化（`*-diff.png`）。

用法（仓库根目录，任意 Python 3 + Pillow）：

    python docs/qa/artifacts/20261210-golden-04-expiry-lens-xray/make-diff.py

产物：`<project>-diff.png` —— 底图是 `*-expected.png` 的灰度淡化版（保留「变化落在哪」的空间参照），
越阈值的像素涂成纯红 `#FF0000`。阈值与 `region-diff-stats.py` 完全一致
（`|ΔR|+|ΔG|+|ΔB| > 60`），因此 diff 图的红点数量与统计脚本的变化像素数逐个对得上。

为什么不用 Playwright 自带的 diff：`toHaveScreenshot` 的 diff 是把「实际渲染」与「当时的基线」
做 pixelmatch 的结果，同一 state 会因为抓图瞬间的瞬时元素（本次是切换主题 toast）而多出几千像素；
这里的 diff 固定成「旧基线 → 已提交的新基线」这一对，便于长期复核。Playwright 那对 diff 也一并留在
目录里（`*-playwright-diff.png`）作为对照。
"""

from __future__ import annotations

import sys
from pathlib import Path

from PIL import Image, ImageChops

DIFF_THRESHOLD = 60  # 与 region-diff-stats.py 同口径
HIGHLIGHT = (255, 0, 0)
FADE = 0.35  # 底图淡化比例

HERE = Path(__file__).resolve().parent
PROJECTS = ("android-golden",)  # 本 state 只有 android-golden 这一档含 toast


def main() -> int:
    for project in PROJECTS:
        expected_path = HERE / f"{project}-expected.png"
        actual_path = HERE / f"{project}-actual.png"
        if not expected_path.exists() or not actual_path.exists():
            raise SystemExit(f"缺少输入：{expected_path.name} / {actual_path.name}")

        expected = Image.open(expected_path).convert("RGB")
        actual = Image.open(actual_path).convert("RGB")
        if expected.size != actual.size:
            raise SystemExit(f"{project} 尺寸不一致：{expected.size} vs {actual.size}")

        gray = expected.convert("L").point(lambda v: int(v * FADE + 255 * (1 - FADE)))
        canvas = Image.merge("RGB", (gray, gray, gray))
        diff = ImageChops.difference(expected, actual)

        pixels = canvas.load()
        diff_pixels = diff.load()
        changed = 0
        for y in range(expected.height):
            for x in range(expected.width):
                r, g, b = diff_pixels[x, y]
                if r + g + b > DIFF_THRESHOLD:
                    pixels[x, y] = HIGHLIGHT
                    changed += 1

        out = HERE / f"{project}-diff.png"
        canvas.save(out)
        print(f"{project}: 高亮 {changed:,} 像素 → {out.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
