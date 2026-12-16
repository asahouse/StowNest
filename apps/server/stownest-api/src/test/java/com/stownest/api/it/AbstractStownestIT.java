package com.stownest.api.it;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.annotation.DirtiesContext;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.postgresql.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * StowNest 集成测试基类（Testcontainers）。
 *
 * <p>真容器组合：
 * <ul>
 *   <li>PostgreSQL 17 + pgvector（与 docker-compose 同镜像 `pgvector/pgvector:pg17`），承载 Flyway V1~V4、
 *       HNSW 索引、复合索引、media_assets 台账与真实 RRF 混合检索 SQL；</li>
 *   <li>Redis 7，承载 Sa-Token 会话、限流 Lua 脚本、回填/GC 分布式锁。</li>
 * </ul>
 *
 * <p>关闭项（仅测试环境）：S3 自动建桶（无对象存储容器）、媒体 GC 定时任务、Embedding 回填的高频调度
 * （保留一次性启动回填，便于 IT 手工触发幂等校验）。
 */
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
                "stownest.s3.auto-create-bucket=false",
                "stownest.media.gc.enabled=false",
                "stownest.embedding.backfill.fixed-delay-ms=3600000",
                "stownest.rate-limit.login-ip-limit=3",
                "logging.level.org.springframework.web=INFO"
        }
)
public abstract class AbstractStownestIT {

    // 单例容器（Singleton Container Pattern）：基类里的 static 容器如改用 @Container，
    // 会在每个测试类结束后被停止，后续 IT 类便拿到已关闭的容器。
    // 手动 start() 并在 JVM 退出时由 Testcontainers Ryuk 自动回收。
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer(
            DockerImageName.parse("pgvector/pgvector:pg17")
                    .asCompatibleSubstituteFor("postgres"))
            .withDatabaseName("stownest")
            .withUsername("stownest")
            .withPassword("stownest_it_pwd");

    static final GenericContainer<?> REDIS = new GenericContainer<>(DockerImageName.parse("redis:7-alpine"))
            .withExposedPorts(6379);

    static {
        POSTGRES.start();
        REDIS.start();
    }

    @DynamicPropertySource
    static void registerContainerProperties(DynamicPropertyRegistry registry) {
        // 与 dev/staging/prod 一致带上 stringtype=unspecified：HTTP 写入路径会把 JSON 字符串绑定到
        // jsonb 列（furnitures.pos_json/size_json 等），容器默认 URL 缺该参数时 PG 会拒绝 String→jsonb 参数。
        // 容器 URL 自带 ?loggerLevel=OFF，参数拼接必须用 & 而不是再加一个 ?。
        registry.add("spring.datasource.url", AbstractStownestIT::jdbcUrlWithStringType);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.data.redis.host", REDIS::getHost);
        registry.add("spring.data.redis.port", () -> REDIS.getMappedPort(6379));
        registry.add("spring.flyway.locations", () -> "classpath:db/migration,classpath:db/devdata");
        registry.add("spring.flyway.clean-disabled", () -> "false");
    }

    private static String jdbcUrlWithStringType() {
        String url = POSTGRES.getJdbcUrl();
        return url + (url.contains("?") ? "&" : "?") + "stringtype=unspecified";
    }

    @LocalServerPort
    protected int port;

    @Autowired
    protected ObjectMapper objectMapper;

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    /** 真实 HTTP 调用（不引入额外测试客户端依赖，直接走 JDK HttpClient）。 */
    protected HttpResponse<String> http(String method, String path, String bearerToken, String jsonBody) {
        HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(30))
                .header("Content-Type", "application/json")
                .method(method, jsonBody == null
                        ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofString(jsonBody));
        if (bearerToken != null) {
            builder.header("Authorization", "Bearer " + bearerToken);
        }
        try {
            return httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
        } catch (IOException | InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("HTTP " + method + " " + path + " failed", ex);
        }
    }

    protected JsonNode json(HttpResponse<String> response) {
        String body = response.body();
        if (body == null || body.isBlank()) {
            return objectMapper.createObjectNode();
        }
        return objectMapper.readTree(body);
    }
}
