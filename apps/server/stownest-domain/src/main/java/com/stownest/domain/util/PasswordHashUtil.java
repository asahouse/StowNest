package com.stownest.domain.util;

import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * 密码哈希与策略校验工具：
 * - 新密码统一使用 Argon2id（每用户独立随机盐）；
 * - 兼容校验历史种子账号的 64 位 Hex SHA-256 哈希，并使用恒定时间比对。
 */
public final class PasswordHashUtil {

    private static final String SALT_PREFIX = "stownest-salt-v1:";
    private static final String ARGON2ID_PREFIX = "$argon2id$";
    private static final Pattern LEGACY_SHA256_HEX = Pattern.compile("^[0-9a-fA-F]{64}$");
    private static final Argon2PasswordEncoder ARGON2 = new Argon2PasswordEncoder(16, 32, 1, 19456, 2);

    private PasswordHashUtil() {
    }

    public static String hash(String rawPassword) {
        if (rawPassword == null) {
            throw new BizException(ErrorCode.BAD_REQUEST, "密码不能为空");
        }
        return ARGON2.encode(rawPassword);
    }

    public static boolean matches(String rawPassword, String expectedHash) {
        if (rawPassword == null || expectedHash == null || expectedHash.isBlank()) {
            return false;
        }
        if (expectedHash.startsWith("$argon2")) {
            return ARGON2.matches(rawPassword, expectedHash);
        }
        if (LEGACY_SHA256_HEX.matcher(expectedHash).matches()) {
            byte[] actualBytes = sha256Bytes(rawPassword);
            byte[] expectedBytes = HexFormat.of().parseHex(expectedHash.toLowerCase(Locale.ROOT));
            return MessageDigest.isEqual(actualBytes, expectedBytes);
        }
        return false;
    }

    public static boolean needsUpgrade(String storedHash) {
        return storedHash == null || !storedHash.startsWith(ARGON2ID_PREFIX);
    }

    public static void validatePasswordPolicy(String rawPassword) {
        if (rawPassword == null || rawPassword.length() < 8 || rawPassword.length() > 64) {
            throw new BizException(ErrorCode.BAD_REQUEST, "密码需为 8-64 位且同时包含字母和数字");
        }
        boolean hasLetter = false;
        boolean hasDigit = false;
        for (int i = 0; i < rawPassword.length(); i++) {
            char ch = rawPassword.charAt(i);
            if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) {
                hasLetter = true;
            } else if (ch >= '0' && ch <= '9') {
                hasDigit = true;
            }
        }
        if (!hasLetter || !hasDigit) {
            throw new BizException(ErrorCode.BAD_REQUEST, "密码需为 8-64 位且同时包含字母和数字");
        }
    }

    /**
     * 一次性令牌摘要：不加盐的 SHA-256 十六进制（64 字符），用于“原始令牌只给通道、库内只存摘要”的场景。
     */
    public static String sha256Hex(String raw) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(md.digest(raw.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public static String legacySha256(String rawPassword) {
        return HexFormat.of().formatHex(sha256Bytes(rawPassword));
    }

    private static byte[] sha256Bytes(String rawPassword) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            return md.digest((SALT_PREFIX + rawPassword).getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
