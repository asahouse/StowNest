package com.stownest.domain.util;

import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 图标键白名单口径：服务端 {@link ItemIconKeys} 必须与前端
 * {@code apps/mobile/src/constants/itemIconRegistry.ts} 同源，否则落库的 {@code items.icon}
 * 会在前端退化成 {@code package}，出现「候选 icon 与清单 icon 不一致」的假通过。
 */
class ItemIconKeysTest {

    /** 相对路径基准 = 当前模块目录（{@code apps/server/stownest-domain}），用途见类注释。 */
    private static final Path FRONTEND_REGISTRY = Path.of(
            "..", "..", "mobile", "src", "constants", "itemIconRegistry.ts");

    @Test
    @DisplayName("白名单规模：20 核心 + 17 扩展 = 37 键，且无重复")
    void whitelistSizeIsStable() {
        assertThat(ItemIconKeys.CORE).hasSize(20);
        assertThat(ItemIconKeys.EXTENDED).hasSize(17);
        assertThat(ItemIconKeys.ALL).hasSize(37);
        assertThat(ItemIconKeys.CORE).doesNotContainAnyElementsOf(ItemIconKeys.EXTENDED);
        assertThat(ItemIconKeys.ALL).allSatisfy(key ->
                assertThat(key).matches("[a-z]+(-[a-z]+)*"));
    }

    @Test
    @DisplayName("normalize：命中原样返回；空白/null/大小写不符/未收录 → null")
    void normalizeOnlyAcceptsWhitelistedKeys() {
        assertThat(ItemIconKeys.normalize("pill")).isEqualTo("pill");
        assertThat(ItemIconKeys.normalize("  heart-pulse  ")).isEqualTo("heart-pulse");
        assertThat(ItemIconKeys.normalize("dumbbell")).isEqualTo("dumbbell");
        assertThat(ItemIconKeys.normalize(null)).isNull();
        assertThat(ItemIconKeys.normalize("")).isNull();
        assertThat(ItemIconKeys.normalize("   ")).isNull();
        assertThat(ItemIconKeys.normalize("PILL")).isNull();
        assertThat(ItemIconKeys.normalize("not-a-real-icon")).isNull();
        // 超过 items.icon VARCHAR(32) 的入参不得原样落库（否则撞列长 500）
        assertThat(ItemIconKeys.normalize("p".repeat(200))).isNull();
        assertThat(ItemIconKeys.isAllowed("cup-soda")).isTrue();
        assertThat(ItemIconKeys.isAllowed("Cup-Soda")).isFalse();
    }

    @Test
    @DisplayName("与前端 itemIconRegistry.ts 同源（核心键顺序一致，扩展键集合一致）")
    void whitelistMatchesFrontendRegistry() throws IOException {
        Assumptions.assumeTrue(Files.exists(FRONTEND_REGISTRY),
                "前端源码不在当前工作目录（单模块构建），跳过同源校验");
        String source = Files.readString(FRONTEND_REGISTRY, StandardCharsets.UTF_8);

        List<String> coreFromFrontend = quoteListBetween(source, "ITEM_ICON_WHITELIST", "as const");
        assertThat(coreFromFrontend)
                .as("ITEM_ICON_WHITELIST 必须与 ItemIconKeys.CORE 一致（含顺序）")
                .containsExactlyElementsOf(ItemIconKeys.CORE);

        List<String> extendedFromFrontend = extendedPaletteKeys(source);
        assertThat(extendedFromFrontend)
                .as("EXTENDED_ICON_PALETTE 的键集合必须与 ItemIconKeys.EXTENDED 一致")
                .containsExactlyInAnyOrderElementsOf(ItemIconKeys.EXTENDED);
    }

    private static List<String> quoteListBetween(String source, String startMarker, String endMarker) {
        int start = source.indexOf(startMarker);
        assertThat(start).as("前端源码缺少 %s", startMarker).isGreaterThanOrEqualTo(0);
        int end = source.indexOf(endMarker, start);
        assertThat(end).as("前端源码缺少 %s", endMarker).isGreaterThan(start);
        Matcher matcher = Pattern.compile("'([^']+)'").matcher(source.substring(start, end));
        List<String> keys = new ArrayList<>();
        while (matcher.find()) {
            keys.add(matcher.group(1));
        }
        return keys;
    }

    private static List<String> extendedPaletteKeys(String source) {
        Matcher matcher = Pattern.compile("(?m)^\\s+'?([a-z][a-z-]*)'?:\\s*\\{\\s*bg:\\s*'#").matcher(source);
        List<String> keys = new ArrayList<>();
        while (matcher.find()) {
            keys.add(matcher.group(1));
        }
        return keys;
    }
}
