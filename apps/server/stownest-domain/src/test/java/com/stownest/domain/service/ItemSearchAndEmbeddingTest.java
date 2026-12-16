package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.domain.config.AsyncExecutionConfig;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.event.ItemEmbeddingRequestedEvent;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.ItemMapper.HybridSearchRow;
import com.stownest.domain.mapper.RoomMapper;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.scheduling.annotation.Async;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.transaction.support.SimpleTransactionStatus;

import java.lang.reflect.Method;
import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

class ItemSearchAndEmbeddingTest {

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
    }

    @Test
    void hybridSearchSqlUsesDualCteRrfIterativeScanAndSingleSqlJoins() throws NoSuchMethodException {
        Method hybridSearch = ItemMapper.class.getMethod(
                "hybridSearch", Long.class, String.class, String.class, int.class, Long.class);
        Select selectAnn = hybridSearch.getAnnotation(Select.class);
        assertThat(selectAnn).isNotNull();
        String sql = String.join("\n", selectAnn.value());

        assertThat(sql)
                .contains("WITH visible_furnitures AS")
                .contains("visible_compartments AS")
                .contains("ANY(ARRAY(SELECT id FROM visible_compartments))")
                .contains("kw_hits AS")
                .contains("vec_hits AS")
                .contains("1.0 / (60.0 + k.kw_rank)")
                .contains("1.0 / (60.0 + v.vec_rank)")
                .contains("embedding <=> CAST(#{vectorLiteral} AS vector)")
                .contains("INNER JOIN compartments")
                .contains("INNER JOIN furnitures")
                .contains("INNER JOIN visible_furnitures")
                .contains("INNER JOIN rooms")
                .contains("furniture_shared_members")
                .contains("f.visibility = 'HOUSEHOLD'");

        Method compatHybridSearch = ItemMapper.class.getMethod(
                "hybridSearch", Long.class, String.class, String.class, int.class);
        assertThat(compatHybridSearch.isDefault()).isTrue();
        assertThat(compatHybridSearch.getAnnotation(Select.class)).isNull();

        ItemMapper mapperProxy = mock(ItemMapper.class);
        doCallRealMethod().when(mapperProxy).hybridSearch(1001L, "布洛芬", null, 10);
        mapperProxy.hybridSearch(1001L, "布洛芬", null, 10);
        verify(mapperProxy).hybridSearch(1001L, "布洛芬", null, 10, null);
    }

    @Test
    void searchItemsWithViewerUserIdForwardsToFiveArgHybridSearch() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        FurnitureMapper furnitureMapper = mock(FurnitureMapper.class);
        RoomMapper roomMapper = mock(RoomMapper.class);
        EmbeddingPort embeddingPort = mock(EmbeddingPort.class);
        when(embeddingPort.embedText(1001L, "感冒药"))
                .thenReturn(new EmbeddingResult("mock-embedding", 2, new float[]{0.1f, 0.9f}));

        HybridSearchRow row = new HybridSearchRow();
        row.setId(1L);
        row.setCompartmentId(10003L);
        row.setName("布洛芬缓释胶囊");
        row.setCategory("药品");
        row.setSeasonal(false);
        row.setRoomName("主卧");
        row.setFurnitureName("药箱抽屉");
        when(itemMapper.hybridSearch(1001L, "感冒药", "[0.1,0.9]", 20, 3L)).thenReturn(List.of(row));

        ItemDomainService service = new ItemDomainService(
                itemMapper,
                compartmentMapper,
                furnitureMapper,
                roomMapper,
                mock(HouseholdMemberMapper.class),
                mock(ActivityLogMapper.class),
                mock(SpaceDomainService.class),
                embeddingPort
        );

        List<ItemDomainService.SearchHitDto> hits = service.searchItems(1001L, " 感冒药 ", 3L);
        assertThat(hits).hasSize(1);
        verify(itemMapper).enableHnswIterativeScan();
        verify(itemMapper).hybridSearch(1001L, "感冒药", "[0.1,0.9]", 20, 3L);
        verifyNoInteractions(compartmentMapper, furnitureMapper, roomMapper);
    }

    @Test
    void searchItemsRunsHnswIterativeScanInsideTxWithoutLoadingFullSpaceTables() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        FurnitureMapper furnitureMapper = mock(FurnitureMapper.class);
        RoomMapper roomMapper = mock(RoomMapper.class);
        EmbeddingPort embeddingPort = mock(EmbeddingPort.class);
        when(embeddingPort.embedText(1001L, "感冒药"))
                .thenReturn(new EmbeddingResult("mock-embedding", 2, new float[]{0.1f, 0.9f}));

        HybridSearchRow row = new HybridSearchRow();
        row.setId(1L);
        row.setCompartmentId(10003L);
        row.setName("布洛芬缓释胶囊");
        row.setCategory("药品");
        row.setExpireAt(LocalDate.of(2026, 12, 23));
        row.setSeasonal(false);
        row.setRoomName("主卧");
        row.setFurnitureName("药箱抽屉");
        when(itemMapper.hybridSearch(1001L, "感冒药", "[0.1,0.9]", 20)).thenReturn(List.of(row));

        AtomicInteger txBegan = new AtomicInteger(0);
        PlatformTransactionManager txManager = new PlatformTransactionManager() {
            @Override
            public TransactionStatus getTransaction(TransactionDefinition definition) {
                assertThat(definition.isReadOnly()).isTrue();
                txBegan.incrementAndGet();
                return new SimpleTransactionStatus();
            }

            @Override
            public void commit(TransactionStatus status) {
            }

            @Override
            public void rollback(TransactionStatus status) {
            }
        };

        ItemDomainService service = new ItemDomainService(
                itemMapper,
                compartmentMapper,
                furnitureMapper,
                roomMapper,
                mock(HouseholdMemberMapper.class),
                mock(ActivityLogMapper.class),
                mock(SpaceDomainService.class),
                embeddingPort,
                null,
                txManager
        );

        List<ItemDomainService.SearchHitDto> hits = service.searchItems(1001L, " 感冒药 ");
        assertThat(txBegan.get()).isEqualTo(1);
        assertThat(hits).hasSize(1);
        assertThat(hits.getFirst().roomName()).isEqualTo("主卧");
        assertThat(hits.getFirst().furnitureName()).isEqualTo("药箱抽屉");

        verify(itemMapper).enableHnswIterativeScan();
        verify(itemMapper).hybridSearch(1001L, "感冒药", "[0.1,0.9]", 20);
        // 严禁再全量拉取 compartments / furnitures / rooms 三张表进 Java 内存
        verifyNoInteractions(compartmentMapper, furnitureMapper, roomMapper);

        // EmbeddingPort 异常时自动降级为关键词检索（vectorLiteral = null）
        when(embeddingPort.embedText(1001L, "创可贴")).thenThrow(new RuntimeException("AI timeout"));
        when(itemMapper.hybridSearch(1001L, "创可贴", null, 20)).thenReturn(List.of());
        assertThat(service.searchItems(1001L, "创可贴")).isEmpty();
        verify(itemMapper).hybridSearch(1001L, "创可贴", null, 20);
    }

    @Test
    void createItemPublishesEventInsteadOfCallingEmbeddingInsideTransaction() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        CompartmentMapper compartmentMapper = mock(CompartmentMapper.class);
        FurnitureMapper furnitureMapper = mock(FurnitureMapper.class);
        RoomMapper roomMapper = mock(RoomMapper.class);
        HouseholdMemberMapper householdMemberMapper = mock(HouseholdMemberMapper.class);
        ActivityLogMapper activityLogMapper = mock(ActivityLogMapper.class);
        SpaceDomainService spaceDomainService = mock(SpaceDomainService.class);
        EmbeddingPort embeddingPort = mock(EmbeddingPort.class);
        ApplicationEventPublisher publisher = mock(ApplicationEventPublisher.class);

        CompartmentEntity comp = new CompartmentEntity();
        comp.setId(10003L);
        comp.setHouseholdId(1001L);
        comp.setFurnitureId(1002L);
        comp.setName("上层常备药格");
        when(compartmentMapper.selectById(10003L)).thenReturn(comp);
        when(furnitureMapper.selectById(1002L)).thenReturn(new FurnitureEntity());
        when(roomMapper.selectById(any())).thenReturn(new RoomEntity());
        when(householdMemberMapper.selectList(any())).thenReturn(List.of());
        when(spaceDomainService.bumpSnapshotVersion(1001L)).thenReturn(15);

        doAnswer(inv -> {
            ItemEntity entity = inv.getArgument(0);
            entity.setId(99L);
            return 1;
        }).when(itemMapper).insert(any(ItemEntity.class));

        ItemDomainService service = new ItemDomainService(
                itemMapper,
                compartmentMapper,
                furnitureMapper,
                roomMapper,
                householdMemberMapper,
                activityLogMapper,
                spaceDomainService,
                embeddingPort,
                publisher,
                null
        );

        ItemDomainService.MutationResult result = service.createItem(
                1001L, 1L, 10003L, "日式退烧贴", "药品", 28, null, false
        );

        assertThat(result.item().id()).isEqualTo("99");
        assertThat(result.snapshotVersion()).isEqualTo(15);
        verifyNoInteractions(embeddingPort);
        verify(itemMapper, never()).updateEmbedding(any(), any(), any(), any());

        ArgumentCaptor<ItemEmbeddingRequestedEvent> eventCaptor =
                ArgumentCaptor.forClass(ItemEmbeddingRequestedEvent.class);
        verify(publisher).publishEvent(eventCaptor.capture());
        assertThat(eventCaptor.getValue().householdId()).isEqualTo(1001L);
        assertThat(eventCaptor.getValue().itemId()).isEqualTo(99L);
        assertThat(eventCaptor.getValue().textForEmbedding()).contains("日式退烧贴").contains("药品");
    }

    @Test
    void asyncListenerUsesAfterCommitVirtualThreadsAndUpdatesEmbeddingVersion() throws NoSuchMethodException {
        Method method = ItemEmbeddingAsyncListener.class.getMethod(
                "onItemEmbeddingRequested", ItemEmbeddingRequestedEvent.class);
        TransactionalEventListener txListener = method.getAnnotation(TransactionalEventListener.class);
        Async asyncAnn = method.getAnnotation(Async.class);
        assertThat(txListener).isNotNull();
        assertThat(txListener.phase()).isEqualTo(TransactionPhase.AFTER_COMMIT);
        assertThat(asyncAnn).isNotNull();
        assertThat(asyncAnn.value()).isEqualTo(AsyncExecutionConfig.VIRTUAL_TASK_EXECUTOR);

        EmbeddingPort embeddingPort = mock(EmbeddingPort.class);
        when(embeddingPort.modelVersion()).thenReturn("mock-embedding-v1-1024");
        when(embeddingPort.embedText(1001L, "日式退烧贴 药品"))
                .thenReturn(new EmbeddingResult("mock-embedding", 2, new float[]{0.25f, -0.5f}));
        ItemMapper itemMapper = mock(ItemMapper.class);
        when(itemMapper.updateEmbedding(99L, 1001L, "[0.25,-0.5]", "mock-embedding-v1-1024")).thenReturn(1);

        ItemEmbeddingAsyncListener listener = new ItemEmbeddingAsyncListener(embeddingPort, itemMapper);
        listener.onItemEmbeddingRequested(new ItemEmbeddingRequestedEvent(1001L, 99L, "日式退烧贴 药品"));

        verify(itemMapper).updateEmbedding(99L, 1001L, "[0.25,-0.5]", "mock-embedding-v1-1024");
    }

    @Test
    void backfillJobRespectsRedisDistributedLockAndBatchCapOf50() {
        ItemMapper itemMapper = mock(ItemMapper.class);
        EmbeddingPort embeddingPort = mock(EmbeddingPort.class);
        when(embeddingPort.modelVersion()).thenReturn("mock-embedding-v1-1024");
        when(embeddingPort.embedText(any(), anyString()))
                .thenReturn(new EmbeddingResult("mock-embedding", 2, new float[]{0.3f, 0.7f}));

        StringRedisTemplate redisTemplate = mock(StringRedisTemplate.class);
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> valueOps = mock(ValueOperations.class);
        when(redisTemplate.opsForValue()).thenReturn(valueOps);

        // 1. 抢锁失败（其他节点正在回填）-> 跳过查询与写入
        when(valueOps.setIfAbsent(eq(ItemEmbeddingBackfillJob.LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(false);
        ItemEmbeddingBackfillJob job = new ItemEmbeddingBackfillJob(
                itemMapper, embeddingPort, redisTemplate, true, 120, 300);
        assertThat(job.backfillMissingEmbeddings()).isZero();
        verifyNoInteractions(itemMapper);

        // 2. 抢锁成功 -> 批量上限强制压在 50 以内，执行回填后释放分布式锁
        when(valueOps.setIfAbsent(eq(ItemEmbeddingBackfillJob.LOCK_KEY), anyString(), any(Duration.class)))
                .thenReturn(true);
        ItemEntity item = new ItemEntity();
        item.setId(1L);
        item.setHouseholdId(1001L);
        item.setName("布洛芬缓释胶囊");
        item.setCategory("药品");
        when(itemMapper.findItemsNeedingEmbeddingBackfill("mock-embedding-v1-1024", 50))
                .thenReturn(List.of(item));
        when(itemMapper.updateEmbedding(1L, 1001L, "[0.3,0.7]", "mock-embedding-v1-1024"))
                .thenReturn(1);

        int count = job.backfillMissingEmbeddings();
        assertThat(count).isEqualTo(1);
        verify(itemMapper).findItemsNeedingEmbeddingBackfill(eq("mock-embedding-v1-1024"), eq(50));
        verify(itemMapper).updateEmbedding(1L, 1001L, "[0.3,0.7]", "mock-embedding-v1-1024");
        verify(redisTemplate).execute(any(RedisScript.class), anyList(), anyString());
    }
}
