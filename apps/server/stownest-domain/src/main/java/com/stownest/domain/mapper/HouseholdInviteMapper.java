package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.HouseholdInviteEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface HouseholdInviteMapper extends BaseMapper<HouseholdInviteEntity> {

    @Update("UPDATE household_invites SET used_count = used_count + 1 WHERE id = #{id} AND used_count < max_uses AND expires_at > NOW()")
    int incrementUsedCountIfAvailable(@Param("id") Long id);
}
