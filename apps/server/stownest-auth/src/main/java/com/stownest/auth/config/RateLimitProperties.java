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
    private int passwordChangePerUser = 5;
    private int passwordChangeWindowSeconds = 900;
    private int passwordForgotPerIp = 5;
    private int passwordForgotPerAccount = 3;
    private int passwordForgotWindowSeconds = 900;
    private int inviteJoinPerUser = 10;
    private int inviteJoinWindowSeconds = 900;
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

    public int getPasswordChangePerUser() {
        return passwordChangePerUser;
    }

    public void setPasswordChangePerUser(int passwordChangePerUser) {
        this.passwordChangePerUser = passwordChangePerUser;
    }

    public int getPasswordChangeWindowSeconds() {
        return passwordChangeWindowSeconds;
    }

    public void setPasswordChangeWindowSeconds(int passwordChangeWindowSeconds) {
        this.passwordChangeWindowSeconds = passwordChangeWindowSeconds;
    }

    public int getPasswordForgotPerIp() {
        return passwordForgotPerIp;
    }

    public void setPasswordForgotPerIp(int passwordForgotPerIp) {
        this.passwordForgotPerIp = passwordForgotPerIp;
    }

    public int getPasswordForgotPerAccount() {
        return passwordForgotPerAccount;
    }

    public void setPasswordForgotPerAccount(int passwordForgotPerAccount) {
        this.passwordForgotPerAccount = passwordForgotPerAccount;
    }

    public int getPasswordForgotWindowSeconds() {
        return passwordForgotWindowSeconds;
    }

    public void setPasswordForgotWindowSeconds(int passwordForgotWindowSeconds) {
        this.passwordForgotWindowSeconds = passwordForgotWindowSeconds;
    }

    public int getInviteJoinPerUser() {
        return inviteJoinPerUser;
    }

    public void setInviteJoinPerUser(int inviteJoinPerUser) {
        this.inviteJoinPerUser = inviteJoinPerUser;
    }

    public int getInviteJoinWindowSeconds() {
        return inviteJoinWindowSeconds;
    }

    public void setInviteJoinWindowSeconds(int inviteJoinWindowSeconds) {
        this.inviteJoinWindowSeconds = inviteJoinWindowSeconds;
    }

    public String getQuotaZoneId() {
        return quotaZoneId;
    }

    public void setQuotaZoneId(String quotaZoneId) {
        this.quotaZoneId = quotaZoneId;
    }
}
