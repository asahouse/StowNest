package com.stownest.ai.agentscope.adapter;

import com.stownest.ai.spi.AiContracts.StewardActionProposal;
import com.stownest.ai.spi.AiContracts.StewardPlanEvent;
import com.stownest.ai.spi.AiContracts.StewardPlanRequest;
import com.stownest.ai.spi.StewardAgentPort;

import java.util.List;
import java.util.function.Consumer;

/**
 * 二期「屋企 AI 收纳管家 Agent」端口占位实现：
 * 强制以 (householdId, userId) 作为 Session 隔离键，并在边界内输出纯 Java SPI 事件流。
 */
public class MockStewardAgentAdapter implements StewardAgentPort {

    @Override
    public void streamPlan(StewardPlanRequest request, Consumer<StewardPlanEvent> eventConsumer) {
        String sessionId = "steward-" + request.householdId() + "-" + request.userId();
        eventConsumer.accept(new StewardPlanEvent(
                sessionId,
                "ANALYZING",
                "正在巡检屋企 #" + request.householdId() + " 的临期物品与换季储物分布...",
                false,
                List.of()
        ));
        eventConsumer.accept(new StewardPlanEvent(
                sessionId,
                "PROPOSAL_READY",
                "已生成 1 条需要家庭成员确认的整理建议",
                true,
                List.of(new StewardActionProposal(
                        "MARK_SEASONAL_MOVE",
                        "长款防风羽绒服",
                        "主卧 · 衣柜 B · 换季顶柜",
                        "气温回暖，建议收纳至高处换季格并更新换季标签"
                ))
        ));
    }
}
