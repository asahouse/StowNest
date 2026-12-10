package com.stownest.domain.util;

import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PasswordHashUtilTest {

    @Test
    void hashUsesArgon2idWithPerUserRandomSalt() {
        String h1 = PasswordHashUtil.hash("Stownest123");
        String h2 = PasswordHashUtil.hash("Stownest123");

        assertThat(h1).startsWith("$argon2id$");
        assertThat(h2).startsWith("$argon2id$");
        assertThat(h1).isNotEqualTo(h2);
        assertThat(PasswordHashUtil.matches("Stownest123", h1)).isTrue();
        assertThat(PasswordHashUtil.matches("Stownest123", h2)).isTrue();
        assertThat(PasswordHashUtil.matches("WrongPass123", h1)).isFalse();
        assertThat(PasswordHashUtil.needsUpgrade(h1)).isFalse();
    }

    @Test
    void legacySha256VerifiesAndFlagsForUpgrade() {
        String seedHash = "093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5";

        assertThat(PasswordHashUtil.legacySha256("stownest123")).isEqualTo(seedHash);
        assertThat(PasswordHashUtil.matches("stownest123", seedHash)).isTrue();
        assertThat(PasswordHashUtil.matches("stownest123", seedHash.toUpperCase())).isTrue();
        assertThat(PasswordHashUtil.matches("wrongpass", seedHash)).isFalse();
        assertThat(PasswordHashUtil.needsUpgrade(seedHash)).isTrue();
    }

    @Test
    void validatePasswordPolicyEnforcesLengthAndLetterDigitMix() {
        assertThatCode(() -> PasswordHashUtil.validatePasswordPolicy("Stownest123")).doesNotThrowAnyException();
        assertThatCode(() -> PasswordHashUtil.validatePasswordPolicy("abcd1234")).doesNotThrowAnyException();
        // PKG-01：密码长度上限由 32 放宽到 64（与改密/重置接口保持一致）
        assertThatCode(() -> PasswordHashUtil.validatePasswordPolicy("a1".repeat(32))).doesNotThrowAnyException();

        assertThatThrownBy(() -> PasswordHashUtil.validatePasswordPolicy(null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> PasswordHashUtil.validatePasswordPolicy("abc1234"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> PasswordHashUtil.validatePasswordPolicy("abcdefgh"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> PasswordHashUtil.validatePasswordPolicy("12345678"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> PasswordHashUtil.validatePasswordPolicy("a1".repeat(33)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }
}
