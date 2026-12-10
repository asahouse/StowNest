package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.MediaAssetEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;
import java.util.List;

@Mapper
public interface MediaAssetMapper extends BaseMapper<MediaAssetEntity> {

    @Select("""
            SELECT id, object_key, household_id, ref_item_id, content_type, content_length,
                   status, created_at, confirmed_at, deleted_at
            FROM media_assets
            WHERE object_key = #{objectKey}
            LIMIT 1
            """)
    MediaAssetEntity findByObjectKey(@Param("objectKey") String objectKey);

    @Select("""
            SELECT id, object_key, household_id, ref_item_id, content_type, content_length,
                   status, created_at, confirmed_at, deleted_at
            FROM media_assets
            WHERE status = 'TMP'
              AND created_at < #{cutoff}
            ORDER BY created_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<MediaAssetEntity> findExpiredTmpAssets(
            @Param("cutoff") Instant cutoff,
            @Param("limit") int limit
    );

    @Select("""
            SELECT id, object_key, household_id, ref_item_id, content_type, content_length,
                   status, created_at, confirmed_at, deleted_at
            FROM media_assets
            WHERE status = 'DELETED'
              AND deleted_at IS NOT NULL
              AND deleted_at < #{cutoff}
            ORDER BY deleted_at ASC, id ASC
            LIMIT #{limit}
            """)
    List<MediaAssetEntity> findExpiredDeletedAssets(
            @Param("cutoff") Instant cutoff,
            @Param("limit") int limit
    );

    /**
     * 换图路径：只淘汰指定 object_key 的单行台账，绝不波及其它行
     * （尤其不能扫到同一物品刚转正的新图，否则新图会被误标 DELETED 并被 72h GC 物理删除）。
     */
    @Update("""
            UPDATE media_assets
            SET status = 'DELETED', deleted_at = #{deletedAt}
            WHERE household_id = #{householdId}
              AND object_key = #{objectKey}
              AND status <> 'DELETED'
            """)
    int markObjectDeleted(
            @Param("householdId") Long householdId,
            @Param("objectKey") String objectKey,
            @Param("deletedAt") Instant deletedAt
    );

    /**
     * 删物路径：该物品绑定的全部非 DELETED 台账行一并置 DELETED。
     */
    @Update("""
            UPDATE media_assets
            SET status = 'DELETED', deleted_at = #{deletedAt}
            WHERE household_id = #{householdId}
              AND ref_item_id = #{itemId}
              AND status <> 'DELETED'
            """)
    int markItemMediaDeleted(
            @Param("householdId") Long householdId,
            @Param("itemId") Long itemId,
            @Param("deletedAt") Instant deletedAt
    );

    /**
     * 换图收尾：淘汰该物品除 {@code keepObjectKey}（当前已转正的新图）之外的活跃绑定媒体。
     */
    @Update("""
            UPDATE media_assets
            SET status = 'DELETED', deleted_at = #{deletedAt}
            WHERE household_id = #{householdId}
              AND ref_item_id = #{itemId}
              AND object_key <> #{keepObjectKey}
              AND status <> 'DELETED'
            """)
    int markItemMediaDeletedExcluding(
            @Param("householdId") Long householdId,
            @Param("itemId") Long itemId,
            @Param("keepObjectKey") String keepObjectKey,
            @Param("deletedAt") Instant deletedAt
    );
}
