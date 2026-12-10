package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * 扫描结果字段落库口径（P0-1 OBS-1/OBS-2）：
 *
 * <ul>
 *   <li>{@code iconKey} 命中白名单 → 原样落库；缺省/空白/未收录键 → 回退既有派生
 *       {@code expireAt != null ? 'sparkles' : 'package'}（不抛错）；</li>
 *   <li>{@code quantity} 缺省 → 1；越界值夹到 [1, 999]（HTTP 入参越界由 {@code @Min/@Max} 提前 400）；</li>
 *   <li>旧签名（不传这两个字段）→ 与历史行为逐字段一致（零回归）。</li>
 * </ul>
 */
class ItemCreateIconQuantityTest {

    private ItemMapper itemMapper;
    private CompartmentMapper compartmentMapper;
    private HouseholdMemberMapper householdMemberMapper;
    private ActivityLogMapper activityLogMapper;
    private SpaceDomainService spaceDomainService;
    private ItemDomainService service;
    private final ArgumentCaptor<ItemEntity> inserted = ArgumentCaptor.forClass(ItemEntity.class);

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
    }

    @BeforeEach
    void setUp() {
        itemMapper = mock(ItemMapper.class);
        compartmentMapper = mock(CompartmentMapper.class);
        householdMemberMapper = mock(HouseholdMemberMapper.class);
        activityLogMapper = mock(ActivityLogMapper.class);
        spaceDomainService = mock(SpaceDomainService.class);

        CompartmentEntity comp = new CompartmentEntity();
        comp.setId(10003L);
        comp.setHouseholdId(1001L);
        comp.setFurnitureId(1002L);
        comp.setName("上层常备药格");
        when(compartmentMapper.selectById(10003L)).thenReturn(comp);
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(15);
        doAnswer(inv -> {
            ItemEntity entity = inv.getArgument(0);
            entity.setId(40114L);
            return 1;
        }).when(itemMapper).insert(any(ItemEntity.class));

        service = new ItemDomainService(
                itemMapper,
                compartmentMapper,
                mock(FurnitureMapper.class),
                mock(RoomMapper.class),
                householdMemberMapper,
                activityLogMapper,
                spaceDomainService,
                mock(EmbeddingPort.class)
        );
    }

    @Test
    @DisplayName("候选 icon/quantity 命中白名单 → 原样落库，并在响应 DTO 回显")
    void whitelistedIconAndQuantityArePersistedAndEchoed() {
        ItemDomainService.MutationResult result = service.createItem(
                1001L, 1L, 10003L, "日式退烧贴 (6片)", "药品", 28, null, false, null, "pill", 3
        );

        verify(itemMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getIcon()).as("icon 应落候选值").isEqualTo("pill");
        assertThat(inserted.getValue().getQuantity()).as("quantity 应落候选值").isEqualTo(3);
        assertThat(result.item().icon()).isEqualTo("pill");
        assertThat(result.item().quantity()).isEqualTo(3);
        // 既有派生字段不受影响
        assertThat(inserted.getValue().getExpireAt()).isNotNull();
    }

    @Test
    @DisplayName("缺省/空白/未收录 iconKey → 回退既有派生规则，不抛错")
    void invalidIconFallsBackToDerivedRule() {
        // 有 expireAt → sparkles（既有规则）
        service.createItem(1001L, 1L, 10003L, "有期限", "药品", 28, null, false, null, null, 1);
        service.createItem(1001L, 1L, 10003L, "空白键", "药品", 28, null, false, null, "   ", 1);
        service.createItem(1001L, 1L, 10003L, "大小写不符", "药品", 28, null, false, null, "PILL", 1);
        service.createItem(1001L, 1L, 10003L, "未收录键", "药品", 28, null, false, null, "not-a-real-icon", 1);
        service.createItem(1001L, 1L, 10003L, "超长键", "药品", 28, null, false, null, "p".repeat(200), 1);

        verify(itemMapper, org.mockito.Mockito.times(5)).insert(inserted.capture());
        assertThat(inserted.getAllValues()).allSatisfy(entity ->
                assertThat(entity.getIcon()).as("非法 iconKey 回退 sparkles（该物品有 expireAt）").isEqualTo("sparkles"));
        assertThat(inserted.getAllValues()).allSatisfy(entity ->
                assertThat(entity.getQuantity()).as("缺省 quantity 落 1").isEqualTo(1));
    }

    @Test
    @DisplayName("无 expireAt 且 iconKey 非法 → 沿用 package 派生（旧客户端口径不变）")
    void invalidIconWithoutExpiryFallsBackToPackage() {
        service.createItem(1001L, 1L, 10003L, "无期限", "日用", null, null, false, null, "not-a-real-icon", null);

        verify(itemMapper).insert(inserted.capture());
        assertThat(inserted.getValue().getIcon()).isEqualTo("package");
        assertThat(inserted.getValue().getQuantity()).isEqualTo(1);
    }

    @Test
    @DisplayName("quantity 越界/缺省 → 夹到 [1, 999]（DB 恒定合法值）")
    void quantityIsClampedIntoBusinessRange() {
        service.createItem(1001L, 1L, 10003L, "缺省数量", "日用", null, null, false, null, "pill", null);
        service.createItem(1001L, 1L, 10003L, "零数量", "日用", null, null, false, null, "pill", 0);
        service.createItem(1001L, 1L, 10003L, "负数数量", "日用", null, null, false, null, "pill", -7);
        service.createItem(1001L, 1L, 10003L, "超上限数量", "日用", null, null, false, null, "pill", 1000);
        service.createItem(1001L, 1L, 10003L, "上限数量", "日用", null, null, false, null, "pill", 999);

        verify(itemMapper, org.mockito.Mockito.times(5)).insert(inserted.capture());
        List<ItemEntity> rows = inserted.getAllValues();
        assertThat(rows.get(0).getQuantity()).isEqualTo(1);
        assertThat(rows.get(1).getQuantity()).isEqualTo(1);
        assertThat(rows.get(2).getQuantity()).isEqualTo(1);
        assertThat(rows.get(3).getQuantity()).isEqualTo(ItemDomainService.MAX_ITEM_QUANTITY);
        assertThat(rows.get(4).getQuantity()).isEqualTo(999);
        assertThat(rows).allSatisfy(row -> assertThat(row.getIcon()).isEqualTo("pill"));
    }

    @Test
    @DisplayName("旧签名（不传 iconKey/quantity）→ 与历史行为一致：icon 派生 + quantity=1")
    void legacySignatureKeepsHistoricalDefaults() {
        // 8 参（无 photoObjectKey）
        service.createItem(1001L, 1L, 10003L, "旧客户端-有期限", "药品", 28, null, false);
        // 9 参（带 photoObjectKey，走空键分支）
        service.createItem(1001L, 1L, 10003L, "旧客户端-无期限", "日用", null, null, false, null);

        verify(itemMapper, org.mockito.Mockito.times(2)).insert(inserted.capture());
        List<ItemEntity> rows = inserted.getAllValues();
        assertThat(rows.get(0).getIcon()).isEqualTo("sparkles");
        assertThat(rows.get(0).getQuantity()).isEqualTo(1);
        assertThat(rows.get(1).getIcon()).isEqualTo("package");
        assertThat(rows.get(1).getQuantity()).isEqualTo(1);
    }
}
