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
