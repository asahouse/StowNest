package com.stownest.domain.util;

/**
 * pgvector 向量字面量转换工具。
 */
public final class PgVectorUtils {

    private PgVectorUtils() {
    }

    public static String toPgVectorLiteral(float[] vec) {
        if (vec == null || vec.length == 0) {
            return null;
        }
        StringBuilder sb = new StringBuilder(vec.length * 8);
        sb.append('[');
        for (int i = 0; i < vec.length; i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(vec[i]);
        }
        sb.append(']');
        return sb.toString();
    }
}
