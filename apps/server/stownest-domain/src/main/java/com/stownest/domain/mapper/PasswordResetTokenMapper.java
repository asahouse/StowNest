package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.PasswordResetTokenEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.Instant;

@Mapper
public interface PasswordResetTokenMapper extends BaseMapper<PasswordResetTokenEntity> {

    @Select("""
            SELECT id, user_id, scene, token_hash, expires_at, used_at, created_at
            FROM password_reset_tokens
            WHERE user_id = #{userId} AND scene = #{scene} AND used_at IS NULL
            ORDER BY id DESC
            LIMIT 1
            """)
    PasswordResetTokenEntity findLatestUnused(
            @Param("userId") Long userId,
            @Param("scene") String scene
    );

    /**
     * 单次消费：只有 used_at 仍为 NULL 的行才会被置位，重复调用返回 0（并发双消费保护）。
     */
    @Update("""
            UPDATE password_reset_tokens
            SET used_at = #{usedAt}
            WHERE id = #{id} AND used_at IS NULL
            """)
    int consume(@Param("id") Long id, @Param("usedAt") Instant usedAt);

    @Update("""
            UPDATE password_reset_tokens
            SET used_at = #{usedAt}
            WHERE user_id = #{userId} AND scene = #{scene} AND used_at IS NULL
            """)
    int consumeAllUnused(
            @Param("userId") Long userId,
            @Param("scene") String scene,
            @Param("usedAt") Instant usedAt
    );
}
