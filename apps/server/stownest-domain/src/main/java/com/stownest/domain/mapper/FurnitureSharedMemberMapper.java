package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.FurnitureSharedMemberEntity;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

@Mapper
public interface FurnitureSharedMemberMapper extends BaseMapper<FurnitureSharedMemberEntity> {

    @Select("""
            SELECT user_id
            FROM furniture_shared_members
            WHERE household_id = #{householdId}
              AND furniture_id = #{furnitureId}
            ORDER BY user_id ASC
            """)
    List<Long> findSharedUserIds(
            @Param("householdId") Long householdId,
            @Param("furnitureId") Long furnitureId
    );

    @Select("""
            SELECT furniture_id
            FROM furniture_shared_members
            WHERE household_id = #{householdId}
              AND user_id = #{userId}
            """)
    List<Long> findSharedFurnitureIdsByUser(
            @Param("householdId") Long householdId,
            @Param("userId") Long userId
    );

    @Select("""
            SELECT *
            FROM furniture_shared_members
            WHERE household_id = #{householdId}
            ORDER BY furniture_id ASC, user_id ASC
            """)
    List<FurnitureSharedMemberEntity> findByHouseholdId(@Param("householdId") Long householdId);

    @Select("""
            SELECT EXISTS(
                SELECT 1
                FROM furniture_shared_members
                WHERE household_id = #{householdId}
                  AND furniture_id = #{furnitureId}
                  AND user_id = #{userId}
            )
            """)
    boolean isSharedWithUser(
            @Param("householdId") Long householdId,
            @Param("furnitureId") Long furnitureId,
            @Param("userId") Long userId
    );

    @Delete("""
            DELETE FROM furniture_shared_members
            WHERE household_id = #{householdId}
              AND furniture_id = #{furnitureId}
            """)
    int deleteByFurniture(
            @Param("householdId") Long householdId,
            @Param("furnitureId") Long furnitureId
    );

    @Delete("""
            DELETE FROM furniture_shared_members
            WHERE household_id = #{householdId}
              AND user_id = #{userId}
            """)
    int deleteByHouseholdAndUser(
            @Param("householdId") Long householdId,
            @Param("userId") Long userId
    );

    @Insert("""
            INSERT INTO furniture_shared_members (furniture_id, household_id, user_id)
            VALUES (#{furnitureId}, #{householdId}, #{userId})
            ON CONFLICT (furniture_id, user_id) DO NOTHING
            """)
    int insertIgnore(
            @Param("furnitureId") Long furnitureId,
            @Param("householdId") Long householdId,
            @Param("userId") Long userId
    );
}
