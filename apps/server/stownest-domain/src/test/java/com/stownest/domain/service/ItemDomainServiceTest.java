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

    // ------------------------------------------------------------------
    // P0-3 PKG-04 物品生命周期：编辑 / 跨格移动 / 批量入库
    // ------------------------------------------------------------------

    @Test
    void updateItemPersistsEditableFieldsAndBumpsVersion() {
        ItemEntity item = sampleItem(30L, 1001L, 1, null);
        when(itemMapper.selectById(30L)).thenReturn(item);
        when(compartmentMapper.selectById(10003L)).thenReturn(householdCompartment(10003L, 1001L));
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(31);

        ItemDomainService.MutationResult res = itemDomainService.updateItem(
                1001L, 30L, 1L,
                " 布洛芬缓释胶囊 ", "药品", null, null, null, 1,
                "pill", 6, 30
        );

        assertThat(res.item().name()).as("名称 trim 后落库").isEqualTo("布洛芬缓释胶囊");
        assertThat(res.item().icon()).as("图标可编辑").isEqualTo("pill");
        assertThat(res.item().quantity()).as("数量可编辑").isEqualTo(6);
        assertThat(res.item().expireAt()).as("expireDays 换算为 expireAt")
                .isEqualTo(java.time.LocalDate.now().plusDays(30));
        assertThat(res.item().version()).as("乐观锁版本自增").isEqualTo(2);
        assertThat(res.snapshotVersion()).isEqualTo(31);
        verify(activityLogMapper).insert(any(ActivityLogEntity.class));
    }

    @Test
    void updateItemRejectsStaleVersionAndForeignCompartment() {
        ItemEntity item = sampleItem(31L, 1001L, 3, null);
        when(itemMapper.selectById(31L)).thenReturn(item);

        assertThatThrownBy(() -> itemDomainService.updateItem(
                1001L, 31L, 1L, "新名字", null, null, null, null, 2, null, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));
        verify(itemMapper, never()).update(isNull(), any());

        // 跨屋企的格不能作为编辑目标
        when(compartmentMapper.selectById(9999L)).thenReturn(householdCompartment(9999L, 2002L));
        assertThatThrownBy(() -> itemDomainService.updateItem(
                1001L, 31L, 1L, "新名字", null, null, null, 9999L, 3, null, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
    }

    @Test
    void updateItemKeepsExistingIconAndQuantityWhenOmitted() {
        ItemEntity item = sampleItem(32L, 1001L, 1, null);
        when(itemMapper.selectById(32L)).thenReturn(item);
        when(compartmentMapper.selectById(10003L)).thenReturn(householdCompartment(10003L, 1001L));
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(33);

        ItemDomainService.MutationResult res = itemDomainService.updateItem(
                1001L, 32L, 1L, null, null, null, null, null, null, "not-a-real-icon", null, null);

        assertThat(res.item().icon()).as("非法 iconKey 不洗掉现有图标").isEqualTo("pill");
        assertThat(res.item().quantity()).as("不传数量保留原值").isEqualTo(1);
    }

    @Test
    void moveItemChangesCompartmentOnSameRowAndLogs() {
        ItemEntity item = sampleItem(40L, 1001L, 2, null);
        when(itemMapper.selectById(40L)).thenReturn(item);
        when(compartmentMapper.selectById(20001L)).thenReturn(householdCompartment(20001L, 1001L));
        when(compartmentMapper.selectById(10003L)).thenReturn(householdCompartment(10003L, 1001L));
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(41);

        ItemDomainService.MutationResult res = itemDomainService.moveItem(1001L, 40L, 1L, 20001L, 2);

        assertThat(res.item().compartmentId()).as("移动后目标格持有该物品").isEqualTo("20001");
        assertThat(res.item().version()).isEqualTo(3);
        assertThat(res.summary()).as("审计文案含移动前后位置").contains("移到");
        verify(activityLogMapper).insert(any(ActivityLogEntity.class));
    }

    @Test
    void moveItemRejectsForeignCompartmentAndNullTarget() {
        ItemEntity item = sampleItem(41L, 1001L, 1, null);
        when(itemMapper.selectById(41L)).thenReturn(item);
        when(compartmentMapper.selectById(8888L)).thenReturn(householdCompartment(8888L, 2002L));

        assertThatThrownBy(() -> itemDomainService.moveItem(1001L, 41L, 1L, 8888L, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode())
                        .isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        assertThatThrownBy(() -> itemDomainService.moveItem(1001L, 41L, 1L, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(itemMapper, never()).update(isNull(), any());
    }

    @Test
    void createItemsBatchReturnsPerRowResultAndStampsSameBatchId() {
        when(compartmentMapper.selectById(10003L)).thenReturn(householdCompartment(10003L, 1001L));
        when(householdMemberMapper.selectList(any())).thenReturn(List.of(member(1L, "我")));
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(51);
        org.mockito.ArgumentCaptor<ItemEntity> inserted = org.mockito.ArgumentCaptor.forClass(ItemEntity.class);
        when(itemMapper.insert(inserted.capture())).thenAnswer(inv -> {
            ItemEntity e = inv.getArgument(0);
            e.setId(900L + inserted.getAllValues().size());
            return 1;
        });

        List<ItemDomainService.BatchRowCommand> rows = List.of(
                new ItemDomainService.BatchRowCommand(10003L, "口罩", "日用", null, null, false, null, "box", 5),
                new ItemDomainService.BatchRowCommand(10003L, "   ", "日用", null, null, false, null, null, null),
                new ItemDomainService.BatchRowCommand(10003L, "退烧贴", "药品", 28, null, false, null, "pill", null),
                new ItemDomainService.BatchRowCommand(10003L, "越界数量", "日用", null, null, false, null, null, 0)
        );

        ItemDomainService.BatchResult res = itemDomainService.createItemsBatch(1001L, 1L, rows);

        assertThat(res.batchId()).startsWith("PB-");
        assertThat(res.total()).isEqualTo(4);
        assertThat(res.succeeded()).as("两行合法都入库，两行非法逐条失败").isEqualTo(2);
        assertThat(res.failed()).isEqualTo(2);
        assertThat(res.rows()).hasSize(4);
        assertThat(res.rows().get(0).success()).isTrue();
        assertThat(res.rows().get(1).success()).isFalse();
        assertThat(res.rows().get(1).errorMessage()).contains("名称");
        assertThat(res.rows().get(2).success()).isTrue();
        assertThat(res.rows().get(3).success()).isFalse();
        assertThat(res.rows().get(3).errorMessage()).contains("数量");
        assertThat(inserted.getAllValues()).hasSize(2);
        assertThat(inserted.getAllValues()).allSatisfy(
                e -> assertThat(e.getBatchId()).as("同一批次的每一行共享 batchId").isEqualTo(res.batchId()));
        assertThat(res.snapshotVersion()).isEqualTo(51);
    }

    @Test
    void createItemsBatchRejectsEmptyAndOversizedRows() {
        assertThatThrownBy(() -> itemDomainService.createItemsBatch(1001L, 1L, List.of()))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        List<ItemDomainService.BatchRowCommand> tooMany = new java.util.ArrayList<>();
        for (int i = 0; i < ItemDomainService.MAX_BATCH_ROWS + 1; i++) {
            tooMany.add(new ItemDomainService.BatchRowCommand(10003L, "x" + i, "日用", null, null, false, null, null, null));
        }
        assertThatThrownBy(() -> itemDomainService.createItemsBatch(1001L, 1L, tooMany))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    private static CompartmentEntity householdCompartment(Long id, Long householdId) {
        CompartmentEntity c = compartment(id);
        c.setHouseholdId(householdId);
        return c;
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
