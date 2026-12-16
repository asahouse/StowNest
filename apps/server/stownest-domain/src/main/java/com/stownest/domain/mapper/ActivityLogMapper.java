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

    /**
     * 成员活动流查询（合并 V7 解散排除与 V10 单柜可见性谓词，并下推到 LIMIT 之前）：
     * - V7：household_id IS NOT NULL（解散后置空，不带出已解散屋企审计）且排除 household_dissolve 行（普通成员不可见）；
     * - V10：furniture_id IS NULL（屋企级/历史行）或关联家具满足同一单点可见性谓词，防止高频受限柜操作挤出共享动态。
     */
    @Select("""
            <script>
            SELECT l.*
            FROM activity_logs l
            WHERE l.household_id IS NOT NULL
              AND l.household_id = #{householdId}
              AND l.action_type &lt;&gt; #{dissolveAction}
              AND (
                  l.furniture_id IS NULL
                  OR EXISTS (
                      SELECT 1
                      FROM furnitures f
                      WHERE f.id = l.furniture_id
                        AND f.household_id = #{householdId}
                        AND (
                            <choose>
                                <when test="viewerUserId != null">
                                EXISTS (
                                    SELECT 1
                                    FROM household_members hm
                                    WHERE hm.household_id = f.household_id
                                      AND hm.user_id = #{viewerUserId}
                                      AND (
                                          f.visibility = 'HOUSEHOLD'
                                          OR hm.role IN ('OWNER', 'ADMIN')
                                          OR f.created_by = #{viewerUserId}
                                          OR EXISTS (
                                              SELECT 1
                                              FROM furniture_shared_members fsm
                                              WHERE fsm.household_id = f.household_id
                                                AND fsm.furniture_id = f.id
                                                AND fsm.user_id = #{viewerUserId}
                                          )
                                      )
                                )
                                </when>
                                <otherwise>
                                    f.visibility = 'HOUSEHOLD'
                                </otherwise>
                            </choose>
                        )
                  )
              )
            ORDER BY l.created_at DESC, l.id DESC
            LIMIT #{limit}
            </script>
            """)
    List<ActivityLogEntity> selectVisibleRecentLogs(
            @Param("householdId") Long householdId,
            @Param("viewerUserId") Long viewerUserId,
            @Param("dissolveAction") String dissolveAction,
            @Param("limit") int limit);
}
