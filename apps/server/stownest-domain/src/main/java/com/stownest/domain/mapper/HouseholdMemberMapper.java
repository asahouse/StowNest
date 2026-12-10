package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.HouseholdMemberEntity;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

@Mapper
public interface HouseholdMemberMapper extends BaseMapper<HouseholdMemberEntity> {

    @Select("SELECT role FROM household_members WHERE household_id = #{householdId} AND user_id = #{userId} LIMIT 1")
    String findRole(@Param("householdId") Long householdId, @Param("userId") Long userId);

    @Select("SELECT * FROM household_members WHERE household_id = #{householdId} AND user_id = #{userId} FOR UPDATE")
    HouseholdMemberEntity selectMemberForUpdate(
            @Param("householdId") Long householdId,
            @Param("userId") Long userId
    );

    @Select("SELECT COUNT(*) FROM household_members WHERE household_id = #{householdId} AND role = #{role}")
    int countByRole(@Param("householdId") Long householdId, @Param("role") String role);

    @Delete("DELETE FROM household_members WHERE household_id = #{householdId} AND user_id = #{userId}")
    int deleteMember(@Param("householdId") Long householdId, @Param("userId") Long userId);
}
