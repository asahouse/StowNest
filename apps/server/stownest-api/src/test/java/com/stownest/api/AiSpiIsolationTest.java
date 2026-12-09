package com.stownest.api;

import com.stownest.ai.agentscope.adapter.MockEmbeddingAdapter;
import com.stownest.ai.agentscope.adapter.MockStewardAgentAdapter;
import com.stownest.ai.agentscope.adapter.MockVisionScanAdapter;
import com.stownest.ai.spi.AiContracts.EmbeddingResult;
import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.AiContracts.StewardPlanEvent;
import com.stownest.ai.spi.AiContracts.StewardPlanRequest;
import com.stownest.common.api.ApiResponse;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class AiSpiIsolationTest {

    private final JsonMapper jackson3Mapper = JsonMapper.builder().build();

    @Test
    void visionScanWorksWithAgentScopeAndSerializesCleanlyUnderJackson3() {
        MockVisionScanAdapter adapter = new MockVisionScanAdapter();
        PhotoScanResult result = adapter.scanCompartmentPhoto(
                new PhotoScanRequest(1001L, 1L, 2001L, "https://minio.local/drawer.jpg", "药箱抽屉")
        );

        assertThat(result.provider()).startsWith("mock-agentscope");
        assertThat(result.candidates()).hasSize(2);
        assertThat(result.candidates().getFirst().name()).contains("退烧贴");

        // 确认 Spring Boot 4 默认 Jackson 3 序列化 SPI 响应体零异常
        String json = jackson3Mapper.writeValueAsString(ApiResponse.ok(result));
        assertThat(json).contains("日式退烧贴");
        assertThat(json).contains("\"code\":\"OK\"");
    }

    @Test
    void embeddingAndStewardPlanRespectHouseholdIsolation() {
        MockEmbeddingAdapter embeddingAdapter = new MockEmbeddingAdapter(1024);
        EmbeddingResult r1 = embeddingAdapter.embedText(1001L, "布洛芬感冒药");
        EmbeddingResult r2 = embeddingAdapter.embedText(1002L, "布洛芬感冒药");

        assertThat(r1.dimensions()).isEqualTo(1024);
        assertThat(r1.vector()).hasSize(1024);
        assertThat(r1.vector()).isNotEqualTo(r2.vector());

        MockStewardAgentAdapter stewardAdapter = new MockStewardAgentAdapter();
        List<StewardPlanEvent> events = new ArrayList<>();
        stewardAdapter.streamPlan(new StewardPlanRequest(1001L, 10L, "换季巡检"), events::add);

        assertThat(events).hasSize(2);
        assertThat(events.getFirst().sessionId()).isEqualTo("steward-1001-10");
        assertThat(events.getLast().requiresConfirmation()).isTrue();

        String json = jackson3Mapper.writeValueAsString(events);
        assertThat(json).contains("MARK_SEASONAL_MOVE");
    }
}
