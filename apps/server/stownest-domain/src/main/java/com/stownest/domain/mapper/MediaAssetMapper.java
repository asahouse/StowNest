package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.MediaAssetEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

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
}
