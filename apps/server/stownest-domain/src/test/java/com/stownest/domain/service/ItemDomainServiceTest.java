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
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.spi.MediaObjectStoragePort;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.inOrder;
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
    private InMemoryMediaAssetLedger mediaLedger;
    private MediaAssetDomainService mediaAssetDomainService;
    private ItemDomainService itemDomainServiceWithMedia;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
        TableInfoHelper.initTableInfo(assistant, MediaAssetEntity.class);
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
        mediaLedger = new InMemoryMediaAssetLedger();
        mediaAssetDomainService = new MediaAssetDomainService(mediaLedger.mapper(), mock(MediaObjectStoragePort.class));
        itemDomainServiceWithMedia = new ItemDomainService(
                itemMapper,
                compartmentMapper,
                mock(FurnitureMapper.class),
                mock(RoomMapper.class),
                householdMemberMapper,
                activityLogMapper,
                spaceDomainService,
                mock(EmbeddingPort.class),
                null,
                null,
                mediaAssetDomainService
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

    @Test
    void updateItemPhotoKeepsNewPhotoActiveAndTombstonesOnlyPreviousPhoto() {
        ItemEntity item = sampleItem(20L, 1001L, 1, null);
        String oldKey = "confirmed/households/1001/202611/uuid-old-lamp.jpg";
        String newKey = "confirmed/households/1001/202612/uuid-new-lamp.jpg";
        item.setPhotoUrl(oldKey);
        mediaLedger.seed(oldKey, 1001L, 20L, MediaAssetDomainService.STATUS_ACTIVE);

        when(itemMapper.selectById(20L)).thenReturn(item);
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(21);

        ItemDomainService.MutationResult res = itemDomainServiceWithMedia.updateItemPhoto(1001L, 20L, 1L, newKey);

        // a) 新图台账 ACTIVE 且 verifyReadable 通过
        assertThat(mediaLedger.status(newKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(mediaLedger.refItemId(newKey)).isEqualTo(20L);
        assertThat(mediaAssetDomainService.verifyReadable(1001L, newKey)).isEqualTo(newKey);
        assertThat(item.getPhotoUrl()).isEqualTo(newKey);
        assertThat(res.item().version()).isEqualTo(2);

        // b) 旧图台账 DELETED 且 verifyReadable 抛 RESOURCE_NOT_FOUND
        assertThat(mediaLedger.status(oldKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThatThrownBy(() -> mediaAssetDomainService.verifyReadable(1001L, oldKey))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));

        // 顺序：乐观锁更新成功之后才淘汰旧图
        InOrder inOrder = inOrder(itemMapper, mediaLedger.mapper());
        inOrder.verify(itemMapper).update(isNull(), any());
        inOrder.verify(mediaLedger.mapper()).markObjectDeleted(eq(1001L), eq(oldKey), any(Instant.class));
        inOrder.verify(mediaLedger.mapper()).markItemMediaDeletedExcluding(
                eq(1001L), eq(20L), eq(newKey), any(Instant.class));
    }

    @Test
    void updateItemPhotoWithNoPreviousPhotoBindsNewPhotoWithoutAnyDeletion() {
        ItemEntity item = sampleItem(21L, 1001L, 1, null);
        item.setPhotoUrl(null);
        String newKey = "confirmed/households/1001/202612/uuid-first-lamp.jpg";

        when(itemMapper.selectById(21L)).thenReturn(item);
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(22);

        itemDomainServiceWithMedia.updateItemPhoto(1001L, 21L, 1L, newKey);

        assertThat(mediaLedger.status(newKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(mediaAssetDomainService.verifyReadable(1001L, newKey)).isEqualTo(newKey);
        verify(mediaLedger.mapper(), never()).markObjectDeleted(anyLong(), anyString(), any(Instant.class));
    }

    @Test
    void updateItemPhotoWithSameObjectKeyDoesNotDeleteItself() {
        ItemEntity item = sampleItem(22L, 1001L, 1, null);
        String sameKey = "confirmed/households/1001/202612/uuid-lamp.jpg";
        item.setPhotoUrl(sameKey);
        mediaLedger.seed(sameKey, 1001L, 22L, MediaAssetDomainService.STATUS_ACTIVE);

        when(itemMapper.selectById(22L)).thenReturn(item);
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(23);

        itemDomainServiceWithMedia.updateItemPhoto(1001L, 22L, 1L, sameKey);

        assertThat(mediaLedger.status(sameKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(mediaAssetDomainService.verifyReadable(1001L, sameKey)).isEqualTo(sameKey);
        verify(mediaLedger.mapper(), never()).markObjectDeleted(anyLong(), anyString(), any(Instant.class));
    }

    @Test
    void updateItemPhotoOptimisticLockConflictRetiresNoPhotoLedgerRow() {
        ItemEntity item = sampleItem(23L, 1001L, 3, null);
        String oldKey = "confirmed/households/1001/202611/uuid-old.jpg";
        String newKey = "confirmed/households/1001/202612/uuid-new.jpg";
        item.setPhotoUrl(oldKey);
        mediaLedger.seed(oldKey, 1001L, 23L, MediaAssetDomainService.STATUS_ACTIVE);

        when(itemMapper.selectById(23L)).thenReturn(item);
        when(itemMapper.update(isNull(), any())).thenReturn(0);

        assertThatThrownBy(() -> itemDomainServiceWithMedia.updateItemPhoto(1001L, 23L, 1L, newKey))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        // 409 时不得淘汰旧图（事务回滚后台账保持原状）
        assertThat(mediaLedger.status(oldKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(mediaLedger.deletedAt(oldKey)).isNull();
        verify(mediaLedger.mapper(), never()).markObjectDeleted(anyLong(), anyString(), any(Instant.class));
        verify(mediaLedger.mapper(), never()).markItemMediaDeletedExcluding(anyLong(), anyLong(), anyString(), any(Instant.class));
    }

    @Test
    void deleteItemSoftDeletesAllMediaBoundToItem() {
        ItemEntity item = sampleItem(24L, 1001L, 1, null);
        String photoKey = "confirmed/households/1001/202612/uuid-photo.jpg";
        String extraKey = "confirmed/households/1001/202611/uuid-extra.jpg";
        String otherItemKey = "confirmed/households/1001/202611/uuid-other-item.jpg";
        item.setPhotoUrl(photoKey);
        mediaLedger.seed(photoKey, 1001L, 24L, MediaAssetDomainService.STATUS_ACTIVE);
        mediaLedger.seed(extraKey, 1001L, 24L, MediaAssetDomainService.STATUS_ACTIVE);
        mediaLedger.seed(otherItemKey, 1001L, 99L, MediaAssetDomainService.STATUS_ACTIVE);

        when(itemMapper.selectById(24L)).thenReturn(item);
        when(itemMapper.delete(any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(compartmentMapper.selectById(10003L)).thenReturn(compartment(10003L));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(25);

        itemDomainServiceWithMedia.deleteItem(1001L, 24L, 1L);

        // e) 删物后该物品全部绑定媒体均 DELETED，其它物品不受影响
        assertThat(mediaLedger.status(photoKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(mediaLedger.status(extraKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(mediaLedger.status(otherItemKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThatThrownBy(() -> mediaAssetDomainService.verifyReadable(1001L, photoKey))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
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
