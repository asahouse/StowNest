package com.stownest.api.exception;

import cn.dev33.satoken.exception.NotLoginException;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import org.apache.skywalking.apm.toolkit.trace.TraceContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.UUID;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private final StowNestMetrics metrics;

    public GlobalExceptionHandler(StowNestMetrics metrics) {
        this.metrics = metrics;
    }

    @ExceptionHandler(BizException.class)
    public ResponseEntity<ApiResponse<Void>> handleBiz(BizException ex) {
        ErrorCode code = ex.getErrorCode();
        if (code == ErrorCode.HOUSEHOLD_ACCESS_DENIED) {
            metrics.recordRbacDenied();
        }
        ResponseEntity.BodyBuilder builder = ResponseEntity.status(code.httpStatus());
        if (ex instanceof RateLimitException rle) {
            builder.header("Retry-After", String.valueOf(rle.getRetryAfterSeconds()));
            if (rle.getRemaining() != null) {
                builder.header("X-RateLimit-Remaining", String.valueOf(rle.getRemaining()));
            }
            if (rle.getDailyRemaining() != null) {
                builder.header("X-RateLimit-Daily-Remaining", String.valueOf(rle.getDailyRemaining()));
            }
        }
        return builder.body(ApiResponse.fail(code.name(), ex.getMessage()));
    }

    @ExceptionHandler(NotLoginException.class)
    public ResponseEntity<ApiResponse<Void>> handleNotLogin(NotLoginException ex) {
        return ResponseEntity.status(ErrorCode.UNAUTHORIZED.httpStatus())
                .body(ApiResponse.fail(ErrorCode.UNAUTHORIZED.name(), "未登录或 Token 已失效"));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ApiResponse<Void>> handleValidation(MethodArgumentNotValidException ex) {
        String msg = ex.getBindingResult().getFieldErrors().stream()
                .findFirst()
                .map(err -> err.getField() + ": " + err.getDefaultMessage())
                .orElse(ErrorCode.BAD_REQUEST.defaultMessage());
        return ResponseEntity.status(ErrorCode.BAD_REQUEST.httpStatus())
                .body(ApiResponse.fail(ErrorCode.BAD_REQUEST.name(), msg));
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    public ResponseEntity<ApiResponse<Void>> handleMissingParam(MissingServletRequestParameterException ex) {
        return ResponseEntity.status(ErrorCode.BAD_REQUEST.httpStatus())
                .body(ApiResponse.fail(ErrorCode.BAD_REQUEST.name(), "缺少必要参数: " + ex.getParameterName()));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    public ResponseEntity<ApiResponse<Void>> handleTypeMismatch(MethodArgumentTypeMismatchException ex) {
        return ResponseEntity.status(ErrorCode.BAD_REQUEST.httpStatus())
                .body(ApiResponse.fail(ErrorCode.BAD_REQUEST.name(), "请求参数格式错误: " + ex.getName()));
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<ApiResponse<Void>> handleNotReadable(HttpMessageNotReadableException ex) {
        return ResponseEntity.status(ErrorCode.BAD_REQUEST.httpStatus())
                .body(ApiResponse.fail(ErrorCode.BAD_REQUEST.name(), "请求体格式不合法"));
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiResponse<Void>> handleUnexpected(Exception ex) {
        String traceId = resolveTraceId();
        log.error("Unhandled unexpected exception [traceId={}]", traceId, ex);
        return ResponseEntity.status(ErrorCode.INTERNAL_ERROR.httpStatus())
                .body(ApiResponse.fail(
                        ErrorCode.INTERNAL_ERROR.name(),
                        "系统繁忙，请稍后重试（追踪号: " + traceId + "）"
                ));
    }

    private static String resolveTraceId() {
        try {
            String swTraceId = TraceContext.traceId();
            if (swTraceId != null
                    && !swTraceId.isBlank()
                    && !"N/A".equalsIgnoreCase(swTraceId)
                    && !"Ignored_Trace".equalsIgnoreCase(swTraceId)) {
                return swTraceId;
            }
        } catch (Throwable ignored) {
        }
        return UUID.randomUUID().toString().replace("-", "").substring(0, 16);
    }
}
