package com.stownest.domain.util;

import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 物品图标键白名单（服务端唯一真源）。
 *
 * <p>与前端 {@code apps/mobile/src/constants/itemIconRegistry.ts} 保持一致：
 * <ul>
 *   <li>{@code ITEM_ICON_WHITELIST} 的 20 个核心键（各有独立 SVG 切图）；</li>
 *   <li>{@code EXTENDED_ICON_PALETTE} 的 17 个扩展品类键（暂以 {@code package.svg} 轮廓 + 独立配色呈现）。</li>
 * </ul>
 * 合计 37 键。两侧任何一侧增删键都要同步本类与前端常量，否则落库的 {@code items.icon} 会在另一端退化成
 * {@code package}。
 *
 * <p>为什么服务端要白名单而不是直接落客户端字符串：{@code items.icon} 是 {@code VARCHAR(32)}，
 * 未校验的入参会撞列长度（500），且会把不可渲染的乱码键写进快照，前端只能回退成 {@code package}——
 * 落库口径与 UI 口径不一致。这里的 {@link #normalize(String)} 只做「白名单内规范化，其余一律视为未提供」，
 * 因此非法值不会 500，也不会污染既有派生规则（见 {@code ItemDomainService#createItem}）。
 */
public final class ItemIconKeys {

    /** 核心 20 键：与前端 {@code ITEM_ICON_WHITELIST} 顺序一致。 */
    public static final List<String> CORE = List.of(
            "pill",
            "heart-pulse",
            "bandage",
            "shirt",
            "layers",
            "package",
            "snowflake",
            "bed-double",
            "book-open",
            "scissors",
            "key-round",
            "sparkles",
            "coffee",
            "package-open",
            "battery-charging",
            "wrench",
            "wheat",
            "soup",
            "droplet",
            "cup-soda"
    );

    /** 扩展 17 键：与前端 {@code EXTENDED_ICON_PALETTE} 的键集合一致。 */
    public static final List<String> EXTENDED = List.of(
            "smartphone",
            "plug",
            "camera",
            "headphones",
            "glasses",
            "watch",
            "umbrella",
            "shopping-bag",
            "footprints",
            "baby",
            "paw-print",
            "spray-can",
            "utensils",
            "cookie",
            "file-text",
            "gift",
            "dumbbell"
    );

    /** 全部合法键（核心 + 扩展，共 37 键；保留插入顺序便于排错与文档化）。 */
    public static final Set<String> ALL;

    static {
        LinkedHashSet<String> all = new LinkedHashSet<>(CORE);
        all.addAll(EXTENDED);
        ALL = Collections.unmodifiableSet(all);
    }

    private ItemIconKeys() {
    }

    /**
     * 白名单规范化：命中返回键本身，未命中（含 {@code null}/空白/未收录键）返回 {@code null}，
     * 由调用方回退到既有派生规则。不做大小写折叠——图标键是小写 kebab-case 契约值，宽松转换反而掩盖前端 bug。
     */
    public static String normalize(String rawKey) {
        if (rawKey == null) {
            return null;
        }
        String trimmed = rawKey.trim();
        if (trimmed.isEmpty()) {
            return null;
        }
        return ALL.contains(trimmed) ? trimmed : null;
    }

    /** 是否白名单内键（严格判定：不做大小写折叠）。 */
    public static boolean isAllowed(String rawKey) {
        return normalize(rawKey) != null;
    }
}
