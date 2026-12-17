package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.HouseholdEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface HouseholdMapper extends BaseMapper<HouseholdEntity> {

    @Select("UPDATE households SET snapshot_version = snapshot_version + 1, updated_at = NOW() WHERE id = #{householdId} RETURNING snapshot_version")
    Integer incrementAndGetSnapshotVersion(@Param("householdId") Long householdId);

    @Select("""
            UPDATE households
            SET snapshot_version = snapshot_version + 1, updated_at = NOW()
            WHERE id = #{householdId} AND snapshot_version = #{expectedVersion}
            RETURNING snapshot_version
            """)
    Integer incrementAndGetSnapshotVersionIfMatches(
            @Param("householdId") Long householdId,
            @Param("expectedVersion") int expectedVersion
    );

    @Update("UPDATE households SET owner_user_id = #{ownerUserId}, updated_at = NOW() WHERE id = #{householdId}")
    int updateOwnerUserId(@Param("householdId") Long householdId, @Param("ownerUserId") Long ownerUserId);
}
