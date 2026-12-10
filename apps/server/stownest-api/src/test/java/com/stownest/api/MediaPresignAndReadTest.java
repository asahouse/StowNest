package com.stownest.api;

import com.stownest.api.config.S3StorageProperties;
import com.stownest.api.controller.MediaController;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.api.sse.HouseholdEventBroker;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.mapper.MediaAssetMapper;
import com.stownest.domain.service.MediaAssetDomainService;
import com.stownest.domain.spi.MediaObjectStoragePort;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedGetObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PresignedPutObjectRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

import java.net.URI;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class MediaPresignAndReadTest {

    @Test
    void presignRequiresValidContentLengthAndLocksPutObjectContentLengthAndRecordsTmpAsset() throws Exception {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        S3Presigner presigner = mock(S3Presigner.class);
        S3StorageProperties props = new S3StorageProperties();
        props.setEndpoint("http://s3:9000");
        props.setPublicEndpoint("https://media.stownest.example.com");
        props.setBucket("stownest-media");
        props.setPresignExpireMinutes(15);

        PresignedPutObjectRequest putPresigned = mock(PresignedPutObjectRequest.class);
        when(putPresigned.url()).thenReturn(URI.create("https://media.stownest.example.com/stownest-media/tmp/put").toURL());
        when(presigner.presignPutObject(any(PutObjectPresignRequest.class))).thenReturn(putPresigned);

        MediaAssetMapper mediaAssetMapper = mock(MediaAssetMapper.class);
        MediaAssetDomainService mediaService = new MediaAssetDomainService(
                mediaAssetMapper, mock(MediaObjectStoragePort.class));
        MediaController controller = new MediaController(metrics, presigner, props, mediaService);

        // 缺少 contentLength / 0 / 负值 / 超 10MB 均拒绝签名
        assertThatThrownBy(() -> controller.presign(1001L, new MediaController.PresignRequest("a.jpg", "image/jpeg", null)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> controller.presign(1001L, new MediaController.PresignRequest("a.jpg", "image/jpeg", 0L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThatThrownBy(() -> controller.presign(1001L, new MediaController.PresignRequest("a.jpg", "image/jpeg", 10_485_761L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        verify(mediaAssetMapper, never()).insert(any(MediaAssetEntity.class));

        ApiResponse<MediaController.PresignResponse> ok = controller.presign(
                1001L, new MediaController.PresignRequest("scan.webp", "image/webp", 4096L));
        assertThat(ok.data().objectKey()).startsWith("tmp/households/1001/");

        ArgumentCaptor<PutObjectPresignRequest> captor = ArgumentCaptor.forClass(PutObjectPresignRequest.class);
        verify(presigner).presignPutObject(captor.capture());
        PutObjectRequest signedPut = captor.getValue().putObjectRequest();
        assertThat(signedPut.contentType()).isEqualTo("image/webp");
        assertThat(signedPut.contentLength()).isEqualTo(4096L);

        ArgumentCaptor<MediaAssetEntity> assetCaptor = ArgumentCaptor.forClass(MediaAssetEntity.class);
        verify(mediaAssetMapper).insert(assetCaptor.capture());
        assertThat(assetCaptor.getValue().getStatus()).isEqualTo(MediaAssetDomainService.STATUS_TMP);
        assertThat(assetCaptor.getValue().getHouseholdId()).isEqualTo(1001L);
        assertThat(assetCaptor.getValue().getObjectKey()).isEqualTo(ok.data().objectKey());
    }

    @Test
    void presignReadRejectsForeignHouseholdKeysWith403AndIssues15MinGetUrlForOwner() throws Exception {
        SimpleMeterRegistry registry = new SimpleMeterRegistry();
        StowNestMetrics metrics = new StowNestMetrics(registry, new HouseholdEventBroker(), "http://127.0.0.1:1");
        S3Presigner presigner = mock(S3Presigner.class);
        S3StorageProperties props = new S3StorageProperties();
        props.setEndpoint("http://s3:9000");
        props.setPublicEndpoint("https://media.stownest.example.com");
        props.setBucket("stownest-media");
        props.setPresignExpireMinutes(15);

        PresignedGetObjectRequest getPresigned = mock(PresignedGetObjectRequest.class);
        when(getPresigned.url()).thenReturn(URI.create("https://media.stownest.example.com/stownest-media/confirmed/read?X-Amz-Expires=900").toURL());
        when(presigner.presignGetObject(any(GetObjectPresignRequest.class))).thenReturn(getPresigned);

        MediaAssetMapper mediaAssetMapper = mock(MediaAssetMapper.class);
        MediaAssetDomainService mediaService = new MediaAssetDomainService(
                mediaAssetMapper, mock(MediaObjectStoragePort.class));
        MediaController controller = new MediaController(metrics, presigner, props, mediaService);

        // 越权访问他人屋企 objectKey -> 403 HOUSEHOLD_ACCESS_DENIED
        assertThatThrownBy(() -> controller.presignRead(1001L, "confirmed/households/1002/202612/secret.jpg"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        // 路径穿越攻击 -> 403 HOUSEHOLD_ACCESS_DENIED
        assertThatThrownBy(() -> controller.presignRead(1001L, "tmp/households/1001/../../1002/secret.jpg"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.HOUSEHOLD_ACCESS_DENIED));

        verify(presigner, never()).presignGetObject(any(GetObjectPresignRequest.class));

        // 合法读取本屋企 confirmed 对象 -> 返回 900s (15 分钟) 有效 GET 预签名 URL
        String validKey = "confirmed/households/1001/202612/item-photo.jpg";
        MediaAssetEntity activeAsset = new MediaAssetEntity();
        activeAsset.setHouseholdId(1001L);
        activeAsset.setObjectKey(validKey);
        activeAsset.setStatus(MediaAssetDomainService.STATUS_ACTIVE);
        when(mediaAssetMapper.findByObjectKey(validKey)).thenReturn(activeAsset);

        ApiResponse<MediaController.PresignReadResponse> resp = controller.presignRead(1001L, validKey);
        assertThat(resp.data().objectKey()).isEqualTo(validKey);
        assertThat(resp.data().expiresInSeconds()).isEqualTo(900);
        assertThat(resp.data().readUrl()).contains("X-Amz-Expires=900");

        ArgumentCaptor<GetObjectPresignRequest> getCaptor = ArgumentCaptor.forClass(GetObjectPresignRequest.class);
        verify(presigner).presignGetObject(getCaptor.capture());
        assertThat(getCaptor.getValue().signatureDuration().toMinutes()).isEqualTo(15);
        assertThat(getCaptor.getValue().getObjectRequest().key()).isEqualTo(validKey);
    }
}
