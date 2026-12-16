package com.stownest.domain.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.stownest.domain.entity.ItemEntity;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.time.LocalDate;
import java.util.List;

@Mapper
public interface ItemMapper extends BaseMapper<ItemEntity> {

    class HybridSearchRow {
        private Long id;
        private Long compartmentId;
        private String name;
        private String category;
        private LocalDate expireAt;
        private Boolean seasonal;
        private String roomName;
        private String furnitureName;

        public Long getId() { return id; }
        public void setId(Long id) { this.id = id; }
        public Long getCompartmentId() { return compartmentId; }
        public void setCompartmentId(Long compartmentId) { this.compartmentId = compartmentId; }
        public String getName() { return name; }
        public void setName(String name) { this.name = name; }
        public String getCategory() { return category; }
        public void setCategory(String category) { this.category = category; }
        public LocalDate getExpireAt() { return expireAt; }
        public void setExpireAt(LocalDate expireAt) { this.expireAt = expireAt; }
        public Boolean getSeasonal() { return seasonal; }
        public void setSeasonal(Boolean seasonal) { this.seasonal = seasonal; }
        public String getRoomName() { return roomName; }
        public void setRoomName(String roomName) { this.roomName = roomName; }
        public String getFurnitureName() { return furnitureName; }
        public void setFurnitureName(String furnitureName) { this.furnitureName = furnitureName; }
    }

    /**
     * 查询事务内开启 pgvector 0.8+ 迭代扫描，保障带 household_id 过滤条件下的 HNSW ANN 召回率。
     */
    @Update("SET LOCAL hnsw.iterative_scan = relaxed_order")
    void enableHnswIterativeScan();

    /**
     * 双路 CTE + RRF 融合 + 单次空间层级 JOIN 混合检索（4 参兼容委托）：
     * {@code viewerUserId == null} 时在 SQL 内强制 fail-closed，仅匹配 {@code visibility = 'HOUSEHOLD'} 柜。
     */
    default List<HybridSearchRow> hybridSearch(
            Long householdId,
            String query,
            String vectorLiteral,
            int limit
    ) {
        return hybridSearch(householdId, query, vectorLiteral, limit, null);
    }

    /**
     * 双路 CTE + RRF 融合 + 单次空间层级 JOIN 混合检索（5 参标准签名）：
     * - 顶部 visible_furnitures / visible_compartments 单点注入隐私谓词；
     * - kw_hits（LIMIT 30 前）与 idx_items_name_trgm / idx_items_category_trgm；
     * - vec_hits（LIMIT 30 前）走 idx_items_embedding_hnsw；
     * - 外层 JOIN 再次约束 visible_furnitures 防家具/房间名称泄漏；
     * - RRF: 1.0 / (60.0 + kw_rank) + 1.0 / (60.0 + vec_rank)。
     */
    @Select("""
            <script>
            WITH visible_furnitures AS (
                SELECT f.id
                FROM furnitures f
                WHERE f.household_id = #{householdId}
                  AND (
                    <choose>
                        <when test="viewerUserId != null">
                        <![CDATA[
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
                        ]]>
                        </when>
                        <otherwise>
                            f.visibility = 'HOUSEHOLD'
                        </otherwise>
                    </choose>
                  )
            ),
            visible_compartments AS (
                SELECT c.id
                FROM compartments c
                INNER JOIN visible_furnitures vf ON vf.id = c.furniture_id
                WHERE c.household_id = #{householdId}
            ),
            kw_hits AS (
            <![CDATA[
                SELECT i.id,
                       ROW_NUMBER() OVER (
                           ORDER BY
                             CASE
                               WHEN i.name ILIKE CONCAT('%', CAST(#{query} AS text), '%') THEN 0
                               WHEN i.category ILIKE CONCAT('%', CAST(#{query} AS text), '%') THEN 1
                               ELSE 2
                             END,
                             similarity(i.name, CAST(#{query} AS text)) DESC,
                             i.id DESC
                       ) AS kw_rank
                FROM items i
                WHERE i.household_id = #{householdId}
                  AND i.compartment_id IN (SELECT id FROM visible_compartments)
                  AND (
                    i.name ILIKE CONCAT('%', CAST(#{query} AS text), '%')
                    OR i.category ILIKE CONCAT('%', CAST(#{query} AS text), '%')
                    OR similarity(i.name, CAST(#{query} AS text)) > 0.15
                  )
                ORDER BY kw_rank
                LIMIT 30
            ]]>
            ),
            vec_hits AS (
                <choose>
                    <when test="vectorLiteral != null and vectorLiteral != ''">
                    <![CDATA[
                        SELECT v.id,
                               ROW_NUMBER() OVER (ORDER BY v.dist ASC, v.id DESC) AS vec_rank
                        FROM (
                            SELECT i.id,
                                   (i.embedding <=> CAST(#{vectorLiteral} AS vector)) AS dist
                            FROM items i
                            WHERE i.household_id = #{householdId}
                              AND i.embedding IS NOT NULL
                              AND i.compartment_id = ANY(ARRAY(SELECT id FROM visible_compartments))
                            ORDER BY i.embedding <=> CAST(#{vectorLiteral} AS vector)
                            LIMIT 30
                        ) v
                    ]]>
                    </when>
                    <otherwise>
                        SELECT NULL::bigint AS id, NULL::bigint AS vec_rank WHERE FALSE
                    </otherwise>
                </choose>
            ),
            rrf AS (
                SELECT COALESCE(k.id, v.id) AS item_id,
                       (COALESCE(1.0 / (60.0 + k.kw_rank), 0.0)
                        + COALESCE(1.0 / (60.0 + v.vec_rank), 0.0)) AS rrf_score
                FROM kw_hits k
                FULL OUTER JOIN vec_hits v ON k.id = v.id
            )
            SELECT i.id AS id,
                   i.compartment_id AS compartmentId,
                   i.name AS name,
                   i.category AS category,
                   i.expire_at AS expireAt,
                   i.seasonal AS seasonal,
                   r.name AS roomName,
                   f.short_name AS furnitureName
            FROM rrf
            INNER JOIN items i ON i.id = rrf.item_id AND i.household_id = #{householdId}
            INNER JOIN compartments c ON c.id = i.compartment_id AND c.household_id = #{householdId}
            INNER JOIN furnitures f ON f.id = c.furniture_id AND f.household_id = #{householdId}
            INNER JOIN visible_furnitures vf ON vf.id = f.id
            INNER JOIN rooms r ON r.id = f.room_id AND r.household_id = #{householdId}
            ORDER BY rrf.rrf_score DESC, i.id DESC
            LIMIT #{limit}
            </script>
            """)
    List<HybridSearchRow> hybridSearch(
            @Param("householdId") Long householdId,
            @Param("query") String query,
            @Param("vectorLiteral") String vectorLiteral,
            @Param("limit") int limit,
            @Param("viewerUserId") Long viewerUserId
    );

    @Update("""
            UPDATE items
            SET embedding = CAST(#{vectorLiteral} AS vector),
                embedding_model_version = #{modelVersion},
                updated_at = NOW()
            WHERE id = #{itemId} AND household_id = #{householdId}
            """)
    int updateEmbedding(
            @Param("itemId") Long itemId,
            @Param("householdId") Long householdId,
            @Param("vectorLiteral") String vectorLiteral,
            @Param("modelVersion") String modelVersion
    );

    @Select("""
            SELECT id, household_id, name, category
            FROM items
            WHERE embedding IS NULL
               OR embedding_model_version IS NULL
               OR embedding_model_version <> #{currentModelVersion}
            ORDER BY id ASC
            LIMIT #{limit}
            """)
    List<ItemEntity> findItemsNeedingEmbeddingBackfill(
            @Param("currentModelVersion") String currentModelVersion,
            @Param("limit") int limit
    );
}
