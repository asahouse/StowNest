package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.ai.spi.EmbeddingPort;
import com.stownest.auth.service.HouseholdRoleCacheService;
import com.stownest.common.context.HouseholdContext;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.common.security.HouseholdRole;
import com.stownest.domain.dto.SpaceDtos.FurnitureDto;
import com.stownest.domain.dto.SpaceDtos.FurnitureSharesDto;
import com.stownest.domain.dto.SpaceDtos.HouseholdSnapshotDto;
import com.stownest.domain.dto.SpaceDtos.ItemDto;
import com.stownest.domain.entity.ActivityLogEntity;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.FurnitureSharedMemberEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.HouseholdMemberEntity;
import com.stownest.domain.entity.ItemEntity;
import com.stownest.domain.entity.MediaAssetEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.entity.UserEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.FurnitureSharedMemberMapper;
import com.stownest.domain.mapper.HouseholdInviteMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import com.stownest.domain.spi.MediaObjectStoragePort;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class FurniturePrivacyUnitTest {

    private static final long HH = 1001L;
    private static final long OWNER_UID = 1L;
    private static final long ADMIN_UID = 2L;
    private static final long CREATOR_MEMBER_UID = 3L;
    private static final long SHARED_VIEWER_UID = 4L;
    private static final long UNSHARED_MEMBER_UID = 5L;
    private static final long UNSHARED_VIEWER_UID = 6L;

    private HouseholdMapper householdMapper;
    private HouseholdMemberMapper memberMapper;
    private UserMapper userMapper;
    private RoomMapper roomMapper;
    private FurnitureMapper furnitureMapper;
    private CompartmentMapper compartmentMapper;
    private ItemMapper itemMapper;
    private ActivityLogMapper activityLogMapper;
    private FurnitureSharedMemberMapper sharedMapper;
    private HouseholdInviteMapper inviteMapper;
    private HouseholdRoleCacheService roleCacheService;
    private FurnitureVisibilityService visibilityService;
    private SpaceDomainService spaceService;
    private ItemDomainService itemService;
    private HouseholdDomainService householdService;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, HouseholdEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdMemberEntity.class);
        TableInfoHelper.initTableInfo(assistant, UserEntity.class);
        TableInfoHelper.initTableInfo(assistant, RoomEntity.class);
        TableInfoHelper.initTableInfo(assistant, FurnitureEntity.class);
        TableInfoHelper.initTableInfo(assistant, CompartmentEntity.class);
        TableInfoHelper.initTableInfo(assistant, ItemEntity.class);
        TableInfoHelper.initTableInfo(assistant, ActivityLogEntity.class);
        TableInfoHelper.initTableInfo(assistant, MediaAssetEntity.class);
        TableInfoHelper.initTableInfo(assistant, FurnitureSharedMemberEntity.class);
    }

    @BeforeEach
    void setUp() {
        householdMapper = mock(HouseholdMapper.class);
        memberMapper = mock(HouseholdMemberMapper.class);
        userMapper = mock(UserMapper.class);
        roomMapper = mock(RoomMapper.class);
        furnitureMapper = mock(FurnitureMapper.class);
        compartmentMapper = mock(CompartmentMapper.class);
        itemMapper = mock(ItemMapper.class);
        activityLogMapper = mock(ActivityLogMapper.class);
        sharedMapper = mock(FurnitureSharedMemberMapper.class);
        inviteMapper = mock(HouseholdInviteMapper.class);
        roleCacheService = mock(HouseholdRoleCacheService.class);

        visibilityService = new FurnitureVisibilityService(furnitureMapper, memberMapper, sharedMapper);
        spaceService = new SpaceDomainService(
                householdMapper, memberMapper, userMapper, roomMapper, furnitureMapper,
                compartmentMapper, itemMapper, activityLogMapper, sharedMapper, visibilityService
        );
        itemService = new ItemDomainService(
                itemMapper, compartmentMapper, furnitureMapper, roomMapper, memberMapper,
                activityLogMapper, spaceService, mock(EmbeddingPort.class),
                null, null, null, visibilityService
        );
        householdService = new HouseholdDomainService(
                householdMapper, memberMapper, inviteMapper, userMapper,
                activityLogMapper, roleCacheService, spaceService, sharedMapper
        );

        when(memberMapper.findRole(HH, OWNER_UID)).thenReturn("OWNER");
        when(memberMapper.findRole(HH, ADMIN_UID)).thenReturn("ADMIN");
        when(memberMapper.findRole(HH, CREATOR_MEMBER_UID)).thenReturn("MEMBER");
        when(memberMapper.findRole(HH, SHARED_VIEWER_UID)).thenReturn("VIEWER");
        when(memberMapper.findRole(HH, UNSHARED_MEMBER_UID)).thenReturn("MEMBER");
        when(memberMapper.findRole(HH, UNSHARED_VIEWER_UID)).thenReturn("VIEWER");
        when(householdMapper.incrementAndGetSnapshotVersion(HH)).thenReturn(15);
    }

    @AfterEach
    void tearDown() {
        HouseholdContext.clear();
    }

    private static FurnitureEntity furniture(long id, String visibility, Long createdBy) {
        FurnitureEntity f = new FurnitureEntity();
        f.setId(id);
        f.setHouseholdId(HH);
        f.setRoomId(101L);
        f.setName("家具" + id);
        f.setShortName("柜" + id);
        f.setTemplateType("drawer_unit");
        f.setPosJson("[0,0.65,-1.5]");
        f.setSizeJson("[1.4,1.3,0.7]");
        f.setRotationY(0);
        f.setVisibility(visibility);
        f.setCreatedBy(createdBy);
        return f;
    }

    private static HouseholdMemberEntity memberEntity(long uid, String role, String name) {
        HouseholdMemberEntity m = new HouseholdMemberEntity();
        m.setHouseholdId(HH);
        m.setUserId(uid);
        m.setRole(role);
        m.setDisplayName(name);
        return m;
    }

    private static CompartmentEntity compartmentEntity(long id, long furId) {
        CompartmentEntity c = new CompartmentEntity();
        c.setId(id);
        c.setHouseholdId(HH);
        c.setFurnitureId(furId);
        c.setName("格" + id);
        c.setKind("drawer");
        return c;
    }

    private static ItemEntity itemEntity(long id, long compId, String name) {
        ItemEntity i = new ItemEntity();
        i.setId(id);
        i.setHouseholdId(HH);
        i.setCompartmentId(compId);
        i.setName(name);
        i.setCategory("日用");
        i.setVersion(1);
        i.setUpdatedBy(OWNER_UID);
        return i;
    }

    @Test
    @DisplayName("单点谓词矩阵：OWNER/ADMIN/创建者/白名单可见受限柜，非共享与 null fail-closed 不可见")
    void visibilityPredicateEnforcesFullRoleAndNullFailClosedMatrix() {
        FurnitureEntity publicFur = furniture(10L, "HOUSEHOLD", OWNER_UID);
        FurnitureEntity restrictedFur = furniture(20L, "RESTRICTED", CREATOR_MEMBER_UID);
        when(sharedMapper.isSharedWithUser(HH, 20L, SHARED_VIEWER_UID)).thenReturn(true);
        when(sharedMapper.isSharedWithUser(HH, 20L, UNSHARED_MEMBER_UID)).thenReturn(false);
        when(sharedMapper.isSharedWithUser(HH, 20L, UNSHARED_VIEWER_UID)).thenReturn(false);

        // null viewerUserId -> fail-closed: HOUSEHOLD visible, RESTRICTED hidden
        assertThat(visibilityService.isFurnitureVisible(HH, publicFur, null)).isTrue();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, null)).isFalse();

        // Non-member -> hidden even for HOUSEHOLD
        assertThat(visibilityService.isFurnitureVisible(HH, publicFur, 999L)).isFalse();

        // HOUSEHOLD -> all members
        for (long uid : List.of(OWNER_UID, ADMIN_UID, CREATOR_MEMBER_UID, SHARED_VIEWER_UID,
                UNSHARED_MEMBER_UID, UNSHARED_VIEWER_UID)) {
            assertThat(visibilityService.isFurnitureVisible(HH, publicFur, uid)).isTrue();
        }

        // RESTRICTED -> OWNER, ADMIN, creator, sharedMember/Viewer visible; unshared rejected
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, OWNER_UID)).isTrue();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, ADMIN_UID)).isTrue();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, CREATOR_MEMBER_UID)).isTrue();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, SHARED_VIEWER_UID)).isTrue();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, UNSHARED_MEMBER_UID)).isFalse();
        assertThat(visibilityService.isFurnitureVisible(HH, restrictedFur, UNSHARED_VIEWER_UID)).isFalse();

        // requireVisibleFurniture -> 404 for foreign/missing, 403 FORBIDDEN for unauthorized
        when(furnitureMapper.selectById(20L)).thenReturn(restrictedFur);
        assertThatThrownBy(() -> visibilityService.requireVisibleFurniture(HH, 20L, UNSHARED_MEMBER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
        assertThatThrownBy(() -> visibilityService.requireVisibleFurniture(HH, 999L, OWNER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    @DisplayName("createFurniture 落库写入 createdBy=creatorUserId 且默认 HOUSEHOLD")
    void createFurniturePersistsCreatedByAndDefaultHouseholdVisibility() {
        RoomEntity room = new RoomEntity();
        room.setId(101L);
        room.setHouseholdId(HH);
        when(roomMapper.selectById(101L)).thenReturn(room);

        var created = spaceService.createFurnitureWithVersion(
                HH, 101L, "私密抽屉柜", "私密柜", "drawer_unit", null, null, 0, "MANUAL", ADMIN_UID);

        assertThat(created.furniture().getCreatedBy()).isEqualTo(ADMIN_UID);
        assertThat(created.furniture().getVisibility()).isEqualTo("HOUSEHOLD");
        verify(furnitureMapper).insert(created.furniture());
    }

    @Test
    @DisplayName("getSnapshot 过滤受限柜/抽屉/物品/动态并按白名单返回 sharedMemberIds")
    void snapshotFiltersRestrictedFurnituresAndLogsAndPopulatesSharedMemberIds() {
        HouseholdEntity hh = new HouseholdEntity();
        hh.setId(HH);
        hh.setName("我的屋企");
        hh.setSnapshotVersion(12);
        when(householdMapper.selectById(HH)).thenReturn(hh);
        when(memberMapper.selectList(any())).thenReturn(List.of(
                memberEntity(OWNER_UID, "OWNER", "我"),
                memberEntity(SHARED_VIEWER_UID, "VIEWER", "访客甲"),
                memberEntity(UNSHARED_VIEWER_UID, "VIEWER", "访客乙")
        ));
        RoomEntity room = new RoomEntity();
        room.setId(101L);
        room.setHouseholdId(HH);
        room.setName("主卧");
        room.setAreaSqm(new BigDecimal("15"));
        room.setWidthM(new BigDecimal("5"));
        room.setDepthM(new BigDecimal("3"));
        room.setSortOrder(0);
        when(roomMapper.selectList(any())).thenReturn(List.of(room));

        FurnitureEntity publicFur = furniture(10L, "HOUSEHOLD", OWNER_UID);
        FurnitureEntity restrictedFur = furniture(20L, "RESTRICTED", ADMIN_UID);
        when(furnitureMapper.selectList(any())).thenReturn(List.of(publicFur, restrictedFur));
        when(compartmentMapper.selectList(any())).thenReturn(List.of(
                compartmentEntity(100L, 10L),
                compartmentEntity(200L, 20L)
        ));
        FurnitureSharedMemberEntity share = new FurnitureSharedMemberEntity();
        share.setFurnitureId(20L);
        share.setHouseholdId(HH);
        share.setUserId(SHARED_VIEWER_UID);
        when(sharedMapper.findByHouseholdId(HH)).thenReturn(List.of(share));
        when(sharedMapper.findSharedFurnitureIdsByUser(HH, UNSHARED_VIEWER_UID)).thenReturn(List.of());
        when(sharedMapper.findSharedFurnitureIdsByUser(HH, SHARED_VIEWER_UID)).thenReturn(List.of(20L));
        when(itemMapper.selectList(any())).thenReturn(List.of(itemEntity(1L, 100L, "公开纸巾")));
        when(activityLogMapper.selectVisibleRecentLogs(
                HH, UNSHARED_VIEWER_UID, HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE, 30))
                .thenReturn(List.of());

        HouseholdSnapshotDto unsharedSnap = spaceService.getSnapshot(HH, UNSHARED_VIEWER_UID, HouseholdRole.VIEWER);
        List<FurnitureDto> unsharedFurs = unsharedSnap.rooms().getFirst().furnitures();
        assertThat(unsharedFurs).extracting(FurnitureDto::id).containsExactly("10");
        assertThat(unsharedFurs.getFirst().visibility()).isEqualTo("HOUSEHOLD");
        assertThat(unsharedFurs.getFirst().sharedMemberIds())
                .containsExactly(OWNER_UID, SHARED_VIEWER_UID, UNSHARED_VIEWER_UID);
        verify(activityLogMapper).selectVisibleRecentLogs(
                HH, UNSHARED_VIEWER_UID, HouseholdDomainService.AUDIT_HOUSEHOLD_DISSOLVE, 30);

        when(itemMapper.selectList(any())).thenReturn(List.of(
                itemEntity(1L, 100L, "公开纸巾"),
                itemEntity(2L, 200L, "受限证件")
        ));
        HouseholdSnapshotDto sharedSnap = spaceService.getSnapshot(HH, SHARED_VIEWER_UID, HouseholdRole.VIEWER);
        List<FurnitureDto> sharedFurs = sharedSnap.rooms().getFirst().furnitures();
        assertThat(sharedFurs).extracting(FurnitureDto::id).containsExactly("10", "20");
        FurnitureDto restrictedDto = sharedFurs.get(1);
        assertThat(restrictedDto.visibility()).isEqualTo("RESTRICTED");
        assertThat(restrictedDto.sharedMemberIds()).containsExactly(SHARED_VIEWER_UID);
    }

    @Test
    @DisplayName("GET/PUT /shares 权限、校验、409 乐观锁及 affectedUserIds 集合")
    void furnitureSharesValidationPermissionsAndOptimisticLock() {
        FurnitureEntity fur = furniture(20L, "HOUSEHOLD", CREATOR_MEMBER_UID);
        when(furnitureMapper.selectById(20L)).thenReturn(fur);
        when(householdMapper.selectById(HH)).thenAnswer(inv -> {
            HouseholdEntity h = new HouseholdEntity();
            h.setId(HH);
            h.setSnapshotVersion(12);
            return h;
        });
        when(memberMapper.selectList(any())).thenReturn(List.of(
                memberEntity(OWNER_UID, "OWNER", "我"),
                memberEntity(ADMIN_UID, "ADMIN", "妈"),
                memberEntity(CREATOR_MEMBER_UID, "MEMBER", "创建者"),
                memberEntity(SHARED_VIEWER_UID, "VIEWER", "访客")
        ));

        // Non-creator MEMBER -> 403 FORBIDDEN
        assertThatThrownBy(() -> spaceService.getFurnitureShares(HH, 20L, UNSHARED_MEMBER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));

        // Demoted creator (MEMBER) -> allowed to GET and PUT shares
        FurnitureSharesDto creatorGet = spaceService.getFurnitureShares(HH, 20L, CREATOR_MEMBER_UID);
        assertThat(creatorGet.visibility()).isEqualTo("HOUSEHOLD");

        // Invalid visibility -> 400
        assertThatThrownBy(() -> spaceService.updateFurnitureShares(
                HH, 20L, OWNER_UID, "PRIVATE", List.of(SHARED_VIEWER_UID), null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        // Non-household member in sharedMemberIds -> 400
        assertThatThrownBy(() -> spaceService.updateFurnitureShares(
                HH, 20L, OWNER_UID, "RESTRICTED", List.of(9999L), null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        // Stale snapshotVersion -> 409 CONFLICT
        when(householdMapper.incrementAndGetSnapshotVersionIfMatches(HH, 10)).thenReturn(null);
        assertThatThrownBy(() -> spaceService.updateFurnitureShares(
                HH, 20L, OWNER_UID, "RESTRICTED", List.of(SHARED_VIEWER_UID), 10))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.CONFLICT));

        // Success -> updates visibility, replaces whitelist, bumps version
        when(householdMapper.incrementAndGetSnapshotVersionIfMatches(HH, 12)).thenReturn(13);
        when(sharedMapper.findSharedUserIds(HH, 20L)).thenReturn(List.of(SHARED_VIEWER_UID));
        var updated = spaceService.updateFurnitureShares(
                HH, 20L, CREATOR_MEMBER_UID, "RESTRICTED", List.of(SHARED_VIEWER_UID, SHARED_VIEWER_UID), 12);

        assertThat(updated.shares().visibility()).isEqualTo("RESTRICTED");
        assertThat(updated.shares().sharedMemberIds()).containsExactly(SHARED_VIEWER_UID);
        assertThat(updated.shares().snapshotVersion()).isEqualTo(13);
        verify(sharedMapper).deleteByFurniture(HH, 20L);
        verify(sharedMapper).insertIgnore(20L, HH, SHARED_VIEWER_UID);
        assertThat(updated.affectedUserIds()).contains(OWNER_UID, ADMIN_UID, CREATOR_MEMBER_UID, SHARED_VIEWER_UID);
    }

    @Test
    @DisplayName("removeMember 与 leaveHousehold 同事务清理 furniture_shared_members 白名单")
    void removeMemberAndLeaveHouseholdCleanSharedWhitelist() {
        when(memberMapper.selectOne(any())).thenReturn(memberEntity(SHARED_VIEWER_UID, "VIEWER", "访客"));
        householdService.removeMember(HH, ADMIN_UID, SHARED_VIEWER_UID);
        verify(sharedMapper).deleteByHouseholdAndUser(HH, SHARED_VIEWER_UID);

        when(memberMapper.selectMemberForUpdate(HH, UNSHARED_MEMBER_UID))
                .thenReturn(memberEntity(UNSHARED_MEMBER_UID, "MEMBER", "退出者"));
        householdService.leaveHousehold(HH, UNSHARED_MEMBER_UID);
        verify(sharedMapper).deleteByHouseholdAndUser(HH, UNSHARED_MEMBER_UID);
    }

    @Test
    @DisplayName("ItemDomainService 读写与 MediaAssetDomainService 均按同一谓词拦截受限柜")
    void itemAndMediaDomainServicesEnforceSinglePointVisibility() {
        FurnitureEntity publicFur = furniture(10L, "HOUSEHOLD", OWNER_UID);
        FurnitureEntity restrictedFurA = furniture(20L, "RESTRICTED", OWNER_UID);
        FurnitureEntity restrictedFurB = furniture(30L, "RESTRICTED", OWNER_UID);
        CompartmentEntity publicComp = compartmentEntity(100L, 10L);
        CompartmentEntity restrictedCompA = compartmentEntity(200L, 20L);
        CompartmentEntity restrictedCompB = compartmentEntity(300L, 30L);

        when(furnitureMapper.selectList(any())).thenReturn(List.of(publicFur, restrictedFurA, restrictedFurB));
        when(furnitureMapper.selectById(10L)).thenReturn(publicFur);
        when(furnitureMapper.selectById(20L)).thenReturn(restrictedFurA);
        when(furnitureMapper.selectById(30L)).thenReturn(restrictedFurB);
        when(compartmentMapper.selectById(100L)).thenReturn(publicComp);
        when(compartmentMapper.selectById(200L)).thenReturn(restrictedCompA);
        when(compartmentMapper.selectById(300L)).thenReturn(restrictedCompB);
        when(sharedMapper.findSharedFurnitureIdsByUser(HH, UNSHARED_MEMBER_UID)).thenReturn(List.of());
        when(sharedMapper.isSharedWithUser(eq(HH), eq(20L), eq(UNSHARED_MEMBER_UID))).thenReturn(false);
        when(sharedMapper.isSharedWithUser(eq(HH), eq(30L), eq(UNSHARED_MEMBER_UID))).thenReturn(false);

        ItemEntity restrictedItem = itemEntity(50L, 200L, "私密护照");
        ItemEntity publicItem = itemEntity(51L, 100L, "公开纸巾");
        when(itemMapper.selectById(50L)).thenReturn(restrictedItem);
        when(itemMapper.selectById(51L)).thenReturn(publicItem);

        // listItems short-circuits when no visible compartments
        when(compartmentMapper.selectList(any())).thenReturn(List.of(publicComp));
        when(itemMapper.selectList(any())).thenReturn(List.of(publicItem));
        List<ItemDto> listRes = itemService.listItems(HH, "all", UNSHARED_MEMBER_UID);
        assertThat(listRes).extracting(ItemDto::id).containsExactly("51");

        // getItem -> 403 FORBIDDEN for unauthorized, 404 for missing
        assertThatThrownBy(() -> itemService.getItem(HH, 50L, UNSHARED_MEMBER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
        assertThatThrownBy(() -> itemService.getItem(HH, 9999L, OWNER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
        assertThat(itemService.getItem(HH, 50L, OWNER_UID).name()).isEqualTo("私密护照");

        // Writes rejected with 403 FORBIDDEN
        assertThatThrownBy(() -> itemService.createItem(
                HH, UNSHARED_MEMBER_UID, 200L, "偷放", "日用", null, null, false))
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
        assertThatThrownBy(() -> itemService.takeItem(HH, 50L, UNSHARED_MEMBER_UID, 1))
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
        assertThatThrownBy(() -> itemService.moveItem(HH, 51L, UNSHARED_MEMBER_UID, 200L, 1))
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));

        // Batch partial failure on restricted compartment
        doAnswer(inv -> {
            ItemEntity e = inv.getArgument(0);
            e.setId(88L);
            return 1;
        }).when(itemMapper).insert(any(ItemEntity.class));
        var batch = itemService.createItemsBatch(HH, UNSHARED_MEMBER_UID, List.of(
                new ItemDomainService.BatchRowCommand(100L, "公开物品", "日用", null, null, false, null, null, 1),
                new ItemDomainService.BatchRowCommand(200L, "越权受限物品", "日用", null, null, false, null, null, 1)
        ));
        assertThat(batch.succeeded()).isEqualTo(1);
        assertThat(batch.failed()).isEqualTo(1);
        assertThat(batch.rows().get(1).errorCode()).isEqualTo("FORBIDDEN");

        // move between two restricted cabinets redacts source furniture name in summary
        when(itemMapper.update(isNull(), any())).thenReturn(1);
        when(memberMapper.selectList(any())).thenReturn(List.of(memberEntity(OWNER_UID, "OWNER", "我")));
        itemService.moveItem(HH, 50L, OWNER_UID, 300L, 1);
        ArgumentCaptor<ActivityLogEntity> logCaptor = ArgumentCaptor.forClass(ActivityLogEntity.class);
        verify(activityLogMapper, org.mockito.Mockito.atLeastOnce()).insert(logCaptor.capture());
        ActivityLogEntity moveLog = logCaptor.getAllValues().getLast();
        assertThat(moveLog.getFurnitureId()).isEqualTo(30L);
        assertThat(moveLog.getSummary()).contains("其他位置").doesNotContain("柜20");

        // MediaAssetDomainService#verifyReadable checks refItemId furniture visibility
        InMemoryMediaAssetLedger ledger = new InMemoryMediaAssetLedger();
        String key = "confirmed/households/1001/202612/secret.jpg";
        ledger.seed(key, HH, 50L, MediaAssetDomainService.STATUS_ACTIVE);
        MediaAssetDomainService mediaService = new MediaAssetDomainService(
                ledger.mapper(), mock(MediaObjectStoragePort.class), itemMapper, compartmentMapper, visibilityService);

        assertThat(mediaService.verifyReadable(HH, key, OWNER_UID)).isEqualTo(key);
        assertThatThrownBy(() -> mediaService.verifyReadable(HH, key, UNSHARED_MEMBER_UID))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.FORBIDDEN));
    }
}
