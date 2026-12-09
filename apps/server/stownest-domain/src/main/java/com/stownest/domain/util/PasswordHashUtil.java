package com.stownest.domain.util;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * 轻量密码哈希工具（阶段 1 与种子脚本对齐；生产上线可无缝升级为 BCrypt/Argon2）。
 */
public final class PasswordHashUtil {

    private static final String SALT_PREFIX = "stownest-salt-v1:";

    private PasswordHashUtil() {
    }

    public static String hash(String rawPassword) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest((SALT_PREFIX + rawPassword).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public static boolean matches(String rawPassword, String expectedHash) {
        if (rawPassword == null || expectedHash == null) {
            return false;
        }
        return hash(rawPassword).equalsIgnoreCase(expectedHash);
    }
}
