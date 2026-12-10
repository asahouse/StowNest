# syntax=docker/dockerfile:1.7

FROM eclipse-temurin:21-jdk-alpine AS builder
WORKDIR /workspace

# 先拷贝 Maven Wrapper 与各模块 POM，最大化依赖层缓存
COPY mvnw mvnw.cmd pom.xml ./
COPY .mvn .mvn
COPY stownest-common/pom.xml stownest-common/pom.xml
COPY stownest-auth/pom.xml stownest-auth/pom.xml
COPY stownest-domain/pom.xml stownest-domain/pom.xml
COPY stownest-ai-spi/pom.xml stownest-ai-spi/pom.xml
COPY stownest-ai-agentscope/pom.xml stownest-ai-agentscope/pom.xml
COPY stownest-api/pom.xml stownest-api/pom.xml

RUN chmod +x mvnw && ./mvnw -B dependency:go-offline

COPY stownest-common/src stownest-common/src
COPY stownest-auth/src stownest-auth/src
COPY stownest-domain/src stownest-domain/src
COPY stownest-ai-spi/src stownest-ai-spi/src
COPY stownest-ai-agentscope/src stownest-ai-agentscope/src
COPY stownest-api/src stownest-api/src

RUN ./mvnw -B -DskipTests package -pl stownest-api -am

FROM apache/skywalking-java-agent:9.8.0-alpine AS sw-agent

FROM eclipse-temurin:21-jre-alpine AS runtime
WORKDIR /app

RUN addgroup -g 10001 -S stownest \
    && adduser -u 10001 -S -G stownest -H -s /sbin/nologin stownest

COPY --from=builder /workspace/stownest-api/target/stownest-api-*.jar /app/app.jar
COPY --from=sw-agent /skywalking/agent /opt/skywalking-agent
RUN chown -R stownest:stownest /app /opt/skywalking-agent

USER stownest:stownest

ENV SPRING_PROFILES_ACTIVE=prod \
    SW_AGENT_ENABLED=false \
    SW_AGENT_NAME=stownest-api \
    SW_COLLECTOR_BACKEND=skywalking-oap:11800 \
    JAVA_TOOL_OPTIONS="-XX:MaxRAMPercentage=75.0 -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError -Djava.security.egd=file:/dev/urandom"

EXPOSE 8080 9081

HEALTHCHECK --interval=15s --timeout=3s --start-period=35s --retries=3 \
    CMD wget -qO- http://127.0.0.1:9081/actuator/health/liveness | grep -q '"status":"UP"' || exit 1

ENTRYPOINT ["sh", "-c", "if [ \"$SW_AGENT_ENABLED\" = \"true\" ] && [ -f /opt/skywalking-agent/skywalking-agent.jar ]; then exec java -javaagent:/opt/skywalking-agent/skywalking-agent.jar -Dskywalking.agent.service_name=${SW_AGENT_NAME} -Dskywalking.collector.backend_service=${SW_COLLECTOR_BACKEND} -jar /app/app.jar; else exec java -jar /app/app.jar; fi"]
