package com.stownest.auth.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

@Component
@ConfigurationProperties(prefix = "stownest.rate-limit")
public class RateLimitProperties {

    private boolean enabled = true;
    private int loginIpLimit = 20;
    private int loginIpWindowSeconds = 300;
    private int loginAccountMaxFailures = 5;
    private int loginAccountLockSeconds = 900;
    private int aiHouseholdPerMinute = 10;
    private int aiHouseholdPerDay = 100;
    private int aiUserPerMinute = 5;
    private int telemetryIpPerMinute = 30;
    private String quotaZoneId = "Asia/Shanghai";

    public boolean isEnabled() {
        return enabled;
    }

    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    public int getLoginIpLimit() {
        return loginIpLimit;
    }

    public void setLoginIpLimit(int loginIpLimit) {
        this.loginIpLimit = loginIpLimit;
    }

    public int getLoginIpWindowSeconds() {
        return loginIpWindowSeconds;
    }

    public void setLoginIpWindowSeconds(int loginIpWindowSeconds) {
        this.loginIpWindowSeconds = loginIpWindowSeconds;
    }

    public int getLoginAccountMaxFailures() {
        return loginAccountMaxFailures;
    }

    public void setLoginAccountMaxFailures(int loginAccountMaxFailures) {
        this.loginAccountMaxFailures = loginAccountMaxFailures;
    }

    public int getLoginAccountLockSeconds() {
        return loginAccountLockSeconds;
    }

    public void setLoginAccountLockSeconds(int loginAccountLockSeconds) {
        this.loginAccountLockSeconds = loginAccountLockSeconds;
    }

    public int getAiHouseholdPerMinute() {
        return aiHouseholdPerMinute;
    }

    public void setAiHouseholdPerMinute(int aiHouseholdPerMinute) {
        this.aiHouseholdPerMinute = aiHouseholdPerMinute;
    }

    public int getAiHouseholdPerDay() {
        return aiHouseholdPerDay;
    }

    public void setAiHouseholdPerDay(int aiHouseholdPerDay) {
        this.aiHouseholdPerDay = aiHouseholdPerDay;
    }

    public int getAiUserPerMinute() {
        return aiUserPerMinute;
    }

    public void setAiUserPerMinute(int aiUserPerMinute) {
        this.aiUserPerMinute = aiUserPerMinute;
    }

    public int getTelemetryIpPerMinute() {
        return telemetryIpPerMinute;
    }

    public void setTelemetryIpPerMinute(int telemetryIpPerMinute) {
        this.telemetryIpPerMinute = telemetryIpPerMinute;
    }

    public String getQuotaZoneId() {
        return quotaZoneId;
    }

    public void setQuotaZoneId(String quotaZoneId) {
        this.quotaZoneId = quotaZoneId;
    }
}
