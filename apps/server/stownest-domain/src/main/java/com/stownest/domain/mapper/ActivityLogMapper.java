package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.ActivityLogEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface ActivityLogMapper extends BaseMapper<ActivityLogEntity> {

    /**
     * 运维倒查：按「审计发生时的屋企 id」检索指定动作的审计行。
     *
     * <p>解散屋企后 {@code household_id} 被外键置空，只有 {@code household_ref_id} 仍指向原屋企，
     * 因此这是 {@code household_dissolve} 行唯一的事后检索口径（走 idx_logs_household_ref）。
     * 刻意不挂 HTTP 端点：解散后既无 households 行也无 household_members 行可供
     * {@code @RequireHouseholdRole} 鉴权，任何端点都会退化为「任意枚举他人历史」。
     */
    @Select("""
            SELECT * FROM activity_logs
            WHERE household_ref_id = #{householdRefId}
              AND action_type = #{actionType}
            ORDER BY created_at DESC, id DESC
            """)
    List<ActivityLogEntity> selectByHouseholdRefIdAndAction(
            @Param("householdRefId") Long householdRefId,
            @Param("actionType") String actionType);
}
