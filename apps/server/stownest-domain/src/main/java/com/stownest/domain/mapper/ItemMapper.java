package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.ItemEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

@Mapper
public interface ItemMapper extends BaseMapper<ItemEntity> {

    /**
     * 严格带 household_id 隔离的混合检索（关键词模糊匹配 + pgvector 余弦相似度）。
     */
    @Select("""
            SELECT id, household_id, compartment_id, name, category, icon, quantity,
                   expire_at, seasonal, photo_url, taken_by_user_id, taken_at, updated_by, version
            FROM items
            WHERE household_id = #{householdId}
              AND (
                name ILIKE CONCAT('%', CAST(#{query} AS text), '%')
                OR category ILIKE CONCAT('%', CAST(#{query} AS text), '%')
                OR (CAST(#{vectorLiteral} AS text) IS NOT NULL AND embedding IS NOT NULL)
              )
            ORDER BY
              CASE WHEN name ILIKE CONCAT('%', CAST(#{query} AS text), '%') THEN 0 ELSE 1 END,
              CASE WHEN CAST(#{vectorLiteral} AS text) IS NOT NULL AND embedding IS NOT NULL
                   THEN embedding <=> CAST(#{vectorLiteral} AS vector)
                   ELSE 1.0 END
            LIMIT #{limit}
            """)
    List<ItemEntity> hybridSearch(
            @Param("householdId") Long householdId,
            @Param("query") String query,
            @Param("vectorLiteral") String vectorLiteral,
            @Param("limit") int limit
    );

    @Update("""
            UPDATE items
            SET embedding = CAST(#{vectorLiteral} AS vector)
            WHERE id = #{itemId} AND household_id = #{householdId}
            """)
    int updateEmbedding(
            @Param("itemId") Long itemId,
            @Param("householdId") Long householdId,
            @Param("vectorLiteral") String vectorLiteral
    );
}
