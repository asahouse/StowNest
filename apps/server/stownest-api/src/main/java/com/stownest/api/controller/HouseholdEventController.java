package com.stownest.api.controller;

import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.security.HouseholdRole;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@Tag(name = "Realtime Events", description = "按 householdId 分组隔离的 SSE 家庭动态推送")
@RestController
@RequestMapping("/api/v1/households/{householdId}/events")
public class HouseholdEventController {

    private final HouseholdEventBroker eventBroker;

    public HouseholdEventController(HouseholdEventBroker eventBroker) {
        this.eventBroker = eventBroker;
    }

    @Operation(summary = "订阅指定屋企的实时空间/物品变更事件流")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @GetMapping(produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter subscribe(@PathVariable Long householdId) {
        return eventBroker.subscribe(householdId, HouseholdContext.requireUserId());
    }
}
