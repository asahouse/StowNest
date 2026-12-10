package com.stownest.domain.service;

import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.MediaAssetMapper;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/**
 * 测试用 media_assets 内存台账。
 *
 * <p>按 {@link MediaAssetMapper} 中显式 SQL 方法的语义在内存里维护行状态，
 * 使「换图 / 删物」路径可以在无 Postgres 的单元测试中断言真实台账结果
 * （例如「新图保持 ACTIVE、旧图变 DELETED」），而不只是断言调用次数。
 */
final class InMemoryMediaAssetLedger {

    private final Map<String, MediaAssetEntity> rows = new LinkedHashMap<>();
    private final MediaAssetMapper mapper;
    private long sequence;

    InMemoryMediaAssetLedger() {
        this.mapper = mock(MediaAssetMapper.class);
        when(mapper.findByObjectKey(anyString()))
                .thenAnswer(invocation -> copyOf(rows.get(invocation.getArgument(0, String.class))));
        when(mapper.insert(any(MediaAssetEntity.class))).thenAnswer(invocation -> {
            MediaAssetEntity stored = copyOf(invocation.getArgument(0, MediaAssetEntity.class));
            stored.setId(++sequence);
            rows.put(stored.getObjectKey(), stored);
            return 1;
        });
        when(mapper.selectList(any())).thenReturn(List.of());
        // 仅用于转正「已登记台账行」的按 id 更新；用例预置行状态与目标状态一致，保持不变
        when(mapper.update(isNull(), any())).thenReturn(1);
        when(mapper.markObjectDeleted(anyLong(), anyString(), any(Instant.class)))
                .thenAnswer(invocation -> softDeleteSingle(
                        invocation.getArgument(0, Long.class),
                        invocation.getArgument(1, String.class),
                        invocation.getArgument(2, Instant.class)));
        when(mapper.markItemMediaDeleted(anyLong(), anyLong(), any(Instant.class)))
                .thenAnswer(invocation -> softDeleteBoundToItem(
                        invocation.getArgument(0, Long.class),
                        invocation.getArgument(1, Long.class),
                        invocation.getArgument(2, Instant.class),
                        null));
        when(mapper.markItemMediaDeletedExcluding(anyLong(), anyLong(), anyString(), any(Instant.class)))
                .thenAnswer(invocation -> softDeleteBoundToItem(
                        invocation.getArgument(0, Long.class),
                        invocation.getArgument(1, Long.class),
                        invocation.getArgument(3, Instant.class),
                        invocation.getArgument(2, String.class)));
    }

    MediaAssetMapper mapper() {
        return mapper;
    }

    MediaAssetEntity seed(String objectKey, Long householdId, Long refItemId, String status) {
        MediaAssetEntity row = new MediaAssetEntity();
        row.setId(++sequence);
        row.setObjectKey(objectKey);
        row.setHouseholdId(householdId);
        row.setRefItemId(refItemId);
        row.setStatus(status);
        row.setCreatedAt(Instant.now());
        rows.put(objectKey, row);
        return row;
    }

    String status(String objectKey) {
        MediaAssetEntity row = rows.get(objectKey);
        return row == null ? null : row.getStatus();
    }

    Instant deletedAt(String objectKey) {
        MediaAssetEntity row = rows.get(objectKey);
        return row == null ? null : row.getDeletedAt();
    }

    Long refItemId(String objectKey) {
        MediaAssetEntity row = rows.get(objectKey);
        return row == null ? null : row.getRefItemId();
    }

    boolean contains(String objectKey) {
        return rows.containsKey(objectKey);
    }

    private int softDeleteSingle(Long householdId, String objectKey, Instant now) {
        MediaAssetEntity row = rows.get(objectKey);
        if (row == null
                || !householdId.equals(row.getHouseholdId())
                || MediaAssetDomainService.STATUS_DELETED.equals(row.getStatus())) {
            return 0;
        }
        row.setStatus(MediaAssetDomainService.STATUS_DELETED);
        row.setDeletedAt(now);
        return 1;
    }

    private int softDeleteBoundToItem(Long householdId, Long itemId, Instant now, String keepObjectKey) {
        int updated = 0;
        for (MediaAssetEntity row : rows.values()) {
            if (!householdId.equals(row.getHouseholdId())
                    || !itemId.equals(row.getRefItemId())
                    || MediaAssetDomainService.STATUS_DELETED.equals(row.getStatus())
                    || (keepObjectKey != null && keepObjectKey.equals(row.getObjectKey()))) {
                continue;
            }
            row.setStatus(MediaAssetDomainService.STATUS_DELETED);
            row.setDeletedAt(now);
            updated++;
        }
        return updated;
    }

    private static MediaAssetEntity copyOf(MediaAssetEntity source) {
        if (source == null) {
            return null;
        }
        MediaAssetEntity copy = new MediaAssetEntity();
        copy.setId(source.getId());
        copy.setObjectKey(source.getObjectKey());
        copy.setHouseholdId(source.getHouseholdId());
        copy.setRefItemId(source.getRefItemId());
        copy.setContentType(source.getContentType());
        copy.setContentLength(source.getContentLength());
        copy.setStatus(source.getStatus());
        copy.setCreatedAt(source.getCreatedAt());
        copy.setConfirmedAt(source.getConfirmedAt());
        copy.setDeletedAt(source.getDeletedAt());
        return copy;
    }
}
