package com.stownest.api.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.BucketLifecycleConfiguration;
import software.amazon.awssdk.services.s3.model.ExpirationStatus;
import software.amazon.awssdk.services.s3.model.LifecycleExpiration;
import software.amazon.awssdk.services.s3.model.LifecycleRule;
import software.amazon.awssdk.services.s3.model.LifecycleRuleFilter;
import software.amazon.awssdk.services.s3.model.NoSuchBucketException;
import software.amazon.awssdk.services.s3.model.S3Exception;

/**
 * 启动时自动检查/创建 S3 存储桶并为 tmp/ 前缀配置 24 小时过期策略；
 * 本地未启动 RustFS 时仅记录 WARN，不阻塞应用或测试上下文启动。
 */
@Component
@ConditionalOnProperty(prefix = "stownest.s3", name = "auto-create-bucket", havingValue = "true", matchIfMissing = true)
public class S3BucketInitializer implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(S3BucketInitializer.class);

    private final S3Client s3Client;
    private final S3StorageProperties props;

    public S3BucketInitializer(S3Client s3Client, S3StorageProperties props) {
        this.s3Client = s3Client;
        this.props = props;
    }

    @Override
    public void run(ApplicationArguments args) {
        String bucket = props.getBucket();
        if (bucket == null || bucket.isBlank()) {
            return;
        }
        try {
            ensureBucketExists(bucket);
            ensureTmpLifecycleRule(bucket);
        } catch (Exception ex) {
            log.warn("S3 bucket initialization skipped for bucket '{}': {}", bucket, ex.getMessage());
        }
    }

    private void ensureBucketExists(String bucket) {
        try {
            s3Client.headBucket(b -> b.bucket(bucket));
        } catch (NoSuchBucketException ex) {
            createBucket(bucket);
        } catch (S3Exception ex) {
            if (ex.statusCode() == 404) {
                createBucket(bucket);
            } else {
                throw ex;
            }
        }
    }

    private void createBucket(String bucket) {
        s3Client.createBucket(b -> b.bucket(bucket));
        log.info("Created S3 bucket '{}'", bucket);
    }

    private void ensureTmpLifecycleRule(String bucket) {
        try {
            LifecycleRule rule = LifecycleRule.builder()
                    .id("expire-tmp-24h")
                    .status(ExpirationStatus.ENABLED)
                    .filter(LifecycleRuleFilter.builder().prefix("tmp/").build())
                    .expiration(LifecycleExpiration.builder().days(1).build())
                    .build();
            s3Client.putBucketLifecycleConfiguration(req -> req
                    .bucket(bucket)
                    .lifecycleConfiguration(BucketLifecycleConfiguration.builder().rules(rule).build()));
        } catch (Exception ex) {
            log.warn("Failed to apply tmp/ 24h lifecycle rule on bucket '{}': {}", bucket, ex.getMessage());
        }
    }
}
