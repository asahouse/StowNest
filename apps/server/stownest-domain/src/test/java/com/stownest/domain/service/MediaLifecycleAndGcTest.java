package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.MediaAssetMapper;
import com.stownest.domain.spi.MediaObjectStoragePort;
import com.stownest.domain.spi.MediaObjectStoragePort.StoredObjectInfo;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.RedisScript;

import java.time.Duration;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class MediaLifecycleAndGcTest {

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, MediaAssetEntity.class);
    }

    @Test
    void threeStageMediaLifecyclePromotesTmpToConfirmedActiveAndSoftDeletesWithoutImmediateS3Removal() {
        MediaAssetMapper mapper = mock(MediaAssetMapper.class);
        MediaObjectStoragePort storage = mock(MediaObjectStoragePort.class);
        MediaAssetDomainService service = new MediaAssetDomainService(mapper, storage);

        // 1. TMP 登记
        String tmpKey = "tmp/households/1001/20261209/uuid-1-drawer.jpg";
        service.recordTmpUpload(1001L, tmpKey, "image/jpeg", 2048L);

        ArgumentCaptor<MediaAssetEntity> insertCaptor = ArgumentCaptor.forClass(MediaAssetEntity.class);
        verify(mapper).insert(insertCaptor.capture());
        assertThat(insertCaptor.getValue().getStatus()).isEqualTo(MediaAssetDomainService.STATUS_TMP);
        assertThat(insertCaptor.getValue().getObjectKey()).isEqualTo(tmpKey);

        // 2. 入库转正：copyObject -> confirmed/..., 删除 tmp/, 更新状态为 ACTIVE
        MediaAssetEntity tmpRow = new MediaAssetEntity();
        tmpRow.setId(11L);
        tmpRow.setHouseholdId(1001L);
        tmpRow.setObjectKey(tmpKey);
        tmpRow.setStatus(MediaAssetDomainService.STATUS_TMP);
        when(mapper.findByObjectKey(tmpKey)).thenReturn(tmpRow);

        String confirmedKey = service.confirmAndBindToItem(1001L, 88L, tmpKey);
        assertThat(confirmedKey).startsWith("confirmed/households/1001/");
        assertThat(confirmedKey).endsWith("/uuid-1-drawer.jpg");
        verify(storage).copyObject(tmpKey, confirmedKey);
        verify(storage).deleteObject(tmpKey);
        verify(mapper).update(isNull(), any());

        // 3. 删物/换图仅标记 DELETED + deleted_at，不立即删 S3 对象（保障 72h PITR 恢复窗口）
        when(mapper.update(isNull(), any())).thenReturn(1);
        service.markItemMediaDeleted(1001L, 88L, confirmedKey);
        verify(storage, never()).deleteObject(confirmedKey);
        verify(storage, never()).deleteObjects(anyList());

        // 4. 越权屋企 key 拒绝
        assertThatThrownBy(() -> service.confirmAndBindToItem(1001L, 88L, "tmp/households/1002/20261209/other.jpg"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
    }

    @Test
    void replacePhotoKeepsNewlyBoundObjectActiveAndSoftDeletesOnlyPreviousPhoto() {
        InMemoryMediaAssetLedger ledger = new InMemoryMediaAssetLedger();
        MediaAssetDomainService service = new MediaAssetDomainService(ledger.mapper(), mock(MediaObjectStoragePort.class));
        String oldKey = "confirmed/households/1001/202611/uuid-old-lamp.jpg";
        String newKey = "confirmed/households/1001/202612/uuid-new-lamp.jpg";
        ledger.seed(oldKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);

        // 1. 新图转正绑定到同一物品（P1 回归：随后淘汰旧图不得把新图也置 DELETED）
        assertThat(service.confirmAndBindToItem(1001L, 88L, newKey)).isEqualTo(newKey);
        assertThat(ledger.status(newKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);

        service.markObjectDeleted(1001L, oldKey);
        service.markItemMediaDeletedExcluding(1001L, 88L, newKey);

        // 2. 旧图 DELETED，新图仍为 ACTIVE
        assertThat(ledger.status(oldKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(ledger.deletedAt(oldKey)).isNotNull();
        assertThat(ledger.status(newKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(ledger.deletedAt(newKey)).isNull();

        // 3. verifyReadable 行为：新图可读，旧图 404
        assertThat(service.verifyReadable(1001L, newKey)).isEqualTo(newKey);
        assertThatThrownBy(() -> service.verifyReadable(1001L, oldKey))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    void excludingSweepSoftDeletesStaleItemBindingsButKeepsCurrentPhotoActive() {
        InMemoryMediaAssetLedger ledger = new InMemoryMediaAssetLedger();
        MediaAssetDomainService service = new MediaAssetDomainService(ledger.mapper(), mock(MediaObjectStoragePort.class));
        String keepKey = "confirmed/households/1001/202612/uuid-keep.jpg";
        String staleKey = "confirmed/households/1001/202611/uuid-stale.jpg";
        String otherItemKey = "confirmed/households/1001/202611/uuid-other-item.jpg";
        ledger.seed(keepKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);
        ledger.seed(staleKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);
        ledger.seed(otherItemKey, 1001L, 99L, MediaAssetDomainService.STATUS_ACTIVE);

        service.markItemMediaDeletedExcluding(1001L, 88L, keepKey);

        assertThat(ledger.status(keepKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThat(ledger.status(staleKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        // 其它物品的媒体不受影响
        assertThat(ledger.status(otherItemKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
    }

    @Test
    void deleteItemSemanticsSoftDeletesEveryBoundMediaAndKeepsOthersIntact() {
        InMemoryMediaAssetLedger ledger = new InMemoryMediaAssetLedger();
        MediaAssetDomainService service = new MediaAssetDomainService(ledger.mapper(), mock(MediaObjectStoragePort.class));
        String photoKey = "confirmed/households/1001/202612/uuid-photo.jpg";
        String extraKey = "confirmed/households/1001/202611/uuid-extra.jpg";
        String otherItemKey = "confirmed/households/1001/202611/uuid-other-item.jpg";
        ledger.seed(photoKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);
        ledger.seed(extraKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);
        ledger.seed(otherItemKey, 1001L, 99L, MediaAssetDomainService.STATUS_ACTIVE);

        // 删物：photo_url 已不在台账时补 DELETED tombstone，同时该物品全部绑定媒体均置 DELETED
        String legacyKey = "confirmed/households/1001/202510/uuid-legacy-photo.jpg";
        service.markItemMediaDeleted(1001L, 88L, legacyKey);

        assertThat(ledger.status(photoKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(ledger.status(extraKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(ledger.status(legacyKey)).isEqualTo(MediaAssetDomainService.STATUS_DELETED);
        assertThat(ledger.refItemId(legacyKey)).isEqualTo(88L);
        assertThat(ledger.status(otherItemKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        assertThatThrownBy(() -> service.verifyReadable(1001L, photoKey))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    void blankObjectKeyIsIgnoredWithoutErrorAndForeignHouseholdKeyIsRejected() {
        InMemoryMediaAssetLedger ledger = new InMemoryMediaAssetLedger();
        MediaAssetDomainService service = new MediaAssetDomainService(ledger.mapper(), mock(MediaObjectStoragePort.class));
        String keepKey = "confirmed/households/1001/202612/uuid-keep.jpg";
        ledger.seed(keepKey, 1001L, 88L, MediaAssetDomainService.STATUS_ACTIVE);

        // 边界：oldPhotoUrl 为 null / 空白 → 不做任何删除，也不报错，保留图不受影响
        service.markObjectDeleted(1001L, null);
        service.markObjectDeleted(1001L, "   ");
        // keep 为空时不猜测删除范围（误删新图代价远高于漏删）
        service.markItemMediaDeletedExcluding(1001L, 88L, "  ");
        assertThat(ledger.status(keepKey)).isEqualTo(MediaAssetDomainService.STATUS_ACTIVE);
        verify(ledger.mapper(), never()).markObjectDeleted(any(), any(), any());
        verify(ledger.mapper(), never()).markItemMediaDeleted(any(), any(), any());
        verify(ledger.mapper(), never()).markItemMediaDeletedExcluding(any(), any(), any(), any());

        // 越权屋企对象仍拒绝
        assertThatThrownBy(() -> service.markObjectDeleted(1001L, "confirmed/households/1002/202612/uuid-x.jpg"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
        assertThatThrownBy(() -> service.markItemMediaDeletedExcluding(1001L, 88L, "confirmed/households/1002/202612/uuid-x.jpg"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));
    }

    @Test
    void orphanGcJobEnforcesRedisDistributedLockAndCleans24hTmpAnd72hDeletedBatches() {
        MediaAssetMapper mapper = mock(MediaAssetMapper.class);
        MediaObjectStoragePort storage = mock(MediaObjectStoragePort.class);
        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);

        MediaOrphanGcJob gcJob = new MediaOrphanGcJob(mapper, storage, redisTemplate, true, 24, 72, 200, 600);

        // 1. 分布式锁被占用时跳过清理
        when(valueOps.setIfAbsent(eq(MediaOrphanGcJob.TMP_GC_LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(false);
        when(valueOps.setIfAbsent(eq(MediaOrphanGcJob.DELETED_GC_LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(false);
        assertThat(gcJob.cleanupExpiredTmpObjects()).isZero();
        assertThat(gcJob.cleanupExpiredDeletedObjects()).isZero();
        verifyNoInteractions(mapper, storage);

        // 2. 清理 >24h tmp/（DB + S3 双保险）并释放锁
        when(valueOps.setIfAbsent(eq(MediaOrphanGcJob.TMP_GC_LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(true);
        MediaAssetEntity oldTmp = new MediaAssetEntity();
        oldTmp.setObjectKey("tmp/households/1001/old-a.jpg");
        when(mapper.findExpiredTmpAssets(any(Instant.class), eq(200))).thenReturn(List.of(oldTmp));
        when(storage.listObjectsOlderThan(eq("tmp/"), any(Instant.class), eq(200)))
                .thenReturn(List.of(new StoredObjectInfo("tmp/households/1001/old-orphan-s3.jpg", Instant.now().minus(Duration.ofHours(30)))));
        List<String> expectedTmpBatch = List.of("tmp/households/1001/old-a.jpg", "tmp/households/1001/old-orphan-s3.jpg");
        when(storage.deleteObjects(expectedTmpBatch)).thenReturn(expectedTmpBatch);

        assertThat(gcJob.cleanupExpiredTmpObjects()).isEqualTo(2);
        verify(storage).deleteObjects(expectedTmpBatch);
        verify(mapper).delete(any());
        verify(redisTemplate).execute(any(RedisScript.class), eq(List.of(MediaOrphanGcJob.TMP_GC_LOCK_KEY)), anyString());

        // 3. 清理 >72h DELETED 对象并仅清除 S3 确认已删除的台账行
        when(valueOps.setIfAbsent(eq(MediaOrphanGcJob.DELETED_GC_LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(true);
        MediaAssetEntity expiredDel = new MediaAssetEntity();
        expiredDel.setObjectKey("confirmed/households/1001/202612/del-1.jpg");
        when(mapper.findExpiredDeletedAssets(any(Instant.class), eq(200)))
                .thenReturn(List.of(expiredDel));
        when(storage.deleteObjects(List.of("confirmed/households/1001/202612/del-1.jpg")))
                .thenReturn(List.of("confirmed/households/1001/202612/del-1.jpg"));

        assertThat(gcJob.cleanupExpiredDeletedObjects()).isEqualTo(1);
        verify(storage).deleteObjects(List.of("confirmed/households/1001/202612/del-1.jpg"));
        verify(redisTemplate).execute(any(RedisScript.class), eq(List.of(MediaOrphanGcJob.DELETED_GC_LOCK_KEY)), anyString());
    }
}
