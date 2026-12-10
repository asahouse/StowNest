package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.stownest.auth.spi.SmsCodePort;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.PasswordResetTokenEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.PasswordResetTokenMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.util.PasswordHashUtil;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.regex.Pattern;

@Service
public class AuthDomainService {

    private static final Logger log = LoggerFactory.getLogger(AuthDomainService.class);

    private static final Pattern PHONE_PATTERN = Pattern.compile("^(\\+86)?1[3-9]\\d{9}$");

    /** 密码找回场景标识（与短信通道 scene 对齐，同时作为令牌台账的 scene 列）。 */
    public static final String PASSWORD_RESET_SCENE = "PASSWORD_RESET";
    /** 重置令牌有效期 15 分钟。 */
    public static final Duration PASSWORD_RESET_TOKEN_TTL = Duration.ofMinutes(15);
    /** 账号存在与否统一返回的中性文案，避免账号枚举。 */
    public static final String PASSWORD_RESET_NEUTRAL_MESSAGE = "如果账号存在，重置验证码已发送";

    private static final SecureRandom TOKEN_RANDOM = new SecureRandom();

    private final UserMapper userMapper;
    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final RoomMapper roomMapper;
    private final FurnitureMapper furnitureMapper;
    private final CompartmentMapper compartmentMapper;
    private final HouseholdDomainService householdDomainService;
    private final PasswordResetTokenMapper passwordResetTokenMapper;
    private final SmsCodePort smsCodePort;

    public AuthDomainService(
            UserMapper userMapper,
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            RoomMapper roomMapper,
            FurnitureMapper furnitureMapper,
            CompartmentMapper compartmentMapper,
            HouseholdDomainService householdDomainService,
            PasswordResetTokenMapper passwordResetTokenMapper,
            SmsCodePort smsCodePort
    ) {
        this.userMapper = userMapper;
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.roomMapper = roomMapper;
        this.furnitureMapper = furnitureMapper;
        this.compartmentMapper = compartmentMapper;
        this.householdDomainService = householdDomainService;
        this.passwordResetTokenMapper = passwordResetTokenMapper;
        this.smsCodePort = smsCodePort;
    }

    public record AuthenticatedUser(
            Long userId,
            String username,
            String nickname,
            String avatarBg,
            Long defaultHouseholdId,
            List<HouseholdSummary> households
    ) {
    }

    public AuthenticatedUser authenticate(String account, String password) {
        if (account == null || account.isBlank() || password == null || password.isBlank()) {
            throw new BizException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
        }
        String key = account.trim();
        UserEntity user = userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>()
                        .eq(UserEntity::getUsername, key)
                        .or()
                        .eq(UserEntity::getPhone, key)
        );
        if (user == null || !PasswordHashUtil.matches(password, user.getPasswordHash())) {
            throw new BizException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
        }
        if (user.getStatus() == null || user.getStatus() != 1) {
            throw new BizException(ErrorCode.FORBIDDEN, "账号已被禁用，请联系管理员");
        }
        if (PasswordHashUtil.needsUpgrade(user.getPasswordHash())) {
            String upgradedHash = PasswordHashUtil.hash(password);
            userMapper.update(
                    null,
                    new LambdaUpdateWrapper<UserEntity>()
                            .eq(UserEntity::getId, user.getId())
                            .set(UserEntity::getPasswordHash, upgradedHash)
                            .set(UserEntity::getUpdatedAt, Instant.now())
            );
        }
        return loadUserSummary(user.getId());
    }

    @Transactional
    public AuthenticatedUser register(String username, String password, String nickname) {
        return register(username, password, nickname, null);
    }

    @Transactional
    public AuthenticatedUser register(String username, String password, String nickname, String phone) {
        if (username == null || username.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "用户名不能为空");
        }
        String cleanUser = username.trim();
        PasswordHashUtil.validatePasswordPolicy(password);

        String cleanPhone = null;
        if (phone != null && !phone.isBlank()) {
            cleanPhone = phone.trim();
            if (!PHONE_PATTERN.matcher(cleanPhone).matches()) {
                throw new BizException(ErrorCode.BAD_REQUEST, "手机号格式不正确");
            }
            Long existingPhone = userMapper.selectCount(
                    new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getPhone, cleanPhone)
            );
            if (existingPhone != null && existingPhone > 0) {
                throw new BizException(ErrorCode.CONFLICT, "手机号已被注册");
            }
        }

        Long existing = userMapper.selectCount(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, cleanUser)
        );
        if (existing != null && existing > 0) {
            throw new BizException(ErrorCode.CONFLICT, "用户名已存在");
        }

        UserEntity user = new UserEntity();
        user.setUsername(cleanUser);
        user.setPhone(cleanPhone);
        user.setPhoneVerified(false);
        user.setNickname(nickname == null || nickname.isBlank() ? cleanUser : nickname.trim());
        user.setAvatarBg("#D46B43");
        user.setPasswordHash(PasswordHashUtil.hash(password));
        user.setStatus((short) 1);
        userMapper.insert(user);

        // 冷启动自动建一个默认屋企 + OWNER + 单柜起步模板
        HouseholdEntity hh = new HouseholdEntity();
        hh.setName(user.getNickname() + "的屋企");
        hh.setOwnerUserId(user.getId());
        hh.setSnapshotVersion(1);
        householdMapper.insert(hh);

        HouseholdMemberEntity member = new HouseholdMemberEntity();
        member.setHouseholdId(hh.getId());
        member.setUserId(user.getId());
        member.setRole(HouseholdRole.OWNER.name());
        member.setDisplayName(user.getNickname());
        householdMemberMapper.insert(member);

        RoomEntity starterRoom = new RoomEntity();
        starterRoom.setHouseholdId(hh.getId());
        starterRoom.setCode("starter_room");
        starterRoom.setName("主卧");
        starterRoom.setAreaSqm(new BigDecimal("14.50"));
        starterRoom.setWidthM(new BigDecimal("5.40"));
        starterRoom.setDepthM(new BigDecimal("4.80"));
        starterRoom.setSortOrder(0);
        roomMapper.insert(starterRoom);

        FurnitureEntity starterFur = new FurnitureEntity();
        starterFur.setHouseholdId(hh.getId());
        starterFur.setRoomId(starterRoom.getId());
        starterFur.setName("衣柜 A · 起始收纳抽屉");
        starterFur.setShortName("起始抽屉");
        starterFur.setSubtitle("单柜起步模板 · 点击拍照入库");
        starterFur.setTemplateType("drawer_unit");
        starterFur.setPosJson("[-0.3, 0.65, -1.75]");
        starterFur.setSizeJson("[1.45, 1.30, 0.72]");
        starterFur.setRotationY(0);
        furnitureMapper.insert(starterFur);

        CompartmentEntity comp = new CompartmentEntity();
        comp.setHouseholdId(hh.getId());
        comp.setFurnitureId(starterFur.getId());
        comp.setName("常备日用抽屉");
        comp.setKind("drawer");
        comp.setLocalOffsetJson("[0, 0.15, 0.02]");
        comp.setSizeJson("[1.22, 0.36, 0.60]");
        comp.setSlideDirJson("[0, 0, 0.48]");
        comp.setSortOrder(0);
        compartmentMapper.insert(comp);

        return loadUserSummary(user.getId());
    }

    /**
     * 登录态改密：校验旧密码 → 新密码策略 → 新旧不得相同 → Argon2id 重新哈希。
     *
     * <p>会话吊销由调用方（Controller）用 Sa-Token 完成；本方法只负责数据一致性与审计日志，
     * 日志中不记录任何密码/哈希明文。
     */
    @Transactional
    public void changePassword(Long userId, String oldPassword, String newPassword) {
        if (userId == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED, "登录状态已失效，请重新登录");
        }
        if (oldPassword == null || oldPassword.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请输入原密码");
        }
        UserEntity user = userMapper.selectById(userId);
        if (user == null) {
            throw new BizException(ErrorCode.UNAUTHORIZED, "登录状态已失效，请重新登录");
        }
        if (!PasswordHashUtil.matches(oldPassword, user.getPasswordHash())) {
            throw new BizException(ErrorCode.BAD_REQUEST, "原密码不正确");
        }
        PasswordHashUtil.validatePasswordPolicy(newPassword);
        if (newPassword.equals(oldPassword)
                || PasswordHashUtil.matches(newPassword, user.getPasswordHash())) {
            throw new BizException(ErrorCode.BAD_REQUEST, "新密码不能与原密码相同");
        }

        userMapper.update(
                null,
                new LambdaUpdateWrapper<UserEntity>()
                        .eq(UserEntity::getId, userId)
                        .set(UserEntity::getPasswordHash, PasswordHashUtil.hash(newPassword))
                        .set(UserEntity::getUpdatedAt, Instant.now())
        );
        log.info("Password changed (argon2id rehash) for userId={} username={}; all sessions revoked by caller",
                userId, user.getUsername());
    }

    /**
     * 找回密码第一步：生成一次性重置令牌并按短信通道能力发送验证码。
     *
     * <p>防账号枚举：账号不存在 / 无手机号 / 通道发送失败一律返回同一句中性提示；
     * 仅在短信通道未配置时抛 {@code SMS_CHANNEL_UNAVAILABLE}，绝不伪装发送成功。
     *
     * @return 固定中性提示文案
     */
    @Transactional
    public String requestPasswordReset(String account) {
        if (account == null || account.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请输入用户名或手机号");
        }
        // 通道能力探测前置：NoOpSmsCodeAdapter 生效时直接返回明确错误码，不创建任何令牌
        if (!smsCodePort.channelAvailable()) {
            throw new BizException(ErrorCode.SMS_CHANNEL_UNAVAILABLE);
        }
        UserEntity user = findUserByAccount(account);
        if (user == null || user.getPhone() == null || user.getPhone().isBlank()) {
            log.info("Password reset requested for non-deliverable account; returning neutral response");
            return PASSWORD_RESET_NEUTRAL_MESSAGE;
        }
        if (user.getStatus() == null || user.getStatus() != 1) {
            log.info("Password reset requested for disabled userId={}; returning neutral response", user.getId());
            return PASSWORD_RESET_NEUTRAL_MESSAGE;
        }

        Instant now = Instant.now();
        // 单一有效令牌：先作废历史未使用令牌，避免旧短信长期可用
        passwordResetTokenMapper.consumeAllUnused(user.getId(), PASSWORD_RESET_SCENE, now);

        String rawToken = generateRawToken();
        PasswordResetTokenEntity token = new PasswordResetTokenEntity();
        token.setUserId(user.getId());
        token.setScene(PASSWORD_RESET_SCENE);
        token.setTokenHash(PasswordHashUtil.sha256Hex(rawToken));
        token.setExpiresAt(now.plus(PASSWORD_RESET_TOKEN_TTL));
        passwordResetTokenMapper.insert(token);

        // 原始令牌只交给短信通道拼接入短信正文，库内仅存摘要
        boolean sent = smsCodePort.sendCode(user.getPhone(), PASSWORD_RESET_SCENE, rawToken);
        if (!sent) {
            passwordResetTokenMapper.consume(token.getId(), Instant.now());
            log.warn("Password reset SMS was not accepted by channel for userId={}; token invalidated", user.getId());
            return PASSWORD_RESET_NEUTRAL_MESSAGE;
        }
        log.info("Password reset code dispatched for userId={} scene={} ttlMinutes={}",
                user.getId(), PASSWORD_RESET_SCENE, PASSWORD_RESET_TOKEN_TTL.toMinutes());
        return PASSWORD_RESET_NEUTRAL_MESSAGE;
    }

    /**
     * 找回密码第二步：短信验证码 + 一次性令牌双校验，成功后重置密码。
     *
     * @return 被重置密码的 userId（调用方据此吊销全部会话）
     */
    @Transactional
    public Long resetPassword(String account, String code, String newPassword) {
        if (account == null || account.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请输入用户名或手机号");
        }
        if (code == null || code.isBlank()) {
            throw new BizException(ErrorCode.BAD_REQUEST, "请输入短信验证码");
        }
        PasswordHashUtil.validatePasswordPolicy(newPassword);
        if (!smsCodePort.channelAvailable()) {
            throw new BizException(ErrorCode.SMS_CHANNEL_UNAVAILABLE);
        }

        UserEntity user = findUserByAccount(account);
        if (user == null || user.getPhone() == null || user.getPhone().isBlank()) {
            // 与“验证码错误”同文案，不泄露账号是否存在
            throw new BizException(ErrorCode.BAD_REQUEST, "验证码无效或已过期，请重新获取");
        }

        PasswordResetTokenEntity token = passwordResetTokenMapper.findLatestUnused(
                user.getId(), PASSWORD_RESET_SCENE);
        if (token == null) {
            throw new BizException(ErrorCode.BAD_REQUEST, "验证码无效或已过期，请重新获取");
        }
        Instant now = Instant.now();
        if (token.getExpiresAt() == null || !token.getExpiresAt().isAfter(now)) {
            throw new BizException(ErrorCode.PASSWORD_RESET_TOKEN_EXPIRED);
        }
        if (!smsCodePort.verifyCode(user.getPhone(), PASSWORD_RESET_SCENE, code)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "验证码错误或已过期");
        }
        // 单次消费：并发/重复提交只有一次能拿到 1 行更新
        if (passwordResetTokenMapper.consume(token.getId(), now) != 1) {
            throw new BizException(ErrorCode.BAD_REQUEST, "验证码无效或已过期，请重新获取");
        }

        userMapper.update(
                null,
                new LambdaUpdateWrapper<UserEntity>()
                        .eq(UserEntity::getId, user.getId())
                        .set(UserEntity::getPasswordHash, PasswordHashUtil.hash(newPassword))
                        .set(UserEntity::getUpdatedAt, now)
        );
        passwordResetTokenMapper.consumeAllUnused(user.getId(), PASSWORD_RESET_SCENE, now);
        log.info("Password reset completed for userId={}; all sessions revoked by caller", user.getId());
        return user.getId();
    }

    private UserEntity findUserByAccount(String account) {
        String key = account.trim();
        if (key.isEmpty()) {
            return null;
        }
        return userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>()
                        .eq(UserEntity::getUsername, key)
                        .or()
                        .eq(UserEntity::getPhone, key)
        );
    }

    private static String generateRawToken() {
        byte[] buf = new byte[32];
        TOKEN_RANDOM.nextBytes(buf);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(buf);
    }

    public AuthenticatedUser loadUserSummary(Long userId) {
        UserEntity user = userMapper.selectById(userId);
        if (user == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "用户不存在");
        }
        if (user.getStatus() == null || user.getStatus() != 1) {
            throw new BizException(ErrorCode.FORBIDDEN, "账号已被禁用，请联系管理员");
        }
        List<HouseholdSummary> households = householdDomainService.listUserHouseholds(userId);
        Long defaultHhId = households.isEmpty() ? null : households.getFirst().householdId();
        return new AuthenticatedUser(
                user.getId(),
                user.getUsername(),
                user.getNickname(),
                user.getAvatarBg(),
                defaultHhId,
                households
        );
    }
}
