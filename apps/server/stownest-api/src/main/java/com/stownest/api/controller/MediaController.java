package com.stownest.api.controller;

import com.stownest.api.config.S3StorageProperties;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.auth.annotation.RequireHouseholdRole;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.service.MediaAssetDomainService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import org.apache.skywalking.apm.toolkit.trace.Trace;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedGetObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedPutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

@Tag(name = "Media", description = "客户端直传与私有读取 S3 兼容对象存储预签名凭证")
@RestController
@RequestMapping("/api/v1/households/{householdId}/media")
public class MediaController {

    public static final long MAX_IMAGE_SIZE_BYTES = 10_485_760L;
    private static final DateTimeFormatter DAY_FMT = DateTimeFormatter.BASIC_ISO_DATE;
    private static final Set<String> ALLOWED_CONTENT_TYPES = Set.of(
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/heic"
    );

    private final StowNestMetrics metrics;
    private final S3Presigner s3Presigner;
    private final S3StorageProperties s3Props;
    private final MediaAssetDomainService mediaAssetDomainService;

    public MediaController(
            StowNestMetrics metrics,
            S3Presigner s3Presigner,
            S3StorageProperties s3Props
    ) {
        this(metrics, s3Presigner, s3Props, null);
    }

    @Autowired
    public MediaController(
            StowNestMetrics metrics,
            S3Presigner s3Presigner,
            S3StorageProperties s3Props,
            @Autowired(required = false) MediaAssetDomainService mediaAssetDomainService
    ) {
        this.metrics = metrics;
        this.s3Presigner = s3Presigner;
        this.s3Props = s3Props;
        this.mediaAssetDomainService = mediaAssetDomainService;
    }

    public record PresignRequest(
            @NotBlank String filename,
            String contentType,
            Long contentLength
    ) {
    }

    public record PresignResponse(
            String objectKey,
            String uploadUrl,
            String publicUrl
    ) {
    }

    public record PresignReadResponse(
            String objectKey,
            String readUrl,
            int expiresInSeconds
    ) {
    }

    @Operation(summary = "申请抽屉/物品照片直传 S3 预签名 PUT URL")
    @RequireHouseholdRole(HouseholdRole.MEMBER)
    @Trace(operationName = "S3MediaPresign")
    @PostMapping("/presign")
    public ApiResponse<PresignResponse> presign(
            @PathVariable Long householdId,
            @Valid @RequestBody PresignRequest req) {
        String contentType = (req.contentType() == null || req.contentType().isBlank())
                ? "image/jpeg"
                : req.contentType().trim().toLowerCase(Locale.ROOT);
        if (!ALLOWED_CONTENT_TYPES.contains(contentType)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "仅支持 jpeg/png/webp/heic 图片格式");
        }
        if (req.contentLength() == null
                || req.contentLength() <= 0
                || req.contentLength() > MAX_IMAGE_SIZE_BYTES) {
            throw new BizException(ErrorCode.BAD_REQUEST, "图片大小须在 1B 至 10MB 之间");
        }

        metrics.recordMediaPresign();
        String safeName = sanitizeFilename(req.filename());
        String daySegment = LocalDate.now(ZoneOffset.UTC).format(DAY_FMT);
        String objectKey = "tmp/households/" + householdId + "/" + daySegment + "/" + UUID.randomUUID() + "-" + safeName;

        PutObjectRequest putReq = PutObjectRequest.builder()
                .bucket(s3Props.getBucket())
                .key(objectKey)
                .contentType(contentType)
                .contentLength(req.contentLength())
                .build();
        int expireMinutes = Math.max(1, s3Props.getPresignExpireMinutes());
        PresignedPutObjectRequest presigned = s3Presigner.presignPutObject(
                PutObjectPresignRequest.builder()
                        .signatureDuration(Duration.ofMinutes(expireMinutes))
                        .putObjectRequest(putReq)
                        .build());

        if (mediaAssetDomainService != null) {
            mediaAssetDomainService.recordTmpUpload(householdId, objectKey, contentType, req.contentLength());
        }

        String publicBase = s3Props.resolvedPublicEndpoint().replaceAll("/+$", "");
        return ApiResponse.ok(new PresignResponse(
                objectKey,
                presigned.url().toString(),
                publicBase + "/" + s3Props.getBucket() + "/" + objectKey
        ));
    }

    @Operation(summary = "申请私有化媒体读取 S3 预签名 GET URL（强制校验 householdId 归属，15 分钟有效）")
    @RequireHouseholdRole(HouseholdRole.VIEWER)
    @Trace(operationName = "S3MediaPresignRead")
    @GetMapping("/presign-read")
    public ApiResponse<PresignReadResponse> presignRead(
            @PathVariable Long householdId,
            @RequestParam("objectKey") @NotBlank String objectKey) {
        Long viewerUserId = HouseholdContext.current()
                .filter(s -> householdId.equals(s.householdId()))
                .map(HouseholdContext.Snapshot::userId)
                .orElse(null);
        String verifiedKey = mediaAssetDomainService != null
                ? mediaAssetDomainService.verifyReadable(householdId, objectKey, viewerUserId)
                : MediaAssetDomainService.normalizeAndVerifyHouseholdKey(householdId, objectKey);

        int expireMinutes = Math.max(1, s3Props.getPresignExpireMinutes());
        Duration duration = Duration.ofMinutes(expireMinutes);
        PresignedGetObjectRequest presignedGet = s3Presigner.presignGetObject(
                GetObjectPresignRequest.builder()
                        .signatureDuration(duration)
                        .getObjectRequest(GetObjectRequest.builder()
                                .bucket(s3Props.getBucket())
                                .key(verifiedKey)
                                .build())
                        .build());

        return ApiResponse.ok(new PresignReadResponse(
                verifiedKey,
                presignedGet.url().toString(),
                (int) duration.toSeconds()
        ));
    }

    private static String sanitizeFilename(String rawFilename) {
        String cleaned = rawFilename.trim()
                .replaceAll("[^a-zA-Z0-9._-]", "_")
                .replaceFirst("^\\.+", "");
        if (cleaned.isBlank()) {
            return "upload.jpg";
        }
        return cleaned.length() > 80 ? cleaned.substring(0, 80) : cleaned;
    }
}
