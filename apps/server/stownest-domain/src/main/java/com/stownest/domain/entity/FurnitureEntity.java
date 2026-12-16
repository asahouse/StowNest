package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.Instant;

@TableName("furnitures")
public class FurnitureEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long householdId;
    private Long roomId;
    private String name;
    private String shortName;
    private String subtitle;
    private String templateType;
    private String posJson;
    private String sizeJson;
    private Integer rotationY;
    /** 家具摆放/尺寸来源（V9）：MANUAL / ESTIMATED / SCANNED；NULL 视为 MANUAL。 */
    private String layoutSource;
    /** 单柜可见性（V10）：HOUSEHOLD（全屋企共享）或 RESTRICTED（仅创建者/白名单/ADMIN+可见）。 */
    private String visibility;
    /** 创建者 userId（V10，历史数据为 NULL）。 */
    private Long createdBy;
    private Instant createdAt;
    private Instant updatedAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public Long getRoomId() { return roomId; }
    public void setRoomId(Long roomId) { this.roomId = roomId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getShortName() { return shortName; }
    public void setShortName(String shortName) { this.shortName = shortName; }
    public String getSubtitle() { return subtitle; }
    public void setSubtitle(String subtitle) { this.subtitle = subtitle; }
    public String getTemplateType() { return templateType; }
    public void setTemplateType(String templateType) { this.templateType = templateType; }
    public String getPosJson() { return posJson; }
    public void setPosJson(String posJson) { this.posJson = posJson; }
    public String getSizeJson() { return sizeJson; }
    public void setSizeJson(String sizeJson) { this.sizeJson = sizeJson; }
    public Integer getRotationY() { return rotationY; }
    public void setRotationY(Integer rotationY) { this.rotationY = rotationY; }
    public String getLayoutSource() { return layoutSource; }
    public void setLayoutSource(String layoutSource) { this.layoutSource = layoutSource; }
    public String getVisibility() { return visibility; }
    public void setVisibility(String visibility) { this.visibility = visibility; }
    public Long getCreatedBy() { return createdBy; }
    public void setCreatedBy(Long createdBy) { this.createdBy = createdBy; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
