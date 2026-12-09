package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.HouseholdSummary;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.util.PasswordHashUtil;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.List;

@Service
public class AuthDomainService {

    private final UserMapper userMapper;
    private final HouseholdMapper householdMapper;
    private final HouseholdMemberMapper householdMemberMapper;
    private final RoomMapper roomMapper;
    private final FurnitureMapper furnitureMapper;
    private final CompartmentMapper compartmentMapper;
    private final HouseholdDomainService householdDomainService;

    public AuthDomainService(
            UserMapper userMapper,
            HouseholdMapper householdMapper,
            HouseholdMemberMapper householdMemberMapper,
            RoomMapper roomMapper,
            FurnitureMapper furnitureMapper,
            CompartmentMapper compartmentMapper,
            HouseholdDomainService householdDomainService
    ) {
        this.userMapper = userMapper;
        this.householdMapper = householdMapper;
        this.householdMemberMapper = householdMemberMapper;
        this.roomMapper = roomMapper;
        this.furnitureMapper = furnitureMapper;
        this.compartmentMapper = compartmentMapper;
        this.householdDomainService = householdDomainService;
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

    public AuthenticatedUser authenticate(String username, String password) {
        UserEntity user = userMapper.selectOne(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, username.trim())
        );
        if (user == null || !PasswordHashUtil.matches(password, user.getPasswordHash())) {
            throw new BizException(ErrorCode.UNAUTHORIZED, "账号或密码错误");
        }
        return loadUserSummary(user.getId());
    }

    @Transactional
    public AuthenticatedUser register(String username, String password, String nickname) {
        String cleanUser = username.trim();
        Long existing = userMapper.selectCount(
                new LambdaQueryWrapper<UserEntity>().eq(UserEntity::getUsername, cleanUser)
        );
        if (existing != null && existing > 0) {
            throw new BizException(ErrorCode.CONFLICT, "用户名已存在");
        }

        UserEntity user = new UserEntity();
        user.setUsername(cleanUser);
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

    public AuthenticatedUser loadUserSummary(Long userId) {
        UserEntity user = userMapper.selectById(userId);
        if (user == null) {
            throw new BizException(ErrorCode.RESOURCE_NOT_FOUND, "用户不存在");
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
