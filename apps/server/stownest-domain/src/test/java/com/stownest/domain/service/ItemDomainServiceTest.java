package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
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
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ItemDomainServiceTest {

    private ItemMapper itemMapper;
    private CompartmentMapper compartmentMapper;
    private HouseholdMemberMapper householdMemberMapper;
    private ActivityLogMapper activityLogMapper;
    private SpaceDomainService spaceDomainService;
    private ItemDomainService itemDomainService;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
    }

    @BeforeEach
    void setUp() {
        itemMapper = mock(ItemMapper.class);
        compartmentMapper = mock(CompartmentMapper.class);
        householdMemberMapper = mock(HouseholdMemberMapper.class);
        activityLogMapper = mock(ActivityLogMapper.class);
        spaceDomainService = mock(SpaceDomainService.class);
        itemDomainService = new ItemDomainService(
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
    void takeItemRejectsAlreadyTakenAndStaleVersionAndConcurrentZeroUpdateWith409() {
        ItemEntity alreadyTaken = sampleItem(1L, 1001L, 2, 3L);
        when(itemMapper.selectById(1L)).thenReturn(alreadyTaken);

        assertThatThrownBy(() -> itemDomainService.takeItem(1001L, 1L, 2L, 2))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
        verify(itemMapper, never()).update(isNull(), any());

        ItemEntity inPlace = sampleItem(2L, 1001L, 3, null);
        when(itemMapper.selectById(2L)).thenReturn(inPlace);

        assertThatThrownBy(() -> itemDomainService.takeItem(1001L, 2L, 2L, 2))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
        verify(itemMapper, never()).update(isNull(), any());

        when(itemMapper.update(isNull(), any())).thenReturn(0);
        assertThatThrownBy(() -> itemDomainService.takeItem(1001L, 2L, 2L, 3))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
    }

    @Test
    void takeItemSucceedsAndIncrementsVersionAndSnapshotVersion() {
        ItemEntity item = sampleItem(10L, 1001L, 1, null);
        when(itemMapper.selectById(10L)).thenReturn(item);
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我"), member(2L, "妈妈")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(13);

        ItemDomainService.MutationResult res = itemDomainService.takeItem(1001L, 10L, 2L, 1);

        assertThat(res.item().version()).isEqualTo(2);
        assertThat(res.item().takenByName()).isEqualTo("妈妈");
        assertThat(res.snapshotVersion()).isEqualTo(13);
        verify(activityLogMapper).insert(any(ActivityLogEntity.class));
    }

    @Test
    void returnItemRejectsInPlaceOrStaleOrConcurrentZeroUpdateWith409() {
        ItemEntity inPlace = sampleItem(5L, 1001L, 1, null);
        when(itemMapper.selectById(5L)).thenReturn(inPlace);

        assertThatThrownBy(() -> itemDomainService.returnItem(1001L, 5L, 1L, 1))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        ItemEntity taken = sampleItem(6L, 1001L, 4, 3L);
        when(itemMapper.selectById(6L)).thenReturn(taken);

        assertThatThrownBy(() -> itemDomainService.returnItem(1001L, 6L, 1L, 2))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        when(itemMapper.update(isNull(), any())).thenReturn(0);
        assertThatThrownBy(() -> itemDomainService.returnItem(1001L, 6L, 1L, 4))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
    }

    @Test
    void returnItemSucceedsAndClearsTakenByUser() {
        ItemEntity taken = sampleItem(7L, 1001L, 2, 3L);
        when(itemMapper.selectById(7L)).thenReturn(taken);
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我"), member(3L, "爸爸")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(14);

        ItemDomainService.MutationResult res = itemDomainService.returnItem(1001L, 7L, 1L, 2);

        assertThat(res.item().takenByName()).isNull();
        assertThat(res.item().version()).isEqualTo(3);
        assertThat(res.snapshotVersion()).isEqualTo(14);
    }

    private static ItemEntity sampleItem(Long id, Long hhId, int version, Long takenByUserId) {
        ItemEntity item = new ItemEntity();
        item.setId(id);
        item.setHouseholdId(hhId);
        item.setCompartmentId(10003L);
        item.setName("布洛芬");
        item.setCategory("药品");
        item.setIcon("pill");
        item.setQuantity(1);
        item.setVersion(version);
        item.setTakenByUserId(takenByUserId);
        item.setUpdatedBy(1L);
        return item;
    }

    private static HouseholdMemberEntity member(Long userId, String displayName) {
        HouseholdMemberEntity m = new HouseholdMemberEntity();
        m.setUserId(userId);
        m.setDisplayName(displayName);
        return m;
    }

    private static CompartmentEntity compartment(Long id) {
        CompartmentEntity c = new CompartmentEntity();
        c.setId(id);
        c.setName("上层常备药格");
        return c;
    }
}
