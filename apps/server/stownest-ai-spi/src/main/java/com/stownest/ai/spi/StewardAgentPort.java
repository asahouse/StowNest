package com.stownest.ai.spi;

import com.stownest.ai.spi.AiContracts.StewardPlanEvent;
import com.stownest.ai.spi.AiContracts.StewardPlanRequest;

import java.util.function.Consumer;

/**
 * 二期「屋企 AI 收纳管家 Agent」编排端口，隔离键强绑定 (householdId, userId)。
 */
public interface StewardAgentPort {

    void streamPlan(StewardPlanRequest request, Consumer<StewardPlanEvent> eventConsumer);
}
