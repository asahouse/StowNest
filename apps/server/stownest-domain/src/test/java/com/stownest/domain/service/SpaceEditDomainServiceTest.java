package com.stownest.domain.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.metadata.TableInfoHelper;
import com.stownest.common.exception.BizException;
import com.stownest.common.exception.ErrorCode;
import com.stownest.domain.entity.CompartmentEntity;
import com.stownest.domain.entity.FurnitureEntity;
import com.stownest.domain.entity.HouseholdEntity;
import com.stownest.domain.entity.RoomEntity;
import com.stownest.domain.mapper.ActivityLogMapper;
import com.stownest.domain.mapper.CompartmentMapper;
import com.stownest.domain.mapper.FurnitureMapper;
import com.stownest.domain.mapper.HouseholdMapper;
import com.stownest.domain.mapper.HouseholdMemberMapper;
import com.stownest.domain.mapper.ItemMapper;
import com.stownest.domain.mapper.RoomMapper;
import com.stownest.domain.mapper.UserMapper;
import org.apache.ibatis.builder.MapperBuilderAssistant;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * PKG-03 空间编辑领域逻辑单测：房间 / 家具 / 抽屉 CRUD、90° 旋转校验、级联删除与重排。
 * 级联本身由数据库外键 `ON DELETE CASCADE` 保证（V1 schema），这里断言业务层确实调用了
 * deleteById 且只递增一次快照版本 —— 也就是说没有第二套手写级联/孤儿残留逻辑。
 */
class SpaceEditDomainServiceTest {

    private HouseholdMapper householdMapper;
    private RoomMapper roomMapper;
    private FurnitureMapper furnitureMapper;
    private CompartmentMapper compartmentMapper;
    private SpaceDomainService service;

    @BeforeAll
    static void initMybatisPlusCache() {
        MapperBuilderAssistant assistant = new MapperBuilderAssistant(new MybatisConfiguration(), "");
        TableInfoHelper.initTableInfo(assistant, RoomEntity.class);
        TableInfoHelper.initTableInfo(assistant, FurnitureEntity.class);
        TableInfoHelper.initTableInfo(assistant, CompartmentEntity.class);
        TableInfoHelper.initTableInfo(assistant, HouseholdEntity.class);
    }

    @BeforeEach
    void setUp() {
        householdMapper = mock(HouseholdMapper.class);
        roomMapper = mock(RoomMapper.class);
        furnitureMapper = mock(FurnitureMapper.class);
        compartmentMapper = mock(CompartmentMapper.class);
        service = new SpaceDomainService(
                householdMapper,
                mock(HouseholdMemberMapper.class),
                mock(UserMapper.class),
                roomMapper,
                furnitureMapper,
                compartmentMapper,
                mock(ItemMapper.class),
                mock(ActivityLogMapper.class)
        );
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);
    }

    private RoomEntity room(Long id, Long householdId) {
        RoomEntity room = new RoomEntity();
        room.setId(id);
        room.setHouseholdId(householdId);
        room.setCode("room_" + id);
        room.setName("主卧");
        room.setWidthM(new BigDecimal("5.00"));
        room.setDepthM(new BigDecimal("4.50"));
        room.setAreaSqm(new BigDecimal("22.50"));
        room.setSortOrder(0);
        return room;
    }

    private FurnitureEntity furniture(Long id, Long householdId, Long roomId) {
        FurnitureEntity furniture = new FurnitureEntity();
        furniture.setId(id);
        furniture.setHouseholdId(householdId);
        furniture.setRoomId(roomId);
        furniture.setName("衣柜 A");
        furniture.setShortName("衣柜");
        furniture.setTemplateType("drawer_unit");
        furniture.setPosJson("[-0.3,0.65,-1.75]");
        furniture.setSizeJson("[1.45,1.3,0.72]");
        furniture.setRotationY(0);
        return furniture;
    }

    @Test
    void updateRoomRecomputesAreaAndBumpsSnapshotVersion() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));

        var result = service.updateRoom(
                1001L, 7L, " 主卧套间 ", new BigDecimal("6.0"), new BigDecimal("5.0"), null);

        assertThat(result.room().getName()).isEqualTo("主卧套间");
        assertThat(result.room().getWidthM()).isEqualByComparingTo("6.0");
        assertThat(result.room().getDepthM()).isEqualByComparingTo("5.0");
        assertThat(result.room().getAreaSqm()).isEqualByComparingTo("30.00");
        assertThat(result.snapshotVersion()).isEqualTo(13);
        verify(roomMapper).updateById(result.room());
    }

    @Test
    void updateRoomRejectsBlankNameAndCrossHouseholdRoom() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        assertThatThrownBy(() -> service.updateRoom(1001L, 7L, "   ", null, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        when(roomMapper.selectById(8L)).thenReturn(room(8L, 2002L));
        assertThatThrownBy(() -> service.updateRoom(1001L, 8L, "别人家", null, null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    @DisplayName("Q10 layoutSource：新建房间未传默认 MANUAL，显式 ESTIMATED/SCANNED 落库，非法值 400 且不写入")
    void createRoomPersistsLayoutSourceAndRejectsInvalidEnum() {
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);

        RoomEntity defaultRoom = service.createRoom(1001L, "主卧", null, null, null);
        assertThat(defaultRoom.getLayoutSource()).isEqualTo("MANUAL");
        verify(roomMapper).insert(defaultRoom);

        RoomEntity estimatedRoom = service.createRoom(1001L, "估算房间", new BigDecimal("4.2"), new BigDecimal("3.6"), "ESTIMATED");
        assertThat(estimatedRoom.getLayoutSource()).isEqualTo("ESTIMATED");

        RoomEntity scannedRoom = service.createRoom(1001L, "扫描房间", null, null, "SCANNED");
        assertThat(scannedRoom.getLayoutSource()).isEqualTo("SCANNED");

        assertThatThrownBy(() -> service.createRoom(1001L, "非法来源", null, null, "AUTO"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        assertThatThrownBy(() -> service.createRoom(1001L, "空白来源", null, null, "  "))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        // 非法枚举不得落库：只发生过上面 3 次 insert（最后一次断言已调 2 次失败，共 3 次成功）
        verify(roomMapper, times(3)).insert(any(RoomEntity.class));
    }

    @Test
    @DisplayName("Q10 layoutSource：手工 PATCH 房间不传时回到 MANUAL，显式传入则保留对应枚举")
    void updateRoomWritesManualWhenLayoutSourceOmittedAndKeepsExplicitValue() {
        RoomEntity existing = room(7L, 1001L);
        existing.setLayoutSource("SCANNED");
        when(roomMapper.selectById(7L)).thenReturn(existing);

        // 手工修改几何但不传 layoutSource：来源表示最后写入来源，必须重新落 MANUAL
        var manualResult = service.updateRoom(
                1001L, 7L, null, new BigDecimal("6.0"), null, null);
        assertThat(manualResult.room().getLayoutSource()).isEqualTo("MANUAL");

        // 显式传入 ESTIMATED：保留导入来源
        var estimatedResult = service.updateRoom(
                1001L, 7L, null, null, null, "ESTIMATED");
        assertThat(estimatedResult.room().getLayoutSource()).isEqualTo("ESTIMATED");

        assertThatThrownBy(() -> service.updateRoom(1001L, 7L, null, null, null, "BOGUS"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    @DisplayName("Q10 layoutSource：新建家具默认 MANUAL / 显式 SCANNED 落库 / 非法值 400")
    void createFurniturePersistsLayoutSourceAndRejectsInvalidEnum() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);

        FurnitureEntity defaultFur = service.createFurniture(
                1001L, 7L, "衣柜", null, "wardrobe_tall", null, null, null);
        assertThat(defaultFur.getLayoutSource()).isEqualTo("MANUAL");

        FurnitureEntity scannedFur = service.createFurniture(
                1001L, 7L, "扫描柜", null, "drawer_unit",
                List.of(0.0, 0.65, -1.5), List.of(1.4, 1.3, 0.72), "SCANNED");
        assertThat(scannedFur.getLayoutSource()).isEqualTo("SCANNED");

        assertThatThrownBy(() -> service.createFurniture(
                1001L, 7L, "非法柜", null, "drawer_unit", null, null, "UNKNOWN"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(furnitureMapper, times(2)).insert(any(FurnitureEntity.class));
    }

    @Test
    @DisplayName("Q13 吊柜 wall_cabinet 缺省坐标悬空 y=1.75（h=0.88 时 y-h/2≥0），落地家具默认坐标不变")
    void createFurnitureUsesWallMountedDefaultYForWallCabinet() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);

        FurnitureEntity wallCabinet = service.createFurniture(
                1001L, 7L, "厨房吊柜", "吊柜", "wall_cabinet", null, null, null);
        assertThat(wallCabinet.getPosJson()).contains("1.75");
        assertThat(wallCabinet.getSizeJson()).contains("2.3").contains("0.88").contains("0.55");
        assertThat(wallCabinet.getLayoutSource()).isEqualTo("MANUAL");

        FurnitureEntity floorCabinet = service.createFurniture(
                1001L, 7L, "抽屉柜", "抽屉柜", "drawer_unit", null, null, null);
        assertThat(floorCabinet.getPosJson()).contains("0.65");
    }

    @Test
    @DisplayName("Q14 rotationY：创建家具不传缺省 0，显式 90 落库，非法 45 返回 400 且不写入（架构评审 B1 must-fix）")
    void createFurniturePersistsRotationYAndRejectsInvalidAngle() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);

        FurnitureEntity defaultFur = service.createFurniture(
                1001L, 7L, "默认朝向柜", null, "drawer_unit", null, null, null, null);
        assertThat(defaultFur.getRotationY()).isZero();

        FurnitureEntity rotatedFur = service.createFurniture(
                1001L, 7L, "旋转九十度柜", null, "drawer_unit",
                List.of(0.0, 0.65, -1.5), List.of(1.4, 1.3, 0.72), 90, "MANUAL");
        assertThat(rotatedFur.getRotationY()).isEqualTo(90);

        assertThatThrownBy(() -> service.createFurniture(
                1001L, 7L, "非法角度柜", null, "drawer_unit", null, null, 45, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(furnitureMapper, times(2)).insert(any(FurnitureEntity.class));
    }

    @Test
    @DisplayName("Q10 layoutSource：手工 PATCH 家具不传时回到 MANUAL，显式传入则保留，非法值 400")
    void updateFurnitureWritesManualWhenLayoutSourceOmittedAndKeepsExplicitValue() {
        FurnitureEntity existing = furniture(21L, 1001L, 7L);
        existing.setLayoutSource("ESTIMATED");
        when(furnitureMapper.selectById(21L)).thenReturn(existing);
        when(householdMapper.incrementAndGetSnapshotVersion(anyLong())).thenReturn(13);

        var manualResult = service.updateFurniture(
                1001L, 21L, null, null, List.of(0.5, 0.65, -1.5), null, null, null);
        assertThat(manualResult.furniture().getLayoutSource()).isEqualTo("MANUAL");

        var explicitResult = service.updateFurniture(
                1001L, 21L, "扫描柜", null, null, null, null, "SCANNED");
        assertThat(explicitResult.furniture().getLayoutSource()).isEqualTo("SCANNED");

        assertThatThrownBy(() -> service.updateFurniture(
                1001L, 21L, null, null, null, null, null, "manual"))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    @DisplayName("Q10 layoutSource：快照回读把 NULL 归一为 MANUAL（历史数据不出现 null 来源）")
    void readLayoutSourceNormalizesNullToManual() {
        assertThat(SpaceDomainService.readLayoutSource(null)).isEqualTo("MANUAL");
        assertThat(SpaceDomainService.readLayoutSource("MANUAL")).isEqualTo("MANUAL");
        assertThat(SpaceDomainService.readLayoutSource("ESTIMATED")).isEqualTo("ESTIMATED");
        assertThat(SpaceDomainService.readLayoutSource("SCANNED")).isEqualTo("SCANNED");
    }

    @Test
    void updateFurnitureAcceptsOnlyRightAngleRotations() {
        FurnitureEntity furniture = furniture(21L, 1001L, 7L);
        when(furnitureMapper.selectById(21L)).thenReturn(furniture);

        var rotated = service.updateFurniture(
                1001L, 21L, null, null, null, null, 90, null);
        assertThat(rotated.furniture().getRotationY()).isEqualTo(90);
        verify(furnitureMapper).updateById(furniture);

        assertThatThrownBy(() -> service.updateFurniture(
                1001L, 21L, null, null, null, null, 45, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }

    @Test
    void updateFurniturePersistsSnappedPositionAndSize() {
        FurnitureEntity furniture = furniture(21L, 1001L, 7L);
        when(furnitureMapper.selectById(21L)).thenReturn(furniture);

        var result = service.updateFurniture(
                1001L, 21L, null, null,
                List.of(1.25, 0.65, -1.72),
                List.of(1.5, 1.4, 0.8),
                null,
                null);

        assertThat(result.furniture().getPosJson()).contains("1.25").contains("-1.72");
        assertThat(result.furniture().getSizeJson()).contains("1.5").contains("1.4");
    }

    @Test
    void deleteRoomAndFurnitureDelegateToForeignKeyCascade() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        when(roomMapper.selectCount(any())).thenReturn(2L);
        when(furnitureMapper.selectById(21L)).thenReturn(furniture(21L, 1001L, 7L));

        assertThat(service.deleteRoom(1001L, 7L)).isEqualTo(13);
        assertThat(service.deleteFurniture(1001L, 21L)).isEqualTo(13);

        // 业务层只删「根」，家具/抽屉/物品由 DB 外键级联，不会手写第二套级联造成遗漏。
        verify(roomMapper).deleteById(7L);
        verify(furnitureMapper).deleteById(21L);
        verify(compartmentMapper, never()).deleteById(anyLong());
    }

    @Test
    void createCompartmentUsesDefaultsAndAppendsSortOrder() {
        FurnitureEntity furniture = furniture(21L, 1001L, 7L);
        when(furnitureMapper.selectById(21L)).thenReturn(furniture);
        when(compartmentMapper.selectCount(any())).thenReturn(2L);

        CompartmentEntity created = service.createCompartment(
                1001L, 21L, " 常用工具抽 ", null, null, null, null);

        assertThat(created.getName()).isEqualTo("常用工具抽");
        assertThat(created.getKind()).isEqualTo("drawer");
        assertThat(created.getSortOrder()).isEqualTo(2);
        assertThat(created.getLocalOffsetJson()).isEqualTo("[0.0,0.0,0.02]");
        assertThat(created.getSlideDirJson()).isEqualTo("[0.0,0.0,0.45]");
        verify(compartmentMapper).insert(created);
    }

    @Test
    void deleteCompartmentCascadesItemsThroughDatabase() {
        CompartmentEntity comp = new CompartmentEntity();
        comp.setId(31L);
        comp.setHouseholdId(1001L);
        comp.setFurnitureId(21L);
        when(compartmentMapper.selectById(31L)).thenReturn(comp);

        assertThat(service.deleteCompartment(1001L, 31L)).isEqualTo(13);
        verify(compartmentMapper).deleteById(31L);
        verify(compartmentMapper, times(1)).deleteById(anyLong());
    }

    @Test
    void deleteLastRoomIsRejected() {
        when(roomMapper.selectById(7L)).thenReturn(room(7L, 1001L));
        when(roomMapper.selectCount(any())).thenReturn(1L);

        assertThatThrownBy(() -> service.deleteRoom(1001L, 7L))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
        verify(roomMapper, never()).deleteById(7L);
    }

    @Test
    void reorderRoomsRequiresCompleteSet() {
        when(roomMapper.selectList(any())).thenReturn(List.of(room(7L, 1001L), room(8L, 1001L)));

        assertThatThrownBy(() -> service.reorderRooms(1001L, List.of(7L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        assertThat(service.reorderRooms(1001L, List.of(8L, 7L))).isEqualTo(13);
        verify(roomMapper, times(2)).updateById(any(RoomEntity.class));
    }

    @Test
    void reorderCompartmentsRejectsForeignIds() {
        when(furnitureMapper.selectById(21L)).thenReturn(furniture(21L, 1001L, 7L));
        CompartmentEntity a = new CompartmentEntity();
        a.setId(31L);
        a.setHouseholdId(1001L);
        a.setFurnitureId(21L);
        when(compartmentMapper.selectList(any())).thenReturn(List.of(a));

        assertThatThrownBy(() -> service.reorderCompartments(1001L, 21L, List.of(99L)))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));
    }
}
