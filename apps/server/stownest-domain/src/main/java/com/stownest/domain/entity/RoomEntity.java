package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.math.BigDecimal;
import java.time.Instant;

@TableName("rooms")
public class RoomEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long householdId;
    private String code;
    private String name;
    private BigDecimal areaSqm;
    private BigDecimal widthM;
    private BigDecimal depthM;
    private Integer sortOrder;
    /** 房间尺寸来源（V10）：MANUAL / ESTIMATED / SCANNED；NULL 视为 MANUAL。 */
    private String layoutSource;
    private Instant createdAt;
    private Instant updatedAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public String getCode() { return code; }
    public void setCode(String code) { this.code = code; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public BigDecimal getAreaSqm() { return areaSqm; }
    public void setAreaSqm(BigDecimal areaSqm) { this.areaSqm = areaSqm; }
    public BigDecimal getWidthM() { return widthM; }
    public void setWidthM(BigDecimal widthM) { this.widthM = widthM; }
    public BigDecimal getDepthM() { return depthM; }
    public void setDepthM(BigDecimal depthM) { this.depthM = depthM; }
    public Integer getSortOrder() { return sortOrder; }
    public void setSortOrder(Integer sortOrder) { this.sortOrder = sortOrder; }
    public String getLayoutSource() { return layoutSource; }
    public void setLayoutSource(String layoutSource) { this.layoutSource = layoutSource; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
