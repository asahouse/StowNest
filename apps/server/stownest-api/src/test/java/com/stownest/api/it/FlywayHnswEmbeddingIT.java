package com.stownest.api.it;

import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.service.ItemEmbeddingBackfillJob;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Flyway V1~V4 迁移 + pgvector HNSW + RRF 混合检索 + Embedding 异步回填/幂等补偿集成测试。
 * 全部跑在真 PostgreSQL 17 + pgvector 容器上，验证的是生产 SQL 本身，而非 Mock。
 */
class FlywayHnswEmbeddingIT extends AbstractStownestIT {

    private static final String MODEL_VERSION = "mock-embedding-v1-1024";

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ItemMapper itemMapper;

    @Autowired
    private ItemEmbeddingBackfillJob backfillJob;

    @Autowired
    private PlatformTransactionManager transactionManager;

    @Test
    @DisplayName("Flyway V1→V4 全部成功应用，HNSW/缺失向量/媒体台账索引就绪")
    void flywayV1ToV4AppliedAndArchIndexesReady() {
        List<Map<String, Object>> history = jdbc.queryForList(
                "SELECT version, success, checksum FROM flyway_schema_history ORDER BY installed_rank");
        assertThat(history).hasSizeGreaterThanOrEqualTo(4);
        assertThat(history.stream().map(row -> String.valueOf(row.get("version"))).toList())
                .startsWith("1", "2", "3", "4")
                .doesNotContain("null");
        assertThat(history).allSatisfy(row -> assertThat(row.get("success")).isEqualTo(Boolean.TRUE));

        String hnswDdl = jdbc.queryForObject(
                "SELECT indexdef FROM pg_indexes WHERE indexname = 'idx_items_embedding_hnsw'", String.class);
        assertThat(hnswDdl)
                .containsIgnoringCase("using hnsw")
                .contains("vector_cosine_ops")
                .contains("m='16'")
                .contains("ef_construction='64'");

        assertThat(indexNames("items")).contains(
                "idx_items_missing_embedding",
                "idx_items_embedding_version",
                "idx_items_household_comp",
                "idx_items_household_expire",
                "idx_items_household_taken",
                "idx_items_household_seasonal",
                "idx_items_category_trgm");

        assertThat(indexNames("media_assets")).contains(
                "idx_media_assets_household_status",
                "idx_media_assets_ref_item",
                "idx_media_assets_tmp_gc",
                "idx_media_assets_deleted_gc");

        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM information_schema.table_constraints "
                        + "WHERE table_name = 'media_assets' AND constraint_type = 'CHECK'", Integer.class))
                .isPositive();

        // items 真实 schema 无 status 列：V4 复合索引必须按真实列（taken_by_user_id / seasonal / expire_at）对齐
        List<String> itemColumns = jdbc.queryForList(
                "SELECT column_name FROM information_schema.columns WHERE table_name = 'items'", String.class);
        assertThat(itemColumns).contains("taken_by_user_id", "seasonal", "expire_at", "embedding").doesNotContain("status");
    }

    @Test
    @DisplayName("hybridSearch RRF 双路召回：关键词命中置顶，向量召回补充，且严格限定单屋企")
    void hybridSearchFusesKeywordAndVectorHits() {
        String vectorLiteral = jdbc.queryForObject(
                "SELECT embedding::text FROM items WHERE id = 1", String.class);
        assertThat(vectorLiteral).isNotBlank();

        List<ItemMapper.HybridSearchRow> rows = itemMapper.hybridSearch(1001L, "布洛芬", vectorLiteral, 10);

        assertThat(rows).isNotEmpty();
        assertThat(rows.getFirst().getName()).contains("布洛芬");
        assertThat(rows).allSatisfy(row -> assertThat(row.getRoomName()).isNotBlank());
        assertThat(rows.stream().map(ItemMapper.HybridSearchRow::getId)).doesNotHaveDuplicates();

        // 屋企隔离：1001 的检索结果不得包含 1002 的物品
        List<Long> household1002Items = jdbc.queryForList(
                "SELECT id FROM items WHERE household_id = 1002", Long.class);
        assertThat(rows.stream().map(ItemMapper.HybridSearchRow::getId).toList())
                .doesNotContainAnyElementsOf(household1002Items);

        // 纯关键词（向量为空）也必须可召回
        List<ItemMapper.HybridSearchRow> keywordOnly = itemMapper.hybridSearch(1001L, "布洛芬", null, 5);
        assertThat(keywordOnly).isNotEmpty();
        assertThat(keywordOnly.getFirst().getName()).contains("布洛芬");
    }

    @Test
    @DisplayName("SET LOCAL hnsw.iterative_scan = relaxed_order 在同一事务内生效（生产 Mapper 语句）")
    void hnswIterativeScanRelaxedOrderIsAppliedInsideTransaction() {
        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        String mode = tx.execute(status -> {
            itemMapper.enableHnswIterativeScan();
            return jdbc.queryForObject("SHOW hnsw.iterative_scan", String.class);
        });
        assertThat(mode).isEqualTo("relaxed_order");

        String afterCommit = jdbc.queryForObject("SHOW hnsw.iterative_scan", String.class);
        assertThat(afterCommit)
                .as("SET LOCAL 作用域随事务结束回退为默认值")
                .isEqualTo("strict_order");
    }

    @Test
    @DisplayName("向量 ANN 检索命中 HNSW 索引（EXPLAIN 证明走索引而非 seq scan）")
    void annQueryPlanUsesHnswIndex() {
        seedVectorCorpus(320);

        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        List<String> plan = tx.execute(status -> {
            jdbc.execute("SET LOCAL enable_seqscan = off");
            jdbc.execute("SET LOCAL hnsw.iterative_scan = relaxed_order");
            return jdbc.queryForList(
                    "EXPLAIN SELECT i.id FROM items i WHERE i.embedding IS NOT NULL "
                            + "ORDER BY i.embedding <=> (SELECT embedding FROM items WHERE id = 1) LIMIT 20",
                    String.class);
        });
        String flattened = String.join("\n", plan);
        assertThat(flattened).contains("idx_items_embedding_hnsw");
    }

    @Test
    @DisplayName("带 viewerUserId 单点可见性 CTE 的向量 ANN 检索仍命中 HNSW 索引（EXPLAIN 证明不退化为顺序扫描）")
    void annQueryPlanWithViewerVisibilityUsesHnswIndex() {
        seedVectorCorpus(320);

        TransactionTemplate tx = new TransactionTemplate(transactionManager);
        List<String> plan = tx.execute(status -> {
            jdbc.execute("SET LOCAL enable_seqscan = off");
            itemMapper.enableHnswIterativeScan();
            return jdbc.queryForList(
                    """
                    EXPLAIN
                    WITH visible_furnitures AS (
                        SELECT f.id
                        FROM furnitures f
                        WHERE f.household_id = 1001
                          AND EXISTS (
                              SELECT 1
                              FROM household_members hm
                              WHERE hm.household_id = f.household_id
                                AND hm.user_id = 3
                                AND (
                                    f.visibility = 'HOUSEHOLD'
                                    OR hm.role IN ('OWNER', 'ADMIN')
                                    OR f.created_by = 3
                                    OR EXISTS (
                                        SELECT 1
                                        FROM furniture_shared_members fsm
                                        WHERE fsm.household_id = f.household_id
                                          AND fsm.furniture_id = f.id
                                          AND fsm.user_id = 3
                                    )
                                )
                          )
                    ),
                    visible_compartments AS (
                        SELECT c.id
                        FROM compartments c
                        INNER JOIN visible_furnitures vf ON vf.id = c.furniture_id
                        WHERE c.household_id = 1001
                    )
                    SELECT v.id,
                           ROW_NUMBER() OVER (ORDER BY v.dist ASC, v.id DESC) AS vec_rank
                    FROM (
                        SELECT i.id,
                               (i.embedding <=> (SELECT embedding FROM items WHERE id = 1)) AS dist
                        FROM items i
                        WHERE i.household_id = 1001
                          AND i.embedding IS NOT NULL
                          AND i.compartment_id = ANY(ARRAY(SELECT id FROM visible_compartments))
                        ORDER BY i.embedding <=> (SELECT embedding FROM items WHERE id = 1)
                        LIMIT 30
                    ) v
                    """,
                    String.class);
        });
        String flattened = String.join("\n", plan);
        assertThat(flattened).contains("idx_items_embedding_hnsw");
    }

    @Test
    @DisplayName("Embedding 补偿回填幂等：首次补齐缺失向量，二次运行 0 写入且不产生重复行")
    void embeddingBackfillJobIsIdempotent() {
        jdbc.update("""
                UPDATE items SET embedding = NULL, embedding_model_version = NULL
                WHERE id IN (SELECT id FROM items WHERE household_id = 1001 ORDER BY id LIMIT 2)
                """);
        int pendingBefore = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE embedding IS NULL OR embedding_model_version IS NULL",
                Integer.class);
        assertThat(pendingBefore).isGreaterThanOrEqualTo(2);
        long rowsBefore = jdbc.queryForObject("SELECT count(*) FROM items", Long.class);

        int firstRun = backfillJob.backfillMissingEmbeddings();
        assertThat(firstRun).isPositive();

        int secondRun = backfillJob.backfillMissingEmbeddings();
        assertThat(secondRun)
                .as("第二次运行无可补偿数据，必须为 0（幂等、不重复写入）")
                .isZero();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM items", Long.class))
                .as("回填只做 UPDATE，不得新增行")
                .isEqualTo(rowsBefore);
        assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE household_id = 1001 AND embedding_model_version = ?",
                Integer.class, MODEL_VERSION))
                .isEqualTo(jdbc.queryForObject(
                        "SELECT count(*) FROM items WHERE household_id = 1001", Integer.class));
    }

    private List<String> indexNames(String table) {
        return jdbc.queryForList(
                "SELECT indexname FROM pg_indexes WHERE tablename = ?", String.class, table);
    }

    /**
     * 插入一批带真实 1024 维向量的物品，让查询规划器有足够样本进入 ANN 路径。
     */
    private void seedVectorCorpus(int size) {
        Integer existing = jdbc.queryForObject(
                "SELECT count(*) FROM items WHERE household_id = 1001 AND name LIKE 'QA-ANN-%'", Integer.class);
        if (existing != null && existing >= size) {
            return;
        }
        for (int i = 0; i < size; i++) {
            jdbc.update("""
                    INSERT INTO items (household_id, compartment_id, name, category, updated_by, embedding, embedding_model_version)
                    VALUES (1001, 10003, ?, '日用', 1,
                            (SELECT array_agg(sin((? + 1) * g * 0.017))::real[] FROM generate_series(1, 1024) g),
                            ?)
                    """, "QA-ANN-" + i, i, MODEL_VERSION);
        }
        jdbc.execute("ANALYZE items");
    }
}
