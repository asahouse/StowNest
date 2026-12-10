package com.stownest.api.service;

import com.stownest.api.config.S3StorageProperties;
import com.stownest.domain.spi.MediaObjectStoragePort;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.CopyObjectRequest;
import software.amazon.awssdk.services.s3.model.Delete;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectsRequest;
import software.amazon.awssdk.services.s3.model.DeleteObjectsResponse;
import software.amazon.awssdk.services.s3.model.DeletedObject;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.ObjectIdentifier;
import software.amazon.awssdk.services.s3.model.S3Object;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

/**
 * 基于内网单例 S3Client 的 RustFS/S3 对象操作适配器：
 * - copyObject: tmp/ 转正至 confirmed/；
 * - deleteObjects: 批量清除过期临时文件及已过 72h PITR 宽限期的软删媒体。
 */
@Service
public class S3MediaObjectStorageAdapter implements MediaObjectStoragePort {

    private static final Logger log = LoggerFactory.getLogger(S3MediaObjectStorageAdapter.class);
    private static final int S3_BATCH_LIMIT = 1000;

    private final S3Client s3Client;
    private final S3StorageProperties s3Props;

    public S3MediaObjectStorageAdapter(S3Client s3Client, S3StorageProperties s3Props) {
        this.s3Client = s3Client;
        this.s3Props = s3Props;
    }

    @Override
    public void copyObject(String sourceKey, String targetKey) {
        String bucket = s3Props.getBucket();
        s3Client.copyObject(CopyObjectRequest.builder()
                .sourceBucket(bucket)
                .sourceKey(sourceKey)
                .destinationBucket(bucket)
                .destinationKey(targetKey)
                .build());
    }

    @Override
    public void deleteObject(String objectKey) {
        s3Client.deleteObject(DeleteObjectRequest.builder()
                .bucket(s3Props.getBucket())
                .key(objectKey)
                .build());
    }

    @Override
    public List<String> deleteObjects(List<String> objectKeys) {
        if (objectKeys == null || objectKeys.isEmpty()) {
            return List.of();
        }
        String bucket = s3Props.getBucket();
        List<String> deleted = new ArrayList<>();
        for (int i = 0; i < objectKeys.size(); i += S3_BATCH_LIMIT) {
            List<String> chunk = objectKeys.subList(i, Math.min(objectKeys.size(), i + S3_BATCH_LIMIT));
            List<ObjectIdentifier> ids = chunk.stream()
                    .map(k -> ObjectIdentifier.builder().key(k).build())
                    .toList();
            DeleteObjectsResponse resp = s3Client.deleteObjects(DeleteObjectsRequest.builder()
                    .bucket(bucket)
                    .delete(Delete.builder().objects(ids).quiet(false).build())
                    .build());
            if (resp.hasDeleted()) {
                for (DeletedObject d : resp.deleted()) {
                    if (d.key() != null) {
                        deleted.add(d.key());
                    }
                }
            }
            if (resp.hasErrors() && !resp.errors().isEmpty()) {
                log.warn("S3 batch DeleteObjects reported {} error(s) in bucket {}", resp.errors().size(), bucket);
            }
        }
        return deleted;
    }

    @Override
    public List<StoredObjectInfo> listObjectsOlderThan(String prefix, Instant cutoff, int maxKeys) {
        int cap = Math.min(Math.max(1, maxKeys), 1000);
        try {
            ListObjectsV2Response resp = s3Client.listObjectsV2(ListObjectsV2Request.builder()
                    .bucket(s3Props.getBucket())
                    .prefix(prefix)
                    .maxKeys(cap)
                    .build());
            if (!resp.hasContents()) {
                return List.of();
            }
            List<StoredObjectInfo> results = new ArrayList<>();
            for (S3Object obj : resp.contents()) {
                if (obj.key() != null && obj.lastModified() != null && obj.lastModified().isBefore(cutoff)) {
                    results.add(new StoredObjectInfo(obj.key(), obj.lastModified()));
                }
            }
            return results;
        } catch (Exception ex) {
            log.warn("Failed to list S3 objects under prefix '{}': {}", prefix, ex.getMessage());
            return List.of();
        }
    }
}
