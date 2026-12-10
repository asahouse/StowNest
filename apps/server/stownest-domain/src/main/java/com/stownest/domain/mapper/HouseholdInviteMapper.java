package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.HouseholdInviteEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

@Mapper
public interface HouseholdInviteMapper extends BaseMapper<HouseholdInviteEntity> {

    /**
     * 兑换邀请码时的行级排他锁：同一邀请码的并发兑换在此串行化，
     * 后到事务在锁释放后重读已提交的 used_count / revoked_at，避免超发。
     */
    @Select("SELECT * FROM household_invites WHERE invite_code = #{inviteCode} FOR UPDATE")
    HouseholdInviteEntity selectByCodeForUpdate(@Param("inviteCode") String inviteCode);

    @Update("UPDATE household_invites SET used_count = used_count + 1 "
            + "WHERE id = #{id} AND used_count < max_uses AND expires_at > NOW() AND revoked_at IS NULL")
    int incrementUsedCountIfAvailable(@Param("id") Long id);

    @Update("UPDATE household_invites SET revoked_at = NOW() WHERE id = #{id} AND revoked_at IS NULL")
    int revokeIfActive(@Param("id") Long id);
}
