package com.stownest.api.controller;

import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.deser.std.StdDeserializer;

/**
 * 严格布尔反序列化：只接受 JSON 布尔字面量 {@code true}/{@code false} 与 {@code null}。
 *
 * <p>Jackson 3 默认开启标量强制转换（{@code "true"}、{@code ""}、{@code 1}/{@code 0} 都会被静默吃掉），
 * 这会让 API 契约在缺省值语义上产生歧义。本反序列化器只用于业务上要求「缺省按 false」的字段
 * （如 {@code CreateItemRequest.seasonal}），使字符串/数字等非法形态在 Jackson 层直接抛出
 * {@code MismatchedInputException}，由 Spring MVC 统一转成 HTTP 400，而不是被悄悄当成 true/false。
 */
final class StrictBooleanDeserializer extends StdDeserializer<Boolean> {

    StrictBooleanDeserializer() {
        super(Boolean.class);
    }

    @Override
    public Boolean deserialize(JsonParser p, DeserializationContext ctxt) {
        JsonToken token = p.currentToken();
        if (token == JsonToken.VALUE_TRUE) {
            return Boolean.TRUE;
        }
        if (token == JsonToken.VALUE_FALSE) {
            return Boolean.FALSE;
        }
        if (token == JsonToken.VALUE_NULL) {
            return null;
        }
        return (Boolean) ctxt.handleUnexpectedToken(Boolean.class, p);
    }
}
