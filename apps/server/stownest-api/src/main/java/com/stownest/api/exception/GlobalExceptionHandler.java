package com.stownest.api.exception;

import cn.dev33.satoken.exception.NotLoginException;
import com.stownest.api.observability.StowNestMetrics;
import com.stownest.common.api.ApiResponse;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.exception.RateLimitException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.apache.skywalking.apm.toolkit.trace.TraceContext;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.context.request.async.AsyncRequestTimeoutException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.io.EOFException;
import java.io.IOException;
import java.util.Locale;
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

    @ExceptionHandler({AsyncRequestNotUsableException.class, AsyncRequestTimeoutException.class})
    public ResponseEntity<Void> handleAsyncDisconnect(Exception ex) {
        log.debug("SSE/async client disconnected or timed out: {}", ex.getMessage());
        return isResponseCommitted() ? null : ResponseEntity.noContent().build();
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiResponse<Void>> handleUnexpected(Exception ex) {
        if (isClientDisconnect(ex) || isEventStreamContext()) {
            log.debug("Suppressing JSON error response for disconnected/SSE stream: {}", ex.getMessage());
            return isResponseCommitted() ? null : ResponseEntity.noContent().build();
        }
        String traceId = resolveTraceId();
        log.error("Unhandled unexpected exception [traceId={}]", traceId, ex);
        return ResponseEntity.status(ErrorCode.INTERNAL_ERROR.httpStatus())
                .body(ApiResponse.fail(
                        ErrorCode.INTERNAL_ERROR.name(),
                        "系统繁忙，请稍后重试（追踪号: " + traceId + "）"
                ));
    }

    private static boolean isResponseCommitted() {
        ServletRequestAttributes attrs = currentServletAttributes();
        HttpServletResponse response = attrs != null ? attrs.getResponse() : null;
        return response != null && response.isCommitted();
    }

    private static boolean isEventStreamContext() {
        ServletRequestAttributes attrs = currentServletAttributes();
        if (attrs == null) {
            return false;
        }
        HttpServletResponse response = attrs.getResponse();
        if (response != null) {
            String contentType = response.getContentType();
            if (contentType != null
                    && contentType.toLowerCase(Locale.ROOT).startsWith(MediaType.TEXT_EVENT_STREAM_VALUE)) {
                return true;
            }
            if (response.isCommitted()) {
                return true;
            }
        }
        HttpServletRequest request = attrs.getRequest();
        if (request != null) {
            String accept = request.getHeader("Accept");
            String uri = request.getRequestURI();
            if (accept != null
                    && accept.toLowerCase(Locale.ROOT).contains(MediaType.TEXT_EVENT_STREAM_VALUE)
                    && uri != null
                    && uri.endsWith("/events")) {
                return true;
            }
        }
        return false;
    }

    private static boolean isClientDisconnect(Throwable ex) {
        Throwable cursor = ex;
        for (int depth = 0; cursor != null && depth < 16; depth++) {
            if (cursor instanceof AsyncRequestNotUsableException
                    || cursor instanceof AsyncRequestTimeoutException
                    || cursor instanceof EOFException) {
                return true;
            }
            if (cursor.getClass().getSimpleName().contains("ClientAbortException")) {
                return true;
            }
            if (cursor instanceof IOException ioEx) {
                String msg = ioEx.getMessage();
                if (msg != null) {
                    String lower = msg.toLowerCase(Locale.ROOT);
                    if (lower.contains("broken pipe")
                            || lower.contains("connection reset")
                            || lower.contains("aborted")
                            || lower.contains("closed")
                            || lower.contains("not usable")) {
                        return true;
                    }
                }
            }
            cursor = cursor.getCause();
        }
        return false;
    }

    private static ServletRequestAttributes currentServletAttributes() {
        RequestAttributes attrs = RequestContextHolder.getRequestAttributes();
        return attrs instanceof ServletRequestAttributes sra ? sra : null;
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
