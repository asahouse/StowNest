package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

@TableName("compartments")
public class CompartmentEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long householdId;
    private Long furnitureId;
    private Long parentId;
    private String name;
    private String kind;
    private String localOffsetJson;
    private String sizeJson;
    private String slideDirJson;
    private Integer sortOrder;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public Long getFurnitureId() { return furnitureId; }
    public void setFurnitureId(Long furnitureId) { this.furnitureId = furnitureId; }
    public Long getParentId() { return parentId; }
    public void setParentId(Long parentId) { this.parentId = parentId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getKind() { return kind; }
    public void setKind(String kind) { this.kind = kind; }
    public String getLocalOffsetJson() { return localOffsetJson; }
    public void setLocalOffsetJson(String localOffsetJson) { this.localOffsetJson = localOffsetJson; }
    public String getSizeJson() { return sizeJson; }
    public void setSizeJson(String sizeJson) { this.sizeJson = sizeJson; }
    public String getSlideDirJson() { return slideDirJson; }
    public void setSlideDirJson(String slideDirJson) { this.slideDirJson = slideDirJson; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
}
