package com.stownest.domain.spi;

import java.time.Instant;
import java.util.List;

/**
 * 领域层对象存储端口（隔离 AWS S3 SDK，供三段式媒体生命周期转正与孤儿 GC 使用）。
 */
public interface MediaObjectStoragePort {

    record StoredObjectInfo(String objectKey, Instant lastModified) {
    }

    void copyObject(String sourceKey, String targetKey);

    void deleteObject(String objectKey);

    List<String> deleteObjects(List<String> objectKeys);

    List<StoredObjectInfo> listObjectsOlderThan(String prefix, Instant cutoff, int maxKeys);
}
