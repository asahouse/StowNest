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
                1001L, 7L, " 主卧套间 ", new BigDecimal("6.0"), new BigDecimal("5.0"));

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
        assertThatThrownBy(() -> service.updateRoom(1001L, 7L, "   ", null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.BAD_REQUEST));

        when(roomMapper.selectById(8L)).thenReturn(room(8L, 2002L));
        assertThatThrownBy(() -> service.updateRoom(1001L, 8L, "别人家", null, null))
                .isInstanceOf(BizException.class)
                .satisfies(ex -> assertThat(((BizException) ex).getErrorCode()).isEqualTo(ErrorCode.RESOURCE_NOT_FOUND));
    }

    @Test
    void updateFurnitureAcceptsOnlyRightAngleRotations() {
        FurnitureEntity furniture = furniture(21L, 1001L, 7L);
        when(furnitureMapper.selectById(21L)).thenReturn(furniture);

        var rotated = service.updateFurniture(
                1001L, 21L, null, null, null, null, 90);
        assertThat(rotated.furniture().getRotationY()).isEqualTo(90);
        verify(furnitureMapper).updateById(furniture);

        assertThatThrownBy(() -> service.updateFurniture(
                1001L, 21L, null, null, null, null, 45))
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
