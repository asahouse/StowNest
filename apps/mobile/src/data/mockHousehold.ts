import { futureIsoDate, type HouseholdSnapshot } from '@/types/spatial';

/**
 * 阶段 0 本地 5 层空间模型 Mock 数据：
 * - 包含「我的屋企 (OWNER)」与「父母家 (MEMBER)」两个屋企，直观演示跨多家庭成员与角色隔离；
 * - 主力家具拆分为多个独立可滑出 Compartment（抽屉/隔层），对齐 docs/02-spatial-schema.md。
 */
export const MOCK_HOUSEHOLDS: HouseholdSnapshot[] = [
  {
    householdId: 1001,
    name: '我的屋企',
    myRole: 'OWNER',
    snapshotVersion: 12,
    members: [
      { userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' },
      { userId: 2, name: '妈妈', initials: '妈', avatarBg: '#5D7759', role: 'ADMIN' },
      { userId: 3, name: '爸爸', initials: '爸', avatarBg: '#556D85', role: 'MEMBER' }
    ],
    rooms: [
      {
        id: 'bedroom',
        name: '主卧',
        areaSqm: 14.5,
        sortOrder: 0,
        size: { w: 5.4, d: 4.8 },
        furnitures: [
          {
            id: 'bed_wardrobe_b',
            roomId: 'bedroom',
            name: '衣柜 B · 换季顶柜',
            shortName: '衣柜 B',
            subtitle: '高处收纳格 · 冬季用品',
            templateType: 'wardrobe_tall',
            pos: [1.35, 1.15, -1.75],
            size: [1.55, 2.3, 0.72],
            rotationY: 0,
            sharedMemberIds: [1, 2],
            compartments: [
              {
                id: 'comp_wb_top',
                furnitureId: 'bed_wardrobe_b',
                parentId: null,
                name: '换季顶柜格',
                kind: 'shelf',
                localOffset: [0, 0.48, 0.02],
                size: [1.32, 0.56, 0.6],
                slideDir: [0, 0, 0.44]
              },
              {
                id: 'comp_wb_mid',
                furnitureId: 'bed_wardrobe_b',
                parentId: null,
                name: '中层挂衣与压袋格',
                kind: 'drawer',
                localOffset: [0, -0.22, 0.02],
                size: [1.32, 0.5, 0.6],
                slideDir: [0, 0, 0.38]
              }
            ]
          },
          {
            id: 'bed_medicine_drawer',
            roomId: 'bedroom',
            name: '衣柜 A · 药箱与日用抽屉',
            shortName: '药箱抽屉',
            subtitle: '双层抽屉 · 家庭共享',
            templateType: 'drawer_unit',
            pos: [-0.3, 0.65, -1.75],
            size: [1.45, 1.3, 0.72],
            rotationY: 0,
            sharedMemberIds: [1, 2, 3],
            compartments: [
              {
                id: 'comp_med_top',
                furnitureId: 'bed_medicine_drawer',
                parentId: null,
                name: '上层常备药格',
                kind: 'drawer',
                localOffset: [0, 0.24, 0.02],
                size: [1.22, 0.36, 0.6],
                slideDir: [0, 0, 0.52]
              },
              {
                id: 'comp_med_bottom',
                furnitureId: 'bed_medicine_drawer',
                parentId: null,
                name: '下层护理囤货格',
                kind: 'drawer',
                localOffset: [0, -0.24, 0.02],
                size: [1.22, 0.36, 0.6],
                slideDir: [0, 0, 0.45]
              }
            ]
          },
          {
            id: 'bed_under_box',
            roomId: 'bedroom',
            name: '床底储物抽屉',
            shortName: '床底箱',
            subtitle: '低频床品与换季',
            templateType: 'bed_storage',
            pos: [-1.15, 0.28, 0.65],
            size: [1.95, 0.56, 2.15],
            rotationY: 0,
            sharedMemberIds: [1],
            compartments: [
              {
                id: 'comp_bed_side',
                furnitureId: 'bed_under_box',
                parentId: null,
                name: '床侧滑出储物箱',
                kind: 'box',
                localOffset: [0, -0.02, 0.02],
                size: [1.05, 0.36, 1.78],
                slideDir: [0.42, 0, 0]
              }
            ]
          },
          {
            id: 'bed_desk_drawer',
            roomId: 'bedroom',
            name: '原木书桌抽屉',
            shortName: '书桌抽屉',
            subtitle: '证件与数码配件',
            templateType: 'desk',
            pos: [1.6, 0.42, 0.95],
            size: [1.25, 0.84, 0.72],
            rotationY: 0,
            sharedMemberIds: [1, 3],
            compartments: [
              {
                id: 'comp_desk_main',
                furnitureId: 'bed_desk_drawer',
                parentId: null,
                name: '重要证件分隔抽屉',
                kind: 'drawer',
                localOffset: [0, 0.14, 0.02],
                size: [1.02, 0.28, 0.58],
                slideDir: [0, 0, 0.38]
              }
            ]
          }
        ]
      },
      {
        id: 'living',
        name: '客厅',
        areaSqm: 22.0,
        sortOrder: 1,
        size: { w: 6.0, d: 5.0 },
        furnitures: [
          {
            id: 'liv_entry_cab',
            roomId: 'living',
            name: '玄关柜 · 出门随手抽屉',
            shortName: '玄关柜',
            subtitle: '钥匙、雨具与清洁',
            templateType: 'wardrobe_tall',
            pos: [-1.9, 1.05, -1.8],
            size: [1.3, 2.1, 0.65],
            rotationY: 0,
            sharedMemberIds: [1, 2, 3],
            compartments: [
              {
                id: 'comp_entry_mid',
                furnitureId: 'liv_entry_cab',
                parentId: null,
                name: '出门随手抽屉',
                kind: 'drawer',
                localOffset: [0, 0.2, 0.02],
                size: [1.08, 0.38, 0.55],
                slideDir: [0, 0, 0.45]
              }
            ]
          },
          {
            id: 'liv_sideboard',
            roomId: 'living',
            name: '餐边囤货柜',
            shortName: '餐边柜',
            subtitle: '咖啡、零食与纸品囤货',
            templateType: 'drawer_unit',
            pos: [0.85, 0.58, -1.8],
            size: [2.1, 1.16, 0.68],
            rotationY: 0,
            sharedMemberIds: [1, 2],
            compartments: [
              {
                id: 'comp_side_top',
                furnitureId: 'liv_sideboard',
                parentId: null,
                name: '咖啡饮品抽屉',
                kind: 'drawer',
                localOffset: [0, 0.22, 0.02],
                size: [1.78, 0.34, 0.56],
                slideDir: [0, 0, 0.48]
              },
              {
                id: 'comp_side_bottom',
                furnitureId: 'liv_sideboard',
                parentId: null,
                name: '日用纸品囤货仓',
                kind: 'drawer',
                localOffset: [0, -0.22, 0.02],
                size: [1.78, 0.36, 0.56],
                slideDir: [0, 0, 0.4]
              }
            ]
          },
          {
            id: 'liv_tv_console',
            roomId: 'living',
            name: '客厅电视矮柜',
            shortName: '电视柜',
            subtitle: '游戏机、电池与工具箱',
            templateType: 'low_console',
            pos: [0.3, 0.34, 1.35],
            size: [2.4, 0.68, 0.65],
            rotationY: 180,
            sharedMemberIds: [1, 3],
            compartments: [
              {
                id: 'comp_tv_tools',
                furnitureId: 'liv_tv_console',
                parentId: null,
                name: '电池与精密工具抽',
                kind: 'drawer',
                localOffset: [0, 0.02, 0.02],
                size: [1.96, 0.34, 0.54],
                slideDir: [0, 0, -0.4]
              }
            ]
          }
        ]
      },
      {
        id: 'kitchen',
        name: '厨房',
        areaSqm: 7.8,
        sortOrder: 2,
        size: { w: 4.8, d: 4.4 },
        furnitures: [
          {
            id: 'kit_wall_cab',
            roomId: 'kitchen',
            name: '厨房吊柜 · 干货烘焙区',
            shortName: '干货吊柜',
            subtitle: '面粉、菌菇与意面',
            templateType: 'wall_cabinet',
            pos: [-0.35, 1.75, -1.55],
            size: [2.3, 0.88, 0.55],
            rotationY: 0,
            sharedMemberIds: [2, 1],
            compartments: [
              {
                id: 'comp_kit_dry',
                furnitureId: 'kit_wall_cab',
                parentId: null,
                name: '干货与烘焙分层',
                kind: 'shelf',
                localOffset: [0, 0, 0.02],
                size: [1.94, 0.42, 0.46],
                slideDir: [0, 0, 0.38]
              }
            ]
          },
          {
            id: 'kit_base_drawer',
            roomId: 'kitchen',
            name: '地柜 · 调味与保鲜抽屉',
            shortName: '调味抽屉',
            subtitle: '常用酱油、油品与保鲜膜',
            templateType: 'drawer_unit',
            pos: [-0.35, 0.48, -1.45],
            size: [2.3, 0.96, 0.72],
            rotationY: 0,
            sharedMemberIds: [2, 3, 1],
            compartments: [
              {
                id: 'comp_kit_oil',
                furnitureId: 'kit_base_drawer',
                parentId: null,
                name: '调味拉篮',
                kind: 'drawer',
                localOffset: [0, 0, 0.02],
                size: [1.92, 0.4, 0.6],
                slideDir: [0, 0, 0.46]
              }
            ]
          },
          {
            id: 'kit_pantry_tower',
            roomId: 'kitchen',
            name: '高身食品囤货柜',
            shortName: '高身囤货柜',
            subtitle: '饮品与大包装粮油',
            templateType: 'wardrobe_tall',
            pos: [1.45, 1.1, -1.45],
            size: [0.95, 2.2, 0.72],
            rotationY: 0,
            sharedMemberIds: [2, 1],
            compartments: [
              {
                id: 'comp_kit_drink',
                furnitureId: 'kit_pantry_tower',
                parentId: null,
                name: '饮品整箱抽拉层',
                kind: 'drawer',
                localOffset: [0, 0.25, 0.02],
                size: [0.78, 0.48, 0.6],
                slideDir: [0, 0, 0.44]
              }
            ]
          }
        ]
      }
    ],
    items: [
      { id: 'i1', householdId: 1001, compartmentId: 'comp_med_top', name: '布洛芬缓释胶囊', category: '药品', icon: 'pill', quantity: 1, expireAt: futureIsoDate(14), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i2', householdId: 1001, compartmentId: 'comp_med_top', name: '每日复合维生素', category: '保健', icon: 'heart-pulse', quantity: 1, expireAt: futureIsoDate(24), seasonal: false, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i3', householdId: 1001, compartmentId: 'comp_med_bottom', name: '防水透气创可贴', category: '日用', icon: 'bandage', quantity: 2, expireAt: futureIsoDate(180), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i4', householdId: 1001, compartmentId: 'comp_wb_top', name: '长款防风羽绒服', category: '冬装', icon: 'shirt', quantity: 1, expireAt: null, seasonal: true, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i5', householdId: 1001, compartmentId: 'comp_wb_top', name: '澳洲羊毛冬被', category: '床品', icon: 'layers', quantity: 1, expireAt: null, seasonal: true, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i6', householdId: 1001, compartmentId: 'comp_wb_mid', name: '真空压缩收纳袋 (4个)', category: '收纳', icon: 'package', quantity: 4, expireAt: null, seasonal: true, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i7', householdId: 1001, compartmentId: 'comp_bed_side', name: '冬季羊绒围巾与手套', category: '配饰', icon: 'snowflake', quantity: 2, expireAt: null, seasonal: true, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i8', householdId: 1001, compartmentId: 'comp_bed_side', name: '备用纯棉四件套', category: '床品', icon: 'bed-double', quantity: 1, expireAt: null, seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i9', householdId: 1001, compartmentId: 'comp_desk_main', name: '护照与港澳通行证', category: '证件', icon: 'book-open', quantity: 2, expireAt: null, seasonal: false, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i10', householdId: 1001, compartmentId: 'comp_desk_main', name: '家用剪刀与封箱胶带', category: '工具', icon: 'scissors', quantity: 1, expireAt: null, seasonal: false, takenByName: '爸爸', updatedByName: '爸爸', version: 2 },
      { id: 'i11', householdId: 1001, compartmentId: 'comp_entry_mid', name: '备用家门钥匙', category: '钥匙', icon: 'key-round', quantity: 1, expireAt: null, seasonal: false, takenByName: null, updatedByName: '爸爸', version: 1 },
      { id: 'i12', householdId: 1001, compartmentId: 'comp_entry_mid', name: '便携酒精消毒湿巾', category: '清洁', icon: 'sparkles', quantity: 3, expireAt: futureIsoDate(18), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i13', householdId: 1001, compartmentId: 'comp_side_top', name: '浅烘挂耳咖啡礼盒', category: '饮品', icon: 'coffee', quantity: 1, expireAt: futureIsoDate(9), seasonal: false, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'i14', householdId: 1001, compartmentId: 'comp_side_bottom', name: '原味抽纸整箱 (18包)', category: '囤货', icon: 'package-open', quantity: 1, expireAt: null, seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i15', householdId: 1001, compartmentId: 'comp_tv_tools', name: '五号/七号碱性电池', category: '数码', icon: 'battery-charging', quantity: 12, expireAt: futureIsoDate(320), seasonal: false, takenByName: null, updatedByName: '爸爸', version: 1 },
      { id: 'i16', householdId: 1001, compartmentId: 'comp_tv_tools', name: '家用精密螺丝刀套装', category: '工具', icon: 'wrench', quantity: 1, expireAt: null, seasonal: false, takenByName: null, updatedByName: '爸爸', version: 1 },
      { id: 'i17', householdId: 1001, compartmentId: 'comp_kit_dry', name: '烘焙低筋面粉 (500g)', category: '烘焙', icon: 'wheat', quantity: 1, expireAt: futureIsoDate(12), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i18', householdId: 1001, compartmentId: 'comp_kit_dry', name: '花菇干货礼盒', category: '干货', icon: 'soup', quantity: 1, expireAt: futureIsoDate(20), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i19', householdId: 1001, compartmentId: 'comp_kit_oil', name: '特级初榨橄榄油', category: '调味', icon: 'droplet', quantity: 1, expireAt: futureIsoDate(65), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'i20', householdId: 1001, compartmentId: 'comp_kit_drink', name: '无糖乌龙茶 (整箱)', category: '饮品', icon: 'cup-soda', quantity: 1, expireAt: futureIsoDate(26), seasonal: false, takenByName: null, updatedByName: '我', version: 1 }
    ],
    logs: [
      { id: 'l1', time: '18 分钟前', member: '爸爸', action: '拿走了「家用剪刀与封箱胶带」', roomLabel: '主卧 · 书桌抽屉' },
      { id: 'l2', time: '2 小时前', member: '妈妈', action: '更新了「布洛芬缓释胶囊」保质期', roomLabel: '主卧 · 药箱抽屉' },
      { id: 'l3', time: '昨天', member: '我', action: '收纳了「长款防风羽绒服」并标记换季', roomLabel: '主卧 · 衣柜 B' }
    ]
  },
  {
    householdId: 1002,
    name: '父母家',
    myRole: 'MEMBER',
    snapshotVersion: 5,
    members: [
      { userId: 2, name: '妈妈', initials: '妈', avatarBg: '#5D7759', role: 'OWNER' },
      { userId: 3, name: '爸爸', initials: '爸', avatarBg: '#556D85', role: 'ADMIN' },
      { userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'MEMBER' }
    ],
    rooms: [
      {
        id: 'parents_living',
        name: '客厅',
        areaSqm: 26.0,
        sortOrder: 0,
        size: { w: 5.8, d: 4.8 },
        furnitures: [
          {
            id: 'p_med_cabinet',
            roomId: 'parents_living',
            name: '客厅茶水药箱柜',
            shortName: '父母药箱',
            subtitle: '血压计与常备药',
            templateType: 'drawer_unit',
            pos: [-0.8, 0.58, -1.65],
            size: [1.6, 1.16, 0.7],
            rotationY: 0,
            sharedMemberIds: [2, 3, 1],
            compartments: [
              {
                id: 'comp_p_med',
                furnitureId: 'p_med_cabinet',
                parentId: null,
                name: '血压与慢性病药格',
                kind: 'drawer',
                localOffset: [0, 0.16, 0.02],
                size: [1.35, 0.36, 0.58],
                slideDir: [0, 0, 0.46]
              }
            ]
          },
          {
            id: 'p_tea_sideboard',
            roomId: 'parents_living',
            name: '陈皮茶叶边柜',
            shortName: '茶叶边柜',
            subtitle: '礼盒与干货',
            templateType: 'low_console',
            pos: [1.25, 0.38, -1.65],
            size: [1.8, 0.76, 0.68],
            rotationY: 0,
            sharedMemberIds: [2, 1],
            compartments: [
              {
                id: 'comp_p_tea',
                furnitureId: 'p_tea_sideboard',
                parentId: null,
                name: '普洱与新会陈皮格',
                kind: 'drawer',
                localOffset: [0, 0.04, 0.02],
                size: [1.46, 0.34, 0.56],
                slideDir: [0, 0, 0.42]
              }
            ]
          }
        ]
      },
      {
        id: 'parents_balcony',
        name: '阳台',
        areaSqm: 8.5,
        sortOrder: 1,
        size: { w: 4.4, d: 3.8 },
        furnitures: [
          {
            id: 'p_balcony_tall',
            roomId: 'parents_balcony',
            name: '阳台家政收纳高柜',
            shortName: '家政高柜',
            subtitle: '洗衣凝珠与五金工具',
            templateType: 'wardrobe_tall',
            pos: [0.0, 1.05, -1.35],
            size: [1.4, 2.1, 0.68],
            rotationY: 0,
            sharedMemberIds: [2, 3, 1],
            compartments: [
              {
                id: 'comp_p_clean',
                furnitureId: 'p_balcony_tall',
                parentId: null,
                name: '清洁囤货中格',
                kind: 'drawer',
                localOffset: [0, 0.18, 0.02],
                size: [1.16, 0.42, 0.56],
                slideDir: [0, 0, 0.42]
              }
            ]
          }
        ]
      }
    ],
    items: [
      { id: 'pi1', householdId: 1002, compartmentId: 'comp_p_med', name: '电子臂式血压计', category: '医疗', icon: 'heart-pulse', quantity: 1, expireAt: null, seasonal: false, takenByName: null, updatedByName: '爸爸', version: 1 },
      { id: 'pi2', householdId: 1002, compartmentId: 'comp_p_med', name: '阿司匹林肠溶片', category: '药品', icon: 'pill', quantity: 1, expireAt: futureIsoDate(16), seasonal: false, takenByName: null, updatedByName: '我', version: 1 },
      { id: 'pi3', householdId: 1002, compartmentId: 'comp_p_tea', name: '十年新会老陈皮', category: '干货', icon: 'coffee', quantity: 2, expireAt: null, seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 },
      { id: 'pi4', householdId: 1002, compartmentId: 'comp_p_clean', name: '洗衣凝珠补充装', category: '清洁', icon: 'sparkles', quantity: 3, expireAt: futureIsoDate(22), seasonal: false, takenByName: null, updatedByName: '妈妈', version: 1 }
    ],
    logs: [
      { id: 'pl1', time: '昨天', member: '我', action: '帮忙核对了「阿司匹林肠溶片」有效期', roomLabel: '父母家客厅 · 父母药箱' }
    ]
  }
];
