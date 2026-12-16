package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.Instant;

@TableName("activity_logs")
public class ActivityLogEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    /** 当前归属屋企；解散后由外键 ON DELETE SET NULL 置空。 */
    private Long householdId;
    /** 审计发生时的屋企 id（V7 起写入，不随解散失效），用于解散后倒查。 */
    private Long householdRefId;
    /** 关联家具 id（V10 起写入，用于受限柜动态流过滤；删除家具时置空）。 */
    private Long furnitureId;
    private Long actorUserId;
    private String actorName;
    private String actionType;
    private String summary;
    private String locationLabel;
    private Instant createdAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public Long getHouseholdRefId() { return householdRefId; }
    public void setHouseholdRefId(Long householdRefId) { this.householdRefId = householdRefId; }
    public Long getFurnitureId() { return furnitureId; }
    public void setFurnitureId(Long furnitureId) { this.furnitureId = furnitureId; }
    public Long getActorUserId() { return actorUserId; }
    public void setActorUserId(Long actorUserId) { this.actorUserId = actorUserId; }
    public String getActorName() { return actorName; }
    public void setActorName(String actorName) { this.actorName = actorName; }
    public String getActionType() { return actionType; }
    public void setActionType(String actionType) { this.actionType = actionType; }
    public String getSummary() { return summary; }
    public void setSummary(String summary) { this.summary = summary; }
    public String getLocationLabel() { return locationLabel; }
    public void setLocationLabel(String locationLabel) { this.locationLabel = locationLabel; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
