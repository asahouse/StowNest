package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdInviteEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.UserMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class HouseholdDomainService {

    private static final String INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final SecureRandom RANDOM = new SecureRandom();

    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final HouseholdInviteMapper householdInviteMapper;
    private final UserMapper userMapper;
    private final HouseholdRoleCacheService roleCacheService;

    public HouseholdDomainService(
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            HouseholdInviteMapper householdInviteMapper,
            UserMapper userMapper,
            HouseholdRoleCacheService roleCacheService
    ) {
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.householdInviteMapper = householdInviteMapper;
        this.userMapper = userMapper;
        this.roleCacheService = roleCacheService;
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

    @Transactional
    public HouseholdSummary joinByInviteCode(Long userId, String inviteCode) {
        HouseholdInviteEntity invite = householdInviteMapper.selectOne(
                new LambdaQueryWrapper<HouseholdInviteEntity>()
                        .eq(HouseholdInviteEntity::getInviteCode, inviteCode.trim().toUpperCase())
        );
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

        int updated = householdInviteMapper.incrementUsedCountIfAvailable(invite.getId());
        if (updated == 0) {
            throw new BizException(ErrorCode.BAD_REQUEST, "邀请码已失效或使用次数已达上限");
        }

        UserEntity user = userMapper.selectById(userId);
        HouseholdMemberEntity member = new HouseholdMemberEntity();
        member.setHouseholdId(hh.getId());
        member.setUserId(userId);
        member.setRole(invite.getDefaultRole());
        member.setDisplayName(user != null ? user.getNickname() : "成员");
        householdMemberMapper.insert(member);

        roleCacheService.evict(hh.getId(), userId);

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

    private static String generateCode(int len) {
        StringBuilder sb = new StringBuilder(len);
        for (int i = 0; i < len; i++) {
            sb.append(INVITE_ALPHABET.charAt(RANDOM.nextInt(INVITE_ALPHABET.length())));
        }
        return sb.toString();
    }
}
