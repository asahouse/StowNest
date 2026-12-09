package com.stownest.api.controller;

import com.stownest.api.observability.StowNestMetrics;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.security.HouseholdRole;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.PresignedPutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.net.URI;
import java.time.Duration;
import java.util.UUID;

@Tag(name = "Media", description = "客户端直传 S3 兼容对象存储预签名凭证")
@RestController
@RequestMapping("/api/v1/households/{householdId}/media")
public class MediaController {

    private final StowNestMetrics metrics;
    private final String endpoint;
    private final String accessKey;
    private final String secretKey;
    private final String bucket;
    private final String region;

    public MediaController(
            StowNestMetrics metrics,
            @Value("${stownest.s3.endpoint:http://localhost:9000}") String endpoint,
            @Value("${stownest.s3.access-key:stownest_minio}") String accessKey,
            @Value("${stownest.s3.secret-key:stownest_minio_pwd}") String secretKey,
            @Value("${stownest.s3.bucket:stownest-media}") String bucket,
            @Value("${stownest.s3.region:us-east-1}") String region
    ) {
        this.metrics = metrics;
        this.endpoint = endpoint;
        this.accessKey = accessKey;
        this.secretKey = secretKey;
        this.bucket = bucket;
        this.region = region;
    }

    public record PresignRequest(
            @NotBlank String filename,
            String contentType
    ) {
    }

    public record PresignResponse(
            String objectKey,
            String uploadUrl,
            String publicUrl
    ) {
    }

    @Operation(summary = "申请抽屉/物品照片直传 S3 预签名 PUT URL")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @Trace(operationName = "S3MediaPresign")
    @PostMapping("/presign")
    public ApiResponse<PresignResponse> presign(
            @PathVariable Long householdId,
            @Valid @RequestBody PresignRequest req) {
        metrics.recordMediaPresign();
        String safeName = req.filename().replaceAll("[^a-zA-Z0-9._-]", "_");
        String objectKey = "households/" + householdId + "/" + UUID.randomUUID() + "-" + safeName;
        String ct = req.contentType() != null && !req.contentType().isBlank()
                ? req.contentType()
                : "image/jpeg";

        try (S3Presigner presigner = S3Presigner.builder()
                .endpointOverride(URI.create(endpoint))
                .region(Region.of(region))
                .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(accessKey, secretKey)))
                .build()) {
            PutObjectRequest putReq = PutObjectRequest.builder()
                    .bucket(bucket)
                    .key(objectKey)
                    .contentType(ct)
                    .build();
            PresignedPutObjectRequest presigned = presigner.presignPutObject(
                    PutObjectPresignRequest.builder()
                            .signatureDuration(Duration.ofMinutes(15))
                            .putObjectRequest(putReq)
                            .build());
            return ApiResponse.ok(new PresignResponse(
                    objectKey,
                    presigned.url().toString(),
                    endpoint + "/" + bucket + "/" + objectKey
            ));
        }
    }
}
