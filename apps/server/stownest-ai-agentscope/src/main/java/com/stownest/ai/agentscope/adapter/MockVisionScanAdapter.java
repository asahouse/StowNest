package com.stownest.ai.agentscope.adapter;

import com.stownest.ai.spi.AiContracts.PhotoScanRequest;
import com.stownest.ai.spi.AiContracts.PhotoScanResult;
import com.stownest.ai.spi.AiContracts.ScannedItemCandidate;
import com.stownest.ai.spi.VisionScanPort;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import org.apache.skywalking.apm.toolkit.trace.Tag;
import org.apache.skywalking.apm.toolkit.trace.Trace;

import java.util.List;

/**
 * 首期拍照识物适配层：
 * 在边界内验证 AgentScope 核心消息结构装配，仅向业务层返回纯 Java SPI DTO，避免 Jackson 3 多态序列化冲突。
 */
public class MockVisionScanAdapter implements VisionScanPort {

    @Trace(operationName = "AgentScopeVisionScan")
    @Tag(key = "hintText", value = "arg[0].hintText")
    @Override
    public PhotoScanResult scanCompartmentPhoto(PhotoScanRequest request) {
        String hint = request.hintText() == null ? "" : request.hintText();
        // 构造隔离在模块内部的 AgentScope Msg（后续接真实模型时直接传入 ReActAgent / ChatModel）
        Msg promptMsg = Msg.builder()
                .role(MsgRole.USER)
                .name("household-" + request.householdId())
                .content(TextBlock.builder().text("识别抽屉物品: " + hint).build())
                .build();

        String label = promptMsg.getTextContent();
        if (label != null && (label.contains("冬") || label.contains("围巾") || label.contains("衣"))) {
            return new PhotoScanResult(
                    "mock-agentscope",
                    List.of(new ScannedItemCandidate(
                            "羊绒围巾 (燕麦色)", "衣物", "snowflake", 1,
                            null, true, 0.94, List.of(0.15, 0.20, 0.62, 0.78)
                    ))
            );
        }

        // 默认返回与原型一致的高频识别候选集合
        return new PhotoScanResult(
                "mock-agentscope-" + promptMsg.getRole().name().toLowerCase(),
                List.of(
                        new ScannedItemCandidate(
                                "日式退烧贴 (6片)", "药品", "pill", 1,
                                28, false, 0.96, List.of(0.18, 0.22, 0.44, 0.51)
                        ),
                        new ScannedItemCandidate(
                                "便携酒精消毒湿巾", "清洁", "sparkles", 1,
                                18, false, 0.91, List.of(0.52, 0.25, 0.85, 0.60)
                        )
                )
        );
    }
}
