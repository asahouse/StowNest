package com.stownest.domain.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import com.baomidou.mybatisplus.annotation.Version;

import java.time.Instant;
import java.time.LocalDate;

@TableName("items")
public class ItemEntity {

    @TableId(type = IdType.AUTO)
    private Long id;
    private Long householdId;
    private Long compartmentId;
    private String name;
    private String category;
    private String icon;
    private Integer quantity;
    private LocalDate expireAt;
    private Boolean seasonal;
    private String photoUrl;
    private String aiBboxJson;
    private Long takenByUserId;
    private Instant takenAt;
    private Long updatedBy;
    @Version
    private Integer version;
    private String embeddingModelVersion;
    /** 批量入库批次号（PKG-04，V8）；单件入库为 null。 */
    private String batchId;
    private Instant createdAt;
    private Instant updatedAt;

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public Long getHouseholdId() { return householdId; }
    public void setHouseholdId(Long householdId) { this.householdId = householdId; }
    public Long getCompartmentId() { return compartmentId; }
    public void setCompartmentId(Long compartmentId) { this.compartmentId = compartmentId; }
    public String getName() { return name; }
    public void setName(String name) { this.name = name; }
    public String getCategory() { return category; }
    public void setCategory(String category) { this.category = category; }
    public String getIcon() { return icon; }
    public void setIcon(String icon) { this.icon = icon; }
    public Integer getQuantity() { return quantity; }
    public void setQuantity(Integer quantity) { this.quantity = quantity; }
    public LocalDate getExpireAt() { return expireAt; }
    public void setExpireAt(LocalDate expireAt) { this.expireAt = expireAt; }
    public Boolean getSeasonal() { return seasonal; }
    public void setSeasonal(Boolean seasonal) { this.seasonal = seasonal; }
    public String getPhotoUrl() { return photoUrl; }
    public void setPhotoUrl(String photoUrl) { this.photoUrl = photoUrl; }
    public String getAiBboxJson() { return aiBboxJson; }
    public void setAiBboxJson(String aiBboxJson) { this.aiBboxJson = aiBboxJson; }
    public Long getTakenByUserId() { return takenByUserId; }
    public void setTakenByUserId(Long takenByUserId) { this.takenByUserId = takenByUserId; }
    public Instant getTakenAt() { return takenAt; }
    public void setTakenAt(Instant takenAt) { this.takenAt = takenAt; }
    public Long getUpdatedBy() { return updatedBy; }
    public void setUpdatedBy(Long updatedBy) { this.updatedBy = updatedBy; }
    public Integer getVersion() { return version; }
    public void setVersion(Integer version) { this.version = version; }
    public String getEmbeddingModelVersion() { return embeddingModelVersion; }
    public void setEmbeddingModelVersion(String embeddingModelVersion) { this.embeddingModelVersion = embeddingModelVersion; }
    public String getBatchId() { return batchId; }
    public void setBatchId(String batchId) { this.batchId = batchId; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Instant updatedAt) { this.updatedAt = updatedAt; }
}
