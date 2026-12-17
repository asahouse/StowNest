package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.HouseholdDtos.HouseholdInviteView;
import com.stownest.domain.dto.HouseholdDtos.HouseholdMemberView;
import com.stownest.domain.dto.HouseholdDtos.MemberRemovalResult;
import com.stownest.domain.dto.HouseholdDtos.MembershipExitResult;
import com.stownest.domain.dto.HouseholdDtos.OwnershipTransferResult;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.FurnitureSharedMemberMapper;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.UserMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class HouseholdDomainService {

    private static final Logger log = LoggerFactory.getLogger(HouseholdDomainService.class);

    private static final String INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final SecureRandom RANDOM = new SecureRandom();

    /** 家庭管理动作的固定审计枚举（不放任何用户输入，避免高基数与注入风险）。 */
    public static final String AUDIT_MEMBER_REMOVE = "member_remove";
    public static final String AUDIT_MEMBER_LEAVE = "member_leave";
    public static final String AUDIT_HOUSEHOLD_DISSOLVE = "household_dissolve";
    public static final String AUDIT_INVITE_REDEEM = "invite_redeem";
    public static final String AUDIT_OWNER_TRANSFER = "owner_transfer";

    /** 家庭管理动作的固定地点文案。 */
    static final String LOCATION_MEMBER = "家庭管理 · 成员";
    static final String LOCATION_INVITE = "家庭管理 · 邀请码";
    static final String LOCATION_SETTINGS = "家庭管理 · 屋企设置";

    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final HouseholdInviteMapper householdInviteMapper;
    private final UserMapper userMapper;
    private final ActivityLogMapper activityLogMapper;
    private final HouseholdRoleCacheService roleCacheService;
    private final SpaceDomainService spaceDomainService;
    private final FurnitureSharedMemberMapper furnitureSharedMemberMapper;

    public HouseholdDomainService(
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            HouseholdInviteMapper householdInviteMapper,
            UserMapper userMapper,
            ActivityLogMapper activityLogMapper,
            HouseholdRoleCacheService roleCacheService,
            SpaceDomainService spaceDomainService
    ) {
        this(
                householdMapper,
                householdMemberMapper,
                householdInviteMapper,
                userMapper,
                activityLogMapper,
                roleCacheService,
                spaceDomainService,
                null
        );
    }

    @Autowired
    public HouseholdDomainService(
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            HouseholdInviteMapper householdInviteMapper,
            UserMapper userMapper,
            ActivityLogMapper activityLogMapper,
            HouseholdRoleCacheService roleCacheService,
            SpaceDomainService spaceDomainService,
            FurnitureSharedMemberMapper furnitureSharedMemberMapper
    ) {
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.householdInviteMapper = householdInviteMapper;
        this.userMapper = userMapper;
        this.activityLogMapper = activityLogMapper;
        this.roleCacheService = roleCacheService;
        this.spaceDomainService = spaceDomainService;
        this.furnitureSharedMemberMapper = furnitureSharedMemberMapper;
    }

    public List<HouseholdSummary> listUserHouseholds(Long userId) {
        List<HouseholdMemberEntity> memberships = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getUserId, userId)
                        .orderByAsc(HouseholdMemberEntity::getHouseholdId)
        );
        if (memberships.isEmpty()) {
            return List.of();
        }
        List<Long> hhIds = memberships.stream().map(HouseholdMemberEntity::getHouseholdId).toList();
        Map<Long, HouseholdEntity> hhMap = householdMapper.selectByIds(hhIds).stream()
                .collect(Collectors.toMap(HouseholdEntity::getId, Function.identity()));

        return memberships.stream()
                .filter(m -> hhMap.containsKey(m.getHouseholdId()))
                .map(m -> {
                    HouseholdEntity hh = hhMap.get(m.getHouseholdId());
                    return new HouseholdSummary(
                            hh.getId(),
                            hh.getName(),
                            HouseholdRole.valueOf(m.getRole()),
                            hh.getSnapshotVersion() == null ? 1 : hh.getSnapshotVersion()
                    );
                })
                .toList();
    }

    @Transactional
    public HouseholdSummary createHousehold(Long userId, String name) {
        UserEntity user = userMapper.selectById(userId);
        if (user == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "用户不存在");
        }
        HouseholdEntity hh = new HouseholdEntity();
        hh.setName(name.trim());
        hh.setOwnerUserId(userId);
        hh.setSnapshotVersion(1);
        householdMapper.insert(hh);

        HouseholdMemberEntity member = new HouseholdMemberEntity();
        member.setHouseholdId(hh.getId());
        member.setUserId(userId);
        member.setRole(HouseholdRole.OWNER.name());
        member.setDisplayName(user.getNickname());
        householdMemberMapper.insert(member);

        roleCacheService.evict(hh.getId(), userId);
        return new HouseholdSummary(hh.getId(), hh.getName(), HouseholdRole.OWNER, 1);
    }

    public HouseholdInviteEntity createInvite(Long householdId, Long creatorUserId, HouseholdRole defaultRole) {
        HouseholdRole creatorRole = resolveOperatorRole(householdId, creatorUserId);
        return createInvite(householdId, creatorUserId, creatorRole, defaultRole);
    }

    public HouseholdInviteEntity createInvite(
            Long householdId,
            Long creatorUserId,
            HouseholdRole creatorRole,
            HouseholdRole defaultRole
    ) {
        if (creatorRole == null || !creatorRole.atLeast(HouseholdRole.ADMIN)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "无权生成该屋企的邀请码");
        }
        HouseholdRole targetRole = defaultRole == null ? HouseholdRole.MEMBER : defaultRole;
        if (creatorRole == HouseholdRole.ADMIN
                && (targetRole == HouseholdRole.ADMIN || targetRole == HouseholdRole.OWNER)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "管理员仅可邀请 MEMBER 或 VIEWER 成员");
        }
        if (targetRole == HouseholdRole.OWNER) {
            throw new BizException(ErrorCode.BAD_REQUEST, "不可生成 OWNER 角色邀请码");
        }

        HouseholdInviteEntity invite = new HouseholdInviteEntity();
        invite.setHouseholdId(householdId);
        invite.setInviteCode(generateCode(6));
        invite.setDefaultRole(targetRole.name());
        invite.setCreatedBy(creatorUserId);
        invite.setExpiresAt(Instant.now().plus(7, ChronoUnit.DAYS));
        invite.setMaxUses(10);
        invite.setUsedCount(0);
        householdInviteMapper.insert(invite);
        return invite;
    }

    /** 邀请码列表（管理端）：按创建时间倒序，包含已撤销/已过期条目。 */
    public List<HouseholdInviteView> listInvites(Long householdId) {
        List<HouseholdInviteEntity> invites = householdInviteMapper.selectList(
                new LambdaQueryWrapper<HouseholdInviteEntity>()
                        .eq(HouseholdInviteEntity::getHouseholdId, householdId)
                        .orderByDesc(HouseholdInviteEntity::getCreatedAt)
                        .orderByDesc(HouseholdInviteEntity::getId)
        );
        Instant now = Instant.now();
        return invites.stream().map(inv -> new HouseholdInviteView(
                inv.getId(),
                inv.getInviteCode(),
                inv.getDefaultRole(),
                inv.getExpiresAt(),
                inv.getMaxUses(),
                inv.getUsedCount(),
                inv.getRevokedAt() != null,
                inv.getExpiresAt() != null && inv.getExpiresAt().isBefore(now),
                inv.getCreatedBy(),
                inv.getCreatedAt()
        )).toList();
    }

    /**
     * 撤销邀请码：已撤销 / 已过期均按幂等成功返回（前端只需刷新列表），不产生 4xx 噪声。
     */
    @Transactional
    public HouseholdInviteView revokeInvite(Long householdId, Long inviteId, Long operatorUserId) {
        HouseholdInviteEntity invite = householdInviteMapper.selectById(inviteId);
        if (invite == null || !Objects.equals(invite.getHouseholdId(), householdId)) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "邀请码不存在于当前屋企");
        }
        HouseholdRole operatorRole = resolveOperatorRole(householdId, operatorUserId);
        boolean isCreator = Objects.equals(invite.getCreatedBy(), operatorUserId);
        if (!isCreator && (operatorRole == null || !operatorRole.atLeast(HouseholdRole.ADMIN))) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "仅屋主、管理员或邀请码创建者可撤销");
        }
        if (invite.getRevokedAt() == null) {
            householdInviteMapper.revokeIfActive(inviteId);
            invite.setRevokedAt(Instant.now());
        }
        return new HouseholdInviteView(
                invite.getId(),
                invite.getInviteCode(),
                invite.getDefaultRole(),
                invite.getExpiresAt(),
                invite.getMaxUses(),
                invite.getUsedCount(),
                true,
                invite.getExpiresAt() != null && invite.getExpiresAt().isBefore(Instant.now()),
                invite.getCreatedBy(),
                invite.getCreatedAt()
        );
    }

    @Transactional
    public List<HouseholdMemberView> listMembers(Long householdId) {
        List<HouseholdMemberEntity> members = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
                        .orderByAsc(HouseholdMemberEntity::getId)
        );
        if (members.isEmpty()) {
            return List.of();
        }
        List<Long> userIds = members.stream().map(HouseholdMemberEntity::getUserId).distinct().toList();
        Map<Long, UserEntity> users = userMapper.selectByIds(userIds).stream()
                .collect(Collectors.toMap(UserEntity::getId, Function.identity()));
        return members.stream().map(m -> {
            UserEntity u = users.get(m.getUserId());
            String displayName = m.getDisplayName();
            return new HouseholdMemberView(
                    m.getUserId(),
                    displayName,
                    displayName != null && !displayName.isBlank() ? displayName.substring(0, 1) : "家",
                    u != null && u.getAvatarBg() != null ? u.getAvatarBg() : "#D46B43",
                    m.getRole(),
                    m.getJoinedAt()
            );
        }).toList();
    }

    /**
     * 移除成员：仅 ADMIN/OWNER；OWNER 永不可被移除（避免绕过「转让屋主/解散」流程）；
     * 自己不能移除自己（请走 leave，保证审计语义清晰）。
     */
    @Transactional
    public MemberRemovalResult removeMember(Long householdId, Long operatorUserId, Long targetUserId) {
        HouseholdRole operatorRole = resolveOperatorRole(householdId, operatorUserId);
        if (operatorRole == null || !operatorRole.atLeast(HouseholdRole.ADMIN)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "仅屋主或管理员可移除成员");
        }
        if (Objects.equals(operatorUserId, targetUserId)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "不能移除自己，请使用「退出屋企」");
        }
        HouseholdMemberEntity target = householdMemberMapper.selectOne(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
                        .eq(HouseholdMemberEntity::getUserId, targetUserId)
        );
        if (target == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "该成员不属于当前屋企");
        }
        if (HouseholdRole.OWNER.name().equals(target.getRole())) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "屋企屋主不可被移除，请先转让屋企或解散");
        }
        householdMemberMapper.deleteMember(householdId, targetUserId);
        if (furnitureSharedMemberMapper != null) {
            furnitureSharedMemberMapper.deleteByHouseholdAndUser(householdId, targetUserId);
        }
        roleCacheService.evict(householdId, targetUserId);
        int snapshotVersion = spaceDomainService.bumpSnapshotVersion(householdId);
        recordLog(householdId, operatorUserId, AUDIT_MEMBER_REMOVE,
                "移除了成员「" + target.getDisplayName() + "」", LOCATION_MEMBER);
        return new MemberRemovalResult(householdId, targetUserId, snapshotVersion);
    }

    /**
     * 主动退出屋企：最后一名 OWNER 必须先转让或解散（409），其余角色可直接退出。
     */
    @Transactional
    public MembershipExitResult leaveHousehold(Long householdId, Long userId) {
        HouseholdMemberEntity member = householdMemberMapper.selectMemberForUpdate(householdId, userId);
        if (member == null) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "当前账号不属于该屋企");
        }
        if (HouseholdRole.OWNER.name().equals(member.getRole())) {
            int ownerCount = householdMemberMapper.countByRole(householdId, HouseholdRole.OWNER.name());
            if (ownerCount <= 1) {
                throw new BizException(ErrorCode.CONFLICT, "你是唯一屋主，请先转让屋企或解散");
            }
        }
        householdMemberMapper.deleteMember(householdId, userId);
        if (furnitureSharedMemberMapper != null) {
            furnitureSharedMemberMapper.deleteByHouseholdAndUser(householdId, userId);
        }
        roleCacheService.evict(householdId, userId);
        int snapshotVersion = spaceDomainService.bumpSnapshotVersion(householdId);
        recordLog(householdId, userId, AUDIT_MEMBER_LEAVE,
                "退出了屋企「" + member.getDisplayName() + "」", LOCATION_MEMBER);
        return new MembershipExitResult(householdId, userId, snapshotVersion);
    }

    /**
     * 转让屋主：同一事务内替换 households.owner_user_id 并互换成员角色，无中间态。
     */
    @Transactional
    public OwnershipTransferResult transferOwnership(Long householdId, Long currentOwnerUserId, Long targetUserId) {
        HouseholdEntity hh = householdMapper.selectById(householdId);
        if (hh == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }
        if (!Objects.equals(hh.getOwnerUserId(), currentOwnerUserId)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "仅当前屋主可转让屋企");
        }
        if (Objects.equals(currentOwnerUserId, targetUserId)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "目标成员已是屋主，无需转让");
        }
        HouseholdMemberEntity target = householdMemberMapper.selectMemberForUpdate(householdId, targetUserId);
        if (target == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "目标用户不是本屋企成员");
        }
        HouseholdMemberEntity currentOwner = householdMemberMapper.selectMemberForUpdate(
                householdId, currentOwnerUserId);
        if (currentOwner == null) {
            throw new BizException(ErrorCode.CONFLICT, "屋企屋主与成员表不一致，请联系管理员");
        }

        int updated = householdMapper.updateOwnerUserId(householdId, targetUserId);
        if (updated == 0) {
            throw new BizException(ErrorCode.CONFLICT, "转让失败，请刷新后重试");
        }
        target.setRole(HouseholdRole.OWNER.name());
        householdMemberMapper.updateById(target);
        currentOwner.setRole(HouseholdRole.ADMIN.name());
        householdMemberMapper.updateById(currentOwner);

        roleCacheService.evict(householdId, targetUserId);
        roleCacheService.evict(householdId, currentOwnerUserId);
        recordLog(householdId, currentOwnerUserId, AUDIT_OWNER_TRANSFER,
                "将屋企转让给「" + target.getDisplayName() + "」", LOCATION_SETTINGS);
        return new OwnershipTransferResult(householdId, currentOwnerUserId, targetUserId);
    }

    /**
     * 解散屋企：需输入与屋企名完全一致的确认串；先落审计再删（依赖既有 ON DELETE CASCADE 清理子树）。
     *
     * @return 解散前属于该屋企的成员 userId 列表，供上层主动断掉他们的 SSE 长连接
     */
    @Transactional
    public List<Long> dissolveHousehold(Long householdId, Long operatorUserId, String confirmName) {
        HouseholdEntity hh = householdMapper.selectById(householdId);
        if (hh == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "屋企不存在");
        }
        if (!Objects.equals(hh.getOwnerUserId(), operatorUserId)) {
            throw new BizException(ErrorCode.HOUSEHOLD_ACCESS_DENIED, "仅屋企屋主可解散该屋企");
        }
        if (confirmName == null || !hh.getName().equals(confirmName.trim())) {
            throw new BizException(ErrorCode.BAD_REQUEST, "屋企名称不一致，请重新输入后再解散");
        }
        List<HouseholdMemberEntity> members = householdMemberMapper.selectList(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
        );
        recordLog(householdId, operatorUserId, AUDIT_HOUSEHOLD_DISSOLVE,
                "解散了屋企「" + hh.getName() + "」", LOCATION_SETTINGS);
        householdMapper.deleteById(householdId);
        for (HouseholdMemberEntity m : members) {
            roleCacheService.evict(householdId, m.getUserId());
        }
        return members.stream().map(HouseholdMemberEntity::getUserId).toList();
    }

    /**
     * 邀请码兑换：行级排他锁串行化并发加入；唯一约束冲突转换为明确业务错误。
     */
    @Transactional
    public HouseholdSummary joinByInviteCode(Long userId, String inviteCode) {
        String normalized = inviteCode.trim().toUpperCase();
        HouseholdInviteEntity invite = householdInviteMapper.selectByCodeForUpdate(normalized);
        if (invite == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "邀请码无效或不存在");
        }

        HouseholdEntity hh = householdMapper.selectById(invite.getHouseholdId());
        if (hh == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "目标屋企不存在");
        }

        HouseholdMemberEntity existing = householdMemberMapper.selectOne(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, invite.getHouseholdId())
                        .eq(HouseholdMemberEntity::getUserId, userId)
        );
        if (existing != null) {
            return new HouseholdSummary(
                    hh.getId(),
                    hh.getName(),
                    HouseholdRole.valueOf(existing.getRole()),
                    hh.getSnapshotVersion() == null ? 1 : hh.getSnapshotVersion()
            );
        }

        Instant now = Instant.now();
        if (invite.getRevokedAt() != null) {
            throw new BizException(ErrorCode.CONFLICT, "邀请码已被撤销，请联系屋企管理员重新生成");
        }
        if (invite.getExpiresAt() != null && !invite.getExpiresAt().isAfter(now)) {
            throw new BizException(ErrorCode.BAD_REQUEST, "邀请码已过期，请联系屋企管理员重新生成");
        }
        int maxUses = invite.getMaxUses() == null ? 0 : invite.getMaxUses();
        int usedCount = invite.getUsedCount() == null ? 0 : invite.getUsedCount();
        if (usedCount >= maxUses) {
            throw new BizException(ErrorCode.CONFLICT, "邀请码使用次数已达上限");
        }

        // 先做条件自增（WHERE used_count < max_uses 的第二道防线），再插入成员；
        // 插入撞上 uk_household_user 时整笔事务回滚，次数不会被白烧。
        if (householdInviteMapper.incrementUsedCountIfAvailable(invite.getId()) == 0) {
            throw new BizException(ErrorCode.CONFLICT, "邀请码已失效或使用次数已达上限");
        }

        UserEntity user = userMapper.selectById(userId);
        HouseholdMemberEntity member = new HouseholdMemberEntity();
        member.setHouseholdId(hh.getId());
        member.setUserId(userId);
        member.setRole(invite.getDefaultRole());
        member.setDisplayName(user != null ? user.getNickname() : "成员");
        try {
            householdMemberMapper.insert(member);
        } catch (DuplicateKeyException ex) {
            log.info("Concurrent invite redeem hit uk_household_user: householdId={}, userId={}",
                    hh.getId(), userId);
            throw new BizException(ErrorCode.CONFLICT, "你已是该屋企成员");
        }

        roleCacheService.evict(hh.getId(), userId);
        recordLog(hh.getId(), userId, AUDIT_INVITE_REDEEM,
                "通过邀请码加入了屋企「" + hh.getName() + "」", LOCATION_INVITE);

        return new HouseholdSummary(
                hh.getId(),
                hh.getName(),
                HouseholdRole.valueOf(member.getRole()),
                hh.getSnapshotVersion() == null ? 1 : hh.getSnapshotVersion()
        );
    }

    private HouseholdRole resolveOperatorRole(Long householdId, Long operatorUserId) {
        HouseholdRole fromCtx = HouseholdContext.current()
                .filter(s -> householdId.equals(s.householdId()) && operatorUserId.equals(s.userId()))
                .map(HouseholdContext.Snapshot::role)
                .orElse(null);
        if (fromCtx != null) {
            return fromCtx;
        }
        String dbRole = householdMemberMapper.findRole(householdId, operatorUserId);
        if (dbRole == null || dbRole.isBlank()) {
            return null;
        }
        return HouseholdRole.valueOf(dbRole);
    }

    @Transactional
    public HouseholdRole updateMemberRole(Long householdId, Long targetUserId, HouseholdRole newRole) {
        HouseholdMemberEntity member = householdMemberMapper.selectOne(
                new LambdaQueryWrapper<HouseholdMemberEntity>()
                        .eq(HouseholdMemberEntity::getHouseholdId, householdId)
                        .eq(HouseholdMemberEntity::getUserId, targetUserId)
        );
        if (member == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "成员不存在于当前屋企");
        }

        if (HouseholdRole.OWNER.name().equals(member.getRole()) && newRole != HouseholdRole.OWNER) {
            Long ownerCount = householdMemberMapper.selectCount(
                    new LambdaQueryWrapper<HouseholdMemberEntity>()
                            .eq(HouseholdMemberEntity::getHouseholdId, householdId)
                            .eq(HouseholdMemberEntity::getRole, HouseholdRole.OWNER.name())
            );
            if (ownerCount != null && ownerCount <= 1) {
                throw new BizException(ErrorCode.BAD_REQUEST, "至少保留一位屋企房主 (OWNER)");
            }
        }

        member.setRole(newRole.name());
        householdMemberMapper.updateById(member);
        roleCacheService.evict(householdId, targetUserId);
        return newRole;
    }

    /**
     * 运维倒查口径：按「审计发生时的屋企 id」查解散审计行。
     *
     * <p>解散后 households / household_members 行已不存在，无法再做 {@code @RequireHouseholdRole} 鉴权，
     * 因此不提供 HTTP 端点（否则等于允许枚举他人历史）；仅暴露 service + mapper 层供管理端/运维工具调用，
     * 检索口径写在 docs/03-database-and-rbac.md。
     */
    public List<ActivityLogEntity> findDissolutionAudits(Long householdRefId) {
        if (householdRefId == null) {
            return List.of();
        }
        return activityLogMapper.selectByHouseholdRefIdAndAction(householdRefId, AUDIT_HOUSEHOLD_DISSOLVE);
    }

    private void recordLog(Long householdId, Long actorUserId, String actionType, String summary, String location) {
        String actorName = resolveActorName(actorUserId);
        ActivityLogEntity log = new ActivityLogEntity();
        log.setHouseholdId(householdId);
        // V7：审计留痕双写——household_id 解散后会被置空，household_ref_id 永久保留原始屋企 id。
        log.setHouseholdRefId(householdId);
        log.setActorUserId(actorUserId);
        log.setActorName(actorName);
        log.setActionType(actionType);
        log.setSummary(summary);
        log.setLocationLabel(location);
        activityLogMapper.insert(log);
    }

    private String resolveActorName(Long actorUserId) {
        UserEntity actor = userMapper.selectById(actorUserId);
        if (actor == null) {
            return "成员";
        }
        return actor.getNickname() != null ? actor.getNickname() : actor.getUsername();
    }

    private static String generateCode(int len) {
        StringBuilder sb = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            sb.append(INVITE_ALPHABET.charAt(RANDOM.nextInt(INVITE_ALPHABET.length())));
        }
        return sb.toString();
    }
}
