package com.stownest.api.it;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.stownest.ai.agentscope.adapter.MockVisionScanAdapter;
import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.VisionScanPort;
import com.stownest.api.controller.AiScanController;
import com.stownest.auth.config.RateLimitProperties;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.env.Environment;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import tools.jackson.databind.JsonNode;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * {@code /ai/photo-scan} 真链路集成测试（issue #26 切片 1+2）：真 HTTP + 真 PostgreSQL 17 + 真 Redis 7，
 * 供应商通过 {@code stownest-ai-spi} 的 {@link VisionScanPort} 测试替身注入，**零真实外网调用**。
 *
 * <p>覆盖场景：
 * <ol>
 *   <li>happy path：MEMBER 调用返回 SPI 结构化候选（label/bbox/置信度/icon 白名单/过期天数），并断言 schema 与字段范围；</li>
 *   <li>SPI 隔离：运行时接缝只有 {@code stownest-ai-spi} 的 {@code VisionScanPort}，响应体无 AgentScope 类型泄漏；</li>
 *   <li>每分钟额度边界（DEC-02「10 次/分」，屋企维度）：第 10 次 200、第 11 次 429，计数落在 Redis 键上且可读；</li>
 *   <li>每日额度边界（DEC-02「100 次/日」）：第 100 次 200、第 101 次 429 + 窗口滚动后恢复；</li>
 *   <li>VIEWER 403（后端兜底，不依赖前端置灰）；</li>
 *   <li>跨屋企隔离（householdId 与 compartmentId 双向越权）；</li>
 *   <li>无供应商密钥 / 供应商不可达的降级（可预期 200-mock 或 503 AI_SERVICE_UNAVAILABLE，绝无 500 堆栈、日志无密钥）。</li>
 * </ol>
 *
 * <p>关于「10 次/分」的用例设计：DEC-02 的 10 次/分是**屋企维度**
 * （{@code stownest.rate-limit.ai-household-per-minute=10}），代码另有一层**单账号 5 次/分**的子限
 * （{@code ai-user-per-minute=5}，防止单一账号打穿家庭额度）。因此要压到「第 11 次」这条屋企边界，必须由
 * 多个 MEMBER 账号轮转发起（单账号会在第 6 次就先撞到子限），本类据此用 demo/mom/dad 三个种子成员轮转，
 * 并把单账号子限单独锁一条用例。
 *
 * <p>SPI 模块级护栏不在此重复实现：{@code ArchitectureBoundaryTest}
 * （{@code aiSpiMustRemainPureJavaWithoutAgentScopeOrSpringDependencies} /
 * {@code agentScopeIsStrictlyIsolatedAndSpringAiIsForbiddenEverywhere}）与
 * {@code AiSpiIsolationTest} 已在单测层守住 ArchUnit 口径；本类只断言**运行时**接缝与线上响应形态。
 *
 * <p>接口契约事实：本端点按 {@code docs/04-api-contract.md} 收 JSON
 * {@code {compartmentId, imageUrl, hintText}}（图片先经 {@code /media/presign} 直传对象存储，扫描只传
 * {@code imageUrl}），**不是** multipart 上传；本类用一条用例把该契约事实钉住，避免后续误加 multipart 分支。
 */
class PhotoScanAiIT extends AbstractStownestIT {

    /** DEC-02 基线（生产默认值，不得在测试里放宽）。 */
    private static final int HOUSEHOLD_PER_MINUTE = 10;
    private static final int HOUSEHOLD_PER_DAY = 100;
    private static final int USER_PER_MINUTE = 5;

    private static final long HOUSEHOLD_ID = 1001L;
    /** 1001 的储物格（种子数据「中层挂衣与压袋格」）。 */
    private static final long COMPARTMENT_ID = 10003L;
    /** 1002 的储物格（种子数据「血压与慢性病药格」），用于跨屋企 compartment 越权。 */
    private static final long FOREIGN_COMPARTMENT_ID = 20001L;

    /** QA 专用屋企 / 用户（与其它 IT 的 91xxx 编号错开，避免共享容器内撞主键）。 */
    private static final long FOREIGN_HOUSEHOLD_ID = 9301L;
    private static final long VIEWER_HOUSEHOLD_ID = 9302L;
    private static final long VIEWER_USER_ID = 9301L;
    private static final String VIEWER_USERNAME = "qa_viewer";
    private static final String SEED_PASSWORD = "stownest123";
    /** devdata 种子密码的旧 SHA-256 哈希（与 PasswordHashUtil 过渡分支一致，登录时惰性升级为 Argon2id）。 */
    private static final String LEGACY_SEED_PASSWORD_HASH =
            "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";

    private static final ZoneId QUOTA_ZONE = ZoneId.of("Asia/Shanghai");

    /** 与前端 {@code apps/mobile/src/constants/itemIconRegistry.ts} 的 ITEM_ICON_WHITELIST 对齐。 */
    private static final Set<String> ITEM_ICON_WHITELIST = Set.of(
            "pill", "heart-pulse", "bandage", "shirt", "layers", "package", "snowflake",
            "bed-double", "book-open", "scissors", "key-round", "sparkles", "coffee",
            "package-open", "battery-charging", "wrench", "wheat", "soup", "droplet", "cup-soda"
    );

    private static final List<String> REDIS_SCRATCH_GLOBS = List.of(
            "stownest:rl:ai:*",
            "stownest:rl:login:*");

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private StringRedisTemplate redis;

    @Autowired
    private MeterRegistry meterRegistry;

    @Autowired
    private RateLimitProperties rateLimitProperties;

    @Autowired
    private Environment environment;

    /**
     * SPI 测试替身：替换容器内的 {@link VisionScanPort} 实现，杜绝真实外网调用。
     * 默认委托给生产用的 {@link MockVisionScanAdapter}（纯 POJO、零网络），因此被测链路仍是真实装配。
     */
    @MockitoBean
    private VisionScanPort visionScanPort;

    private Logger rootLogger;
    private ListAppender<ILoggingEvent> logCapture;

    @BeforeEach
    void resetFixtures() {
        Mockito.reset(visionScanPort);
        when(visionScanPort.scanCompartmentPhoto(any(PhotoScanRequest.class)))
                .thenAnswer(invocation -> new MockVisionScanAdapter()
                        .scanCompartmentPhoto(invocation.getArgument(0)));

        clearRateLimitKeys();
        clearQaFixtures();
        attachLogCapture();
    }

    @AfterEach
    void cleanupFixtures() {
        detachLogCapture();
        clearRateLimitKeys();
        clearQaFixtures();
    }

    // ------------------------------------------------------------------ 1. happy path

    @Test
    @DisplayName("happy path：MEMBER 走真实 HTTP 返回 SPI 结构化候选，schema/范围/白名单全部可信")
    void memberScanReturnsStructuredCandidatesWithBoundedFields() {
        String token = login("demo");
        double scanTotalBefore = scanTotal();

        HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID,
                "https://minio.test/scan/households/1001/202612/drawer.jpg", "药箱抽屉");

        assertThat(res.statusCode()).as("扫描成功响应=%s", res.body()).isEqualTo(200);
        JsonNode body = json(res);
        assertThat(body.path("code").asText()).isEqualTo("OK");

        JsonNode data = body.path("data");
        assertThat(propertyNames(data))
                .as("响应必须严格是 stownest-ai-spi 的 PhotoScanResult{provider, candidates}")
                .containsExactlyInAnyOrder("provider", "candidates");
        assertThat(data.path("provider").asText()).startsWith("mock-agentscope");

        JsonNode candidates = data.path("candidates");
        assertThat(candidates.isArray()).as("候选必须是数组").isTrue();
        assertThat(candidates.size()).as("mock 适配器应返回 2 个候选").isEqualTo(2);

        for (JsonNode candidate : candidates) {
            assertThat(propertyNames(candidate))
                    .as("候选字段必须与 SPI ScannedItemCandidate 一一对应（label 即 name，bbox/置信度齐备）")
                    .containsExactlyInAnyOrder(
                            "name", "category", "icon", "quantity",
                            "suggestedExpireDays", "seasonal", "confidence", "bbox");

            assertThat(candidate.path("name").asText()).as("label 非空").isNotBlank();
            assertThat(candidate.path("category").asText()).isNotBlank();
            assertThat(ITEM_ICON_WHITELIST)
                    .as("icon 必须是前端 itemIconRegistry 白名单键值，否则 3D 徽标渲染会落到 fallback")
                    .contains(candidate.path("icon").asText());
            assertThat(candidate.path("quantity").asInt()).isBetween(1, 999);
            assertThat(candidate.path("confidence").asDouble()).isBetween(0.0d, 1.0d);
            assertThat(candidate.path("seasonal").isBoolean()).isTrue();

            JsonNode bbox = candidate.path("bbox");
            assertThat(bbox.isArray()).as("bbox 必须是 4 元归一化数组").isTrue();
            assertThat(bbox.size()).isEqualTo(4);
            for (JsonNode ordinate : bbox) {
                assertThat(ordinate.asDouble()).as("bbox 归一化坐标必须落在 [0,1]").isBetween(0.0d, 1.0d);
            }

            JsonNode expireDays = candidate.path("suggestedExpireDays");
            if (!expireDays.isNull()) {
                assertThat(expireDays.asInt()).as("建议过期天数必须是正整数区间").isBetween(1, 3650);
            }
        }

        assertThat(candidates.get(0).path("name").asText()).contains("退烧贴");
        assertThat(candidates.get(0).path("suggestedExpireDays").asInt()).isEqualTo(28);

        // 配额响应头：单账号子限 5/分 先于屋企 10/分 生效，故首调用剩余 = min(10-1, 5-1) = 4；日剩余 99
        assertThat(res.headers().firstValue("X-RateLimit-Remaining")).hasValue("4");
        assertThat(res.headers().firstValue("X-RateLimit-Daily-Remaining")).hasValue("99");

        // SPI 接缝收到的请求体必须由控制器如实透传（householdId/userId 来自鉴权上下文，不接受客户端伪造）
        ArgumentCaptor<PhotoScanRequest> captor = ArgumentCaptor.forClass(PhotoScanRequest.class);
        verify(visionScanPort, times(1)).scanCompartmentPhoto(captor.capture());
        PhotoScanRequest forwarded = captor.getValue();
        assertThat(forwarded.householdId()).isEqualTo(HOUSEHOLD_ID);
        assertThat(forwarded.userId()).as("userId 必须来自登录态而非请求体").isEqualTo(1L);
        assertThat(forwarded.compartmentId()).isEqualTo(COMPARTMENT_ID);
        assertThat(forwarded.imageUrl()).isEqualTo("https://minio.test/scan/households/1001/202612/drawer.jpg");
        assertThat(forwarded.hintText()).isEqualTo("药箱抽屉");

        // 配额计数必须真实落在 Redis 键上且可读
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID))).isEqualTo("1");
        assertThat(redis.opsForValue().get(householdMinuteKey(HOUSEHOLD_ID))).isEqualTo("1");
        assertThat(redis.opsForValue().get(userMinuteKey(HOUSEHOLD_ID, 1L))).isEqualTo("1");
        assertThat(redis.getExpire(dailyKey(HOUSEHOLD_ID))).as("日键必须自带 TTL（次日 00:00 滚动）").isPositive();
        assertThat(redis.getExpire(householdMinuteKey(HOUSEHOLD_ID))).as("分钟键 TTL ≈ 60s").isBetween(1L, 60L);

        // 成功调用计入 AI 扫描指标（供应商 tag 来自 SPI 返回值）；指标为进程级累加，按差值断言
        assertThat(scanTotal() - scanTotalBefore).isEqualTo(1.0d);
    }

    @Test
    @DisplayName("契约事实：/ai/photo-scan 收 JSON{compartmentId,imageUrl,hintText}，multipart 一律 415；缺参 400")
    void endpointHonoursJsonContractAndRejectsMultipartUpload() {
        String token = login("demo");

        // 04-api-contract：图片先经 /media/presign 直传对象存储，本端点只收 imageUrl，不存在 multipart 分支。
        //
        // 已记录缺陷（本 PR 验收报告 I2，不在本切片修）：Spring 抛 HttpMediaTypeNotSupportedException 时，
        // GlobalExceptionHandler 没有对应 handler，落到 Exception 兜底分支 → 500 INTERNAL_ERROR；
        // 契约期望的语义是 415。本用例因此只钉住「multipart 绝不悄悄走通」这条安全底线，
        // 不把 500 当正确结果（避免反向固化缺陷）：待缺陷修复后此断言仍成立，并可加码为 isEqualTo(415)。
        HttpResponse<String> multipart = sendMultipart(token);
        assertThat(multipart.statusCode())
                .as("multipart 不得被当作正常扫描请求放行；响应=%s", multipart.body())
                .isNotEqualTo(200)
                .isBetween(400, 599);

        // 缺 compartmentId（@NotNull）→ 统一信封 400
        HttpResponse<String> missing = http("POST",
                "/api/v1/households/" + HOUSEHOLD_ID + "/ai/photo-scan", token, "{\"hintText\":\"缺格\"}");
        assertThat(missing.statusCode()).as("缺参响应=%s", missing.body()).isEqualTo(400);
        assertThat(json(missing).path("code").asText()).isEqualTo("BAD_REQUEST");
        assertThat(json(missing).path("message").asText()).contains("compartmentId");

        // 被校验拦下的请求不得扣配额、不得触达供应商
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID))).isNull();
        verify(visionScanPort, times(0)).scanCompartmentPhoto(any(PhotoScanRequest.class));
    }

    // ------------------------------------------------------------------ 2. SPI 隔离

    @Test
    @DisplayName("SPI 隔离：控制器唯一 AI 依赖是 stownest-ai-spi 的 VisionScanPort，响应体零 AgentScope 类型")
    void scanCrossesOnlyTheAiSpiSeam() {
        // 运行时接缝：控制器声明的 AI 类型必须全部来自 com.stownest.ai.spi（非 agentscope 实现模块）
        List<String> aiTypes = declaredAiTypes();
        assertThat(aiTypes)
                .as("AiScanController 只允许依赖 stownest-ai-spi 的类型，实际=%s", aiTypes)
                .isNotEmpty()
                .allSatisfy(type -> assertThat(type).startsWith("com.stownest.ai.spi."));
        assertThat(aiTypes).contains(VisionScanPort.class.getName());

        // 接口本身的归属：VisionScanPort 必须来自 stownest-ai-spi 构件，而不是 api / agentscope 模块
        String spiLocation = VisionScanPort.class.getProtectionDomain().getCodeSource().getLocation().getPath();
        assertThat(spiLocation)
                .as("VisionScanPort 应来自 stownest-ai-spi 构件，实际=%s", spiLocation)
                .contains("stownest-ai-spi")
                .doesNotContain("stownest-ai-agentscope");

        // 线上响应形态：只有 SPI DTO 字段，绝不把 AgentScope 的 Msg/MsgRole/TextBlock 等内部类型序列化出去
        String token = login("demo");
        HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "换季衣物");
        assertThat(res.statusCode()).as("响应=%s", res.body()).isEqualTo(200);
        assertThat(res.body())
                .as("响应体不得出现 AgentScope 内部类型")
                .doesNotContain("io.agentscope")
                .doesNotContain("MsgRole")
                .doesNotContain("TextBlock")
                .doesNotContain("agentscope.core")
                .doesNotContain("Msg@");
    }

    // ------------------------------------------------------------------ 3. 每分钟额度边界（10 次/分，屋企维度）

    @Test
    @DisplayName("屋企每分钟额度：第 10 次 200、第 11 次 429 AI_RATE_LIMIT_MINUTE，Redis 计数与拒绝语义稳定")
    void householdMinuteQuotaAllowsTenthAndRejectsEleventh() {
        assertThat(rateLimitProperties.getAiHouseholdPerMinute())
                .as("DEC-02 基线不得被测试配置放宽").isEqualTo(HOUSEHOLD_PER_MINUTE);
        assertThat(rateLimitProperties.getAiUserPerMinute()).isEqualTo(USER_PER_MINUTE);

        List<String> tokens = List.of(login("demo"), login("mom"), login("dad"));
        double scanTotalBefore = scanTotal();
        Map<String, Integer> callsPerToken = new LinkedHashMap<>();

        // 3 个种子成员轮转发起 10 次（单账号最多 4 次 < 子限 5），因此命中的是屋企 10 次/分边界
        for (int i = 1; i <= HOUSEHOLD_PER_MINUTE; i++) {
            String token = tokens.get((i - 1) % tokens.size());
            int perUser = callsPerToken.merge(token, 1, Integer::sum);
            HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "第 " + i + " 次");

            assertThat(res.statusCode()).as("第 %d 次必须在额度内，响应=%s", i, res.body()).isEqualTo(200);
            int expectedRemaining = Math.min(HOUSEHOLD_PER_MINUTE - i, USER_PER_MINUTE - perUser);
            assertThat(res.headers().firstValue("X-RateLimit-Remaining"))
                    .as("第 %d 次剩余额度 = min(屋企剩余, 单账号剩余)", i)
                    .hasValue(String.valueOf(expectedRemaining));
            assertThat(res.headers().firstValue("X-RateLimit-Daily-Remaining"))
                    .hasValue(String.valueOf(HOUSEHOLD_PER_DAY - i));
        }

        assertThat(redis.opsForValue().get(householdMinuteKey(HOUSEHOLD_ID))).isEqualTo("10");
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID))).isEqualTo("10");

        double limitedBefore = rateLimitedCount("minute");

        // 第 11 次：mom 的第 4 次（未撞单账号子限），必须被屋企分钟额度拦下
        HttpResponse<String> eleventh = scan(tokens.get(1), HOUSEHOLD_ID, COMPARTMENT_ID, null, "第 11 次");

        assertThat(eleventh.statusCode()).as("第 11 次响应=%s", eleventh.body()).isEqualTo(429);
        JsonNode body = json(eleventh);
        assertThat(body.path("code").asText()).isEqualTo("AI_RATE_LIMIT_MINUTE");
        assertThat(body.path("message").asText()).isEqualTo("AI 识别请求过于频繁，请稍后再试");
        assertThat(body.path("data").isNull()).as("429 不得携带半成品数据").isTrue();
        assertNoInternalLeak(eleventh.body());

        assertThat(eleventh.headers().firstValue("Retry-After"))
                .as("必须带 Retry-After 供前端冷却倒计时")
                .isPresent()
                .hasValueSatisfying(value -> assertThat(Long.parseLong(value)).isBetween(1L, 60L));
        assertThat(eleventh.headers().firstValue("X-RateLimit-Remaining")).hasValue("0");
        assertThat(eleventh.headers().firstValue("X-RateLimit-Daily-Remaining"))
                .as("分钟超限不应吞掉当日剩余额度").hasValue(String.valueOf(HOUSEHOLD_PER_DAY - HOUSEHOLD_PER_MINUTE));

        // 拒绝路径不得推进计数（无「越拒绝越长」漂移），也不得打入供应商
        assertThat(redis.opsForValue().get(householdMinuteKey(HOUSEHOLD_ID))).isEqualTo("10");
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID))).isEqualTo("10");
        assertThat(redis.opsForValue().get(userMinuteKey(HOUSEHOLD_ID, 2L))).isEqualTo("3");
        verify(visionScanPort, times(HOUSEHOLD_PER_MINUTE)).scanCompartmentPhoto(any(PhotoScanRequest.class));
        assertThat(scanTotal() - scanTotalBefore).as("429 不得累加 stownest_ai_scan_total（供应商账单护栏）").isEqualTo(10.0d);

        assertThat(rateLimitedCount("minute") - limitedBefore).as("限流指标按 reason=minute 计一次").isEqualTo(1.0d);
    }

    @Test
    @DisplayName("单账号子限：同一账号第 6 次/分 429（5 次/分 子限，防止单账号打穿家庭额度）")
    void perUserMinuteSubLimitRejectsSixth() {
        String token = login("demo");

        for (int i = 1; i <= USER_PER_MINUTE; i++) {
            HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "子限第 " + i + " 次");
            assertThat(res.statusCode()).as("子限内第 %d 次应放行，响应=%s", i, res.body()).isEqualTo(200);
        }

        HttpResponse<String> sixth = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "子限第 6 次");
        assertThat(sixth.statusCode()).as("子限第 6 次响应=%s", sixth.body()).isEqualTo(429);
        assertThat(json(sixth).path("code").asText()).isEqualTo("AI_RATE_LIMIT_MINUTE");
        assertNoInternalLeak(sixth.body());

        assertThat(redis.opsForValue().get(userMinuteKey(HOUSEHOLD_ID, 1L))).isEqualTo("5");
        assertThat(redis.opsForValue().get(householdMinuteKey(HOUSEHOLD_ID)))
                .as("单账号子限不应污染屋企分钟计数").isEqualTo("5");
        verify(visionScanPort, times(USER_PER_MINUTE)).scanCompartmentPhoto(any(PhotoScanRequest.class));
    }

    // ------------------------------------------------------------------ 4. 每日额度边界（100 次/日）

    @Test
    @DisplayName("每日额度：第 100 次 200、第 101 次 429 AI_QUOTA_DAILY_EXHAUSTED，窗口滚动后恢复可用")
    void dailyQuotaAllowsHundredthAndRejectsHundredFirstThenRollsOver() {
        assertThat(rateLimitProperties.getAiHouseholdPerDay())
                .as("DEC-02 基线不得被测试配置放宽").isEqualTo(HOUSEHOLD_PER_DAY);

        String token = login("demo");
        String dayKey = dailyKey(HOUSEHOLD_ID);

        // 把当日计数钉到 99（等价于「当日已成功调用 99 次」的真实状态），使第 100/101 次可被精确验证，
        // 而不必真的打满 100 次 × 多分钟窗口（既不 sleep 真实一天，也不放宽任何阈值）。
        redis.opsForValue().set(dayKey, "99", Duration.ofSeconds(secondsToMidnight() + 60));
        assertThat(redis.opsForValue().get(dayKey)).isEqualTo("99");

        JsonNode quota = json(http("GET", "/api/v1/households/" + HOUSEHOLD_ID + "/ai/quota", token, null));
        assertThat(quota.path("code").asText()).isEqualTo("OK");
        assertThat(quota.path("data").path("dailyLimit").asInt()).isEqualTo(HOUSEHOLD_PER_DAY);
        assertThat(quota.path("data").path("dailyUsed").asInt()).isEqualTo(99);
        assertThat(quota.path("data").path("dailyRemaining").asInt()).isEqualTo(1);
        assertThat(quota.path("data").path("minuteLimit").asInt()).isEqualTo(HOUSEHOLD_PER_MINUTE);

        HttpResponse<String> hundredth = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "第 100 次");
        assertThat(hundredth.statusCode()).as("第 100 次响应=%s", hundredth.body()).isEqualTo(200);
        assertThat(hundredth.headers().firstValue("X-RateLimit-Daily-Remaining"))
                .as("第 100 次刚好用尽当日额度").hasValue("0");
        assertThat(redis.opsForValue().get(dayKey)).isEqualTo("100");
        assertThat(redis.getExpire(dayKey)).as("日键 TTL 应为「距次日 00:00」的自愈窗口").isBetween(1L, 86400L + 60L);

        double dailyLimitedBefore = rateLimitedCount("daily");

        HttpResponse<String> hundredFirst = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "第 101 次");
        assertThat(hundredFirst.statusCode()).as("第 101 次响应=%s", hundredFirst.body()).isEqualTo(429);
        JsonNode body = json(hundredFirst);
        assertThat(body.path("code").asText()).isEqualTo("AI_QUOTA_DAILY_EXHAUSTED");
        assertThat(body.path("message").asText()).isEqualTo("今日屋企 AI 识别额度已用完，请明日再试");
        assertThat(body.path("data").isNull()).isTrue();
        assertNoInternalLeak(hundredFirst.body());
        assertThat(hundredFirst.headers().firstValue("Retry-After"))
                .as("日额度耗尽必须告知窗口重置倒计时（次日 00:00）")
                .isPresent()
                .hasValueSatisfying(value -> assertThat(Long.parseLong(value)).isBetween(1L, 86400L));
        assertThat(hundredFirst.headers().firstValue("X-RateLimit-Daily-Remaining")).hasValue("0");

        assertThat(redis.opsForValue().get(dayKey)).as("拒绝路径不得让日计数越过 100").isEqualTo("100");
        verify(visionScanPort, times(1)).scanCompartmentPhoto(any(PhotoScanRequest.class));
        assertThat(rateLimitedCount("daily") - dailyLimitedBefore).isEqualTo(1.0d);

        // 窗口重置：日键到 00:00 自然过期；用删除该键等价模拟滚动（不 sleep 真实一天、不改阈值）
        redis.delete(dayKey);

        HttpResponse<String> afterRollover = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "窗口重置后第一次");
        assertThat(afterRollover.statusCode()).as("窗口重置后应恢复可用，响应=%s", afterRollover.body()).isEqualTo(200);
        assertThat(afterRollover.headers().firstValue("X-RateLimit-Daily-Remaining")).hasValue("99");
        assertThat(redis.opsForValue().get(dayKey)).as("新窗口从 1 重新计数").isEqualTo("1");
        assertThat(redis.getExpire(dayKey)).isPositive();
    }

    // ------------------------------------------------------------------ 5. VIEWER 403

    @Test
    @DisplayName("VIEWER 403：只读成员调 /ai/photo-scan 被后端兜底拒绝，且不扣配额、不落库")
    void viewerRoleCannotTriggerScan() {
        seedViewerHousehold();
        String token = login(VIEWER_USERNAME);

        HttpResponse<String> res = scan(token, VIEWER_HOUSEHOLD_ID, 930002L, null, "只读成员尝试识物");

        assertThat(res.statusCode()).as("VIEWER 越权响应=%s", res.body()).isEqualTo(403);
        JsonNode body = json(res);
        assertThat(body.path("code").asText()).isEqualTo("HOUSEHOLD_ACCESS_DENIED");
        assertThat(body.path("message").asText())
                .as("必须明确指出角色门槛（MEMBER）与当前角色（VIEWER）")
                .contains("MEMBER")
                .contains("VIEWER");

        assertThat(redis.opsForValue().get(dailyKey(VIEWER_HOUSEHOLD_ID)))
                .as("被角色切面拦下的请求不得扣减屋企额度")
                .isNull();
        assertThat(redis.keys("stownest:rl:ai:hh:min:" + VIEWER_HOUSEHOLD_ID)).isEmpty();
        verify(visionScanPort, times(0)).scanCompartmentPhoto(any(PhotoScanRequest.class));
        assertThat(countItems(VIEWER_HOUSEHOLD_ID)).as("不得跨角色落库").isZero();

        // 只读能力不受影响：配额查询对 VIEWER 开放
        HttpResponse<String> quota = http("GET",
                "/api/v1/households/" + VIEWER_HOUSEHOLD_ID + "/ai/quota", token, null);
        assertThat(quota.statusCode()).as("VIEWER 应能读配额徽章，响应=%s", quota.body()).isEqualTo(200);
        assertThat(json(quota).path("data").path("dailyLimit").asInt()).isEqualTo(HOUSEHOLD_PER_DAY);
    }

    @Test
    @DisplayName("未登录：无 Bearer 调 /ai/photo-scan 返回 401 而不是 500")
    void anonymousScanIsUnauthorized() {
        HttpResponse<String> res = http("POST",
                "/api/v1/households/" + HOUSEHOLD_ID + "/ai/photo-scan", null,
                writeJson(Map.of("compartmentId", COMPARTMENT_ID)));
        assertThat(res.statusCode()).as("匿名响应=%s", res.body()).isEqualTo(401);
        assertThat(json(res).path("code").asText()).isEqualTo("UNAUTHORIZED");
        verify(visionScanPort, times(0)).scanCompartmentPhoto(any(PhotoScanRequest.class));
    }

    // ------------------------------------------------------------------ 6. 跨屋企隔离

    @Test
    @DisplayName("跨屋企隔离：A 屋企成员对 B 屋企 householdId / compartmentId 越权一律 403，且不扣额度不落库")
    void crossHouseholdScanIsRejectedWithoutSideEffects() {
        seedForeignHousehold();
        String token = login("demo"); // demo 是 1001/1002 成员，不是 9301 成员

        // 6a. 直接拿别人的 householdId
        HttpResponse<String> foreignHousehold = scan(token, FOREIGN_HOUSEHOLD_ID, 930001L, null, "越权屋企");
        assertThat(foreignHousehold.statusCode()).as("越权屋企响应=%s", foreignHousehold.body()).isEqualTo(403);
        assertThat(json(foreignHousehold).path("code").asText()).isEqualTo("HOUSEHOLD_ACCESS_DENIED");
        assertThat(json(foreignHousehold).path("message").asText()).contains("不属于该屋企");

        // 6b. householdId 合法但 compartmentId 属于别人（1002 的格子塞进 1001 请求）
        HttpResponse<String> foreignCompartment = scan(token, HOUSEHOLD_ID, FOREIGN_COMPARTMENT_ID, null, "越权储物格");
        assertThat(foreignCompartment.statusCode())
                .as("跨屋企储物格响应=%s", foreignCompartment.body())
                .isEqualTo(403);
        assertThat(json(foreignCompartment).path("message").asText()).contains("不属于当前屋企");

        // 双侧隔离：不扣任何一方的额度、不打供应商、不落库
        assertThat(redis.keys("stownest:rl:ai:*:" + FOREIGN_HOUSEHOLD_ID + "*")).isEmpty();
        assertThat(redis.opsForValue().get(dailyKey(FOREIGN_HOUSEHOLD_ID))).isNull();
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID)))
                .as("越权请求不得消耗自身屋企额度").isNull();
        verify(visionScanPort, times(0)).scanCompartmentPhoto(any(PhotoScanRequest.class));
        assertThat(countItems(FOREIGN_HOUSEHOLD_ID)).isZero();

        // 反向自证：同一账号在自己的屋企里同参数即可成功（隔离来自 RBAC，而不是接口不可用）
        HttpResponse<String> ownHousehold = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "本屋企正常识物");
        assertThat(ownHousehold.statusCode()).as("本屋企响应=%s", ownHousehold.body()).isEqualTo(200);
    }

    // ------------------------------------------------------------------ 7. 无供应商密钥 / 不可达降级

    @Test
    @DisplayName("无供应商密钥：未配置任何供应商凭据时降级到本地 mock 适配器（200 结构化候选，绝不 500）")
    void missingProviderCredentialsDegradeToMockAdapterWithNoSecretInLogsOrBody() {
        assertThat(environment.getProperty("stownest.ai.mode")).as("默认 mode=mock").isEqualTo("mock");
        assertThat(environment.containsProperty("stownest.ai.api-key")).isFalse();
        assertThat(environment.containsProperty("stownest.ai.access-key")).isFalse();
        assertThat(System.getenv("STOWNEST_AI_API_KEY")).as("IT 环境不得注入真实供应商密钥").isNull();

        String token = login("demo");
        HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "无密钥降级");

        assertThat(res.statusCode())
                .as("无密钥时是「可预期的降级」而非 5xx：响应=%s", res.body())
                .isEqualTo(200);
        assertThat(json(res).path("data").path("provider").asText())
                .as("provider 必须显式标明是 mock 适配器，便于前端/运维识别降级态")
                .startsWith("mock-agentscope");
        assertNoSecretMaterial(res.body());
        assertNoSecretMaterial(capturedLogs());
        verify(visionScanPort, times(1)).scanCompartmentPhoto(any(PhotoScanRequest.class));
    }

    @Test
    @DisplayName("供应商不可达：降级为 503 AI_SERVICE_UNAVAILABLE 稳定信封，不泄漏堆栈/密钥，且仍计入配额护栏")
    void providerOutageDegradesToServiceUnavailableEnvelope() {
        String secret = "sk-live-QA-SECRET-should-never-leak";
        when(visionScanPort.scanCompartmentPhoto(any(PhotoScanRequest.class)))
                .thenThrow(new IllegalStateException(
                        "provider unreachable: https://dashscope.aliyuncs.com/api/v1 apiKey=" + secret));

        String token = login("demo");
        double scanTotalBefore = scanTotal();
        HttpResponse<String> res = scan(token, HOUSEHOLD_ID, COMPARTMENT_ID, null, "供应商宕机");

        assertThat(res.statusCode())
                .as("供应商失败必须是 503 契约降级，而不是 500 兜底；响应=%s", res.body())
                .isEqualTo(503);
        JsonNode body = json(res);
        assertThat(body.path("code").asText()).isEqualTo("AI_SERVICE_UNAVAILABLE");
        assertThat(body.path("message").asText()).isEqualTo("AI 识别服务暂不可用");
        assertThat(body.path("data").isNull()).isTrue();
        assertThat(res.body())
                .as("响应体不得回显供应商原始异常（含端点与密钥）")
                .doesNotContain(secret)
                .doesNotContain("IllegalStateException")
                .doesNotContain("dashscope.aliyuncs.com");
        assertNoInternalLeak(res.body());

        assertThat(capturedLogs())
                .as("日志不得落供应商异常消息（可能带密钥/端点），只留适配器名与异常类型")
                .doesNotContain(secret)
                .doesNotContain("aliyuncs.com")
                .contains("AI vision scan failed on SPI seam")
                .contains("adapter=")
                .contains("java.lang.IllegalStateException");

        // 配额护栏：供应商失败仍算一次消耗，防止「供应商抖动 → 无限重试 → 账单穿透」
        assertThat(redis.opsForValue().get(dailyKey(HOUSEHOLD_ID))).isEqualTo("1");
        assertThat(scanTotal() - scanTotalBefore).as("失败调用不得累加 stownest_ai_scan_total").isZero();
    }

    // ------------------------------------------------------------------ helpers

    private String login(String username) {
        HttpResponse<String> res = http("POST", "/api/v1/auth/login", null,
                writeJson(Map.of("username", username, "password", SEED_PASSWORD, "deviceType", "WEB")));
        assertThat(res.statusCode()).as("登录 %s 失败: %s", username, res.body()).isEqualTo(200);
        String token = json(res).path("data").path("token").asText();
        assertThat(token).isNotBlank();
        return token;
    }

    private HttpResponse<String> scan(String token, long householdId, Long compartmentId,
                                      String imageUrl, String hintText) {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("compartmentId", compartmentId);
        if (imageUrl != null) {
            payload.put("imageUrl", imageUrl);
        }
        if (hintText != null) {
            payload.put("hintText", hintText);
        }
        return http("POST", "/api/v1/households/" + householdId + "/ai/photo-scan", token, writeJson(payload));
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }

    private HttpResponse<String> sendMultipart(String token) {
        String boundary = "----stownestITBoundary";
        String payload = "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"compartmentId\"\r\n\r\n"
                + COMPARTMENT_ID + "\r\n"
                + "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"file\"; filename=\"drawer.jpg\"\r\n"
                + "Content-Type: image/jpeg\r\n\r\n"
                + "not-a-real-jpeg\r\n"
                + "--" + boundary + "--\r\n";
        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port
                        + "/api/v1/households/" + HOUSEHOLD_ID + "/ai/photo-scan"))
                .timeout(Duration.ofSeconds(30))
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .header("Authorization", "Bearer " + token)
                .POST(HttpRequest.BodyPublishers.ofString(payload))
                .build();
        try {
            return HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
                    .send(request, HttpResponse.BodyHandlers.ofString());
        } catch (Exception ex) {
            throw new IllegalStateException("multipart probe failed", ex);
        }
    }

    /** 反射枚举 {@link AiScanController} 依赖的 AI 类型（构造参数 + 字段），用于钉住 SPI 单一接缝。 */
    private List<String> declaredAiTypes() {
        List<String> types = new ArrayList<>();
        for (Constructor<?> constructor : AiScanController.class.getDeclaredConstructors()) {
            for (Class<?> parameterType : constructor.getParameterTypes()) {
                if (parameterType.getName().startsWith("com.stownest.ai.")) {
                    types.add(parameterType.getName());
                }
            }
        }
        for (Field field : AiScanController.class.getDeclaredFields()) {
            if (field.getType().getName().startsWith("com.stownest.ai.")) {
                types.add(field.getType().getName());
            }
        }
        return types;
    }

    private static List<String> propertyNames(JsonNode node) {
        return node.properties().stream().map(Map.Entry::getKey).collect(Collectors.toList());
    }

    private String dailyKey(long householdId) {
        return "stownest:rl:ai:hh:day:" + householdId + ":"
                + LocalDate.now(QUOTA_ZONE).format(DateTimeFormatter.BASIC_ISO_DATE);
    }

    private String householdMinuteKey(long householdId) {
        return "stownest:rl:ai:hh:min:" + householdId;
    }

    private String userMinuteKey(long householdId, long userId) {
        return "stownest:rl:ai:user:min:" + householdId + ":" + userId;
    }

    private long secondsToMidnight() {
        ZonedDateTime now = ZonedDateTime.now(QUOTA_ZONE);
        ZonedDateTime nextMidnight = now.toLocalDate().plusDays(1).atStartOfDay(QUOTA_ZONE);
        return Math.max(60L, Duration.between(now, nextMidnight).getSeconds());
    }

    private double rateLimitedCount(String reason) {
        Counter counter = meterRegistry.find("stownest_ai_rate_limited_total").tag("reason", reason).counter();
        return counter == null ? 0.0d : counter.count();
    }

    private double scanTotal() {
        return meterRegistry.find("stownest_ai_scan_total").counters().stream()
                .mapToDouble(Counter::count)
                .sum();
    }

    private int countItems(long householdId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM items WHERE household_id = ?", Integer.class, householdId);
        return count == null ? 0 : count;
    }

    private void assertNoInternalLeak(String body) {
        assertThat(body)
                .doesNotContain("stownest:rl:")
                .doesNotContain("redis.call")
                .doesNotContain("AI_QUOTA_CONSUME_SCRIPT")
                .doesNotContain("\tat ")
                .doesNotContain("java.lang.")
                .doesNotContain("StackTrace");
        assertThat(body.toLowerCase(Locale.ROOT))
                .doesNotContain("exception")
                .doesNotContain("postgres")
                .doesNotContain("localhost:5432");
    }

    private void assertNoSecretMaterial(String text) {
        assertThat(text.toLowerCase(Locale.ROOT))
                .doesNotContain("sk-")
                .doesNotContain("api_key")
                .doesNotContain("apikey")
                .doesNotContain("access_key")
                .doesNotContain("secret_key")
                .doesNotContain("authorization: bearer");
    }

    private void attachLogCapture() {
        rootLogger = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        logCapture = new ListAppender<>();
        logCapture.start();
        rootLogger.addAppender(logCapture);
    }

    private void detachLogCapture() {
        if (rootLogger != null && logCapture != null) {
            rootLogger.detachAppender(logCapture);
            logCapture.stop();
        }
        logCapture = null;
    }

    private String capturedLogs() {
        return logCapture == null ? "" : logCapture.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
    }

    /**
     * 清理限流/配额计数与登录防爆破计数：IT 共享同一套 Testcontainers（登录 IP 限流 3/5min 是全局键），
     * 不清理会把上一轮的计数带进下一个用例乃至下一个 IT 类，造成「按顺序跑才绿」的假阴性
     * （现有 IT 均遵从同一约定）。
     */
    private void clearRateLimitKeys() {
        for (String pattern : REDIS_SCRATCH_GLOBS) {
            Set<String> keys = redis.keys(pattern);
            if (keys != null && !keys.isEmpty()) {
                redis.delete(keys);
            }
        }
    }

    // ------------------------------------------------------------------ QA fixtures（自建自清，避免污染共享容器里的其它 IT）

    private void clearQaFixtures() {
        jdbc.update("DELETE FROM items WHERE household_id IN (?, ?)", FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM household_members WHERE household_id IN (?, ?)",
                FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM compartments WHERE household_id IN (?, ?)",
                FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM furnitures WHERE household_id IN (?, ?)",
                FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM rooms WHERE household_id IN (?, ?)",
                FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM households WHERE id IN (?, ?)", FOREIGN_HOUSEHOLD_ID, VIEWER_HOUSEHOLD_ID);
        jdbc.update("DELETE FROM users WHERE username = ?", VIEWER_USERNAME);
        jdbc.update("DELETE FROM users WHERE id = ?", VIEWER_USER_ID);
        // 角色缓存按 (householdId,userId) 生效，夹具清理后必须同步失效，否则会读到上一轮的降权结论
        Set<String> roleKeys = redis.keys("stownest:hm:role:*");
        if (roleKeys != null && !roleKeys.isEmpty()) {
            redis.delete(roleKeys);
        }
    }

    /** 9301：dad(3) 拥有的屋企，demo 不是成员 —— 用于「A 屋企成员打 B 屋企」。 */
    private void seedForeignHousehold() {
        seedHousehold(FOREIGN_HOUSEHOLD_ID, 93001L, 93001L, 930001L);
        jdbc.update("INSERT INTO household_members (household_id, user_id, role, display_name) VALUES (?, 3, 'OWNER', ?)",
                FOREIGN_HOUSEHOLD_ID, "爸爸");
    }

    /** 9302：dad(3) 为 OWNER、qa_viewer(9301) 为 VIEWER —— 用于后端角色兜底 403。 */
    private void seedViewerHousehold() {
        jdbc.update("""
                INSERT INTO users (id, username, phone, email, nickname, avatar_bg, password_hash, status)
                VALUES (?, ?, ?, ?, ?, '#D46B43', ?, 1)
                """, VIEWER_USER_ID, VIEWER_USERNAME, "13900009301",
                "qa_viewer@stownest.local", "QA 只读访客", LEGACY_SEED_PASSWORD_HASH);
        seedHousehold(VIEWER_HOUSEHOLD_ID, 93002L, 93002L, 930002L);
        jdbc.update("INSERT INTO household_members (household_id, user_id, role, display_name) VALUES (?, 3, 'OWNER', ?)",
                VIEWER_HOUSEHOLD_ID, "爸爸");
        jdbc.update("INSERT INTO household_members (household_id, user_id, role, display_name) VALUES (?, ?, 'VIEWER', ?)",
                VIEWER_HOUSEHOLD_ID, VIEWER_USER_ID, "QA 只读访客");
    }

    private void seedHousehold(long householdId, long roomId, long furnitureId, long compartmentId) {
        jdbc.update("INSERT INTO households (id, name, owner_user_id, snapshot_version) VALUES (?, ?, 3, 1)",
                householdId, "QA 扫描验证屋企 " + householdId);
        jdbc.update("INSERT INTO rooms (id, household_id, code, name) VALUES (?, ?, ?, ?)",
                roomId, householdId, "qa_scan", "QA 扫描房");
        jdbc.update("""
                INSERT INTO furnitures (id, household_id, room_id, name, short_name, template_type, pos_json, size_json)
                VALUES (?, ?, ?, 'QA 扫描柜', 'QA柜', 'drawer_unit', '[0,0,0]'::jsonb, '[1,1,1]'::jsonb)
                """, furnitureId, householdId, roomId);
        jdbc.update("""
                INSERT INTO compartments (id, household_id, furniture_id, name, kind,
                                          local_offset_json, size_json, slide_dir_json)
                VALUES (?, ?, ?, 'QA 扫描格', 'drawer', '[0,0,0]'::jsonb, '[1,1,1]'::jsonb, '[0,0,0]'::jsonb)
                """, compartmentId, householdId, furnitureId);
    }
}
