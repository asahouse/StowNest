package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.TableName;

import java.time.Instant;

@TableName("furniture_shared_members")
public class FurnitureSharedMemberEntity {

    private Long furnitureId;
    private Long householdId;
    private Long userId;
    private Instant createdAt;

    public Long getFurnitureId() { return furnitureId; }
    public void setFurnitureId(Long furnitureId) { this.furnitureId = furnitureId; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public Long getUserId() { return userId; }
    public void setUserId(Long userId) { this.userId = userId; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
