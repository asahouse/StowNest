-- StowNest Phase 1 Seed Data: 3 Users + 2 Cross-Membership Households + Full 5-Layer Space
-- 预置密码均为 stownest123 (SHA-256 of "stownest-salt-v1:stownest123")
INSERT INTO users (id, username, phone, email, nickname, avatar_bg, password_hash, status)
VALUES
    (1, 'demo', '13800000001', 'demo@stownest.local', '我', '#D46B43', '093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5', 1),
    (2, 'mom',  '13800000002', 'mom@stownest.local',  '妈妈', '#8FA38B', '093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5', 1),
    (3, 'dad',  '13800000003', 'dad@stownest.local',  '爸爸', '#6C849C', '093a83ddc9d238fa31d21c64dc750db7f7ad69feb5eaac8a81a51645a78120b5', 1);

-- 2 个交叉归属屋企
INSERT INTO households (id, name, owner_user_id, snapshot_version)
VALUES
    (1001, '我的屋企', 1, 12),
    (1002, '父母家',   2, 5);

INSERT INTO household_members (id, household_id, user_id, role, display_name)
VALUES
    (1, 1001, 1, 'OWNER',  '我'),
    (2, 1001, 2, 'ADMIN',  '妈妈'),
    (3, 1001, 3, 'MEMBER', '爸爸'),
    (4, 1002, 2, 'OWNER',  '妈妈'),
    (5, 1002, 3, 'ADMIN',  '爸爸'),
    (6, 1002, 1, 'MEMBER', '我');

-- 房间（1001: 主卧/客厅/厨房；1002: 客厅/阳台）
INSERT INTO rooms (id, household_id, code, name, area_sqm, width_m, depth_m, sort_order)
VALUES
    (101, 1001, 'bedroom',         '主卧', 14.50, 5.40, 4.80, 0),
    (102, 1001, 'living',          '客厅', 22.00, 6.00, 5.00, 1),
    (103, 1001, 'kitchen',         '厨房',  7.80, 4.80, 4.40, 2),
    (201, 1002, 'parents_living',  '客厅', 26.00, 5.80, 4.80, 0),
    (202, 1002, 'parents_balcony', '阳台',  8.50, 4.40, 3.80, 1);

-- 家具
INSERT INTO furnitures (id, household_id, room_id, name, short_name, subtitle, template_type, pos_json, size_json, rotation_y)
VALUES
    (1001, 1001, 101, '衣柜 B · 换季顶柜',       '衣柜 B',   '高处收纳格 · 冬季用品', 'wardrobe_tall', '[1.35, 1.15, -1.75]',  '[1.55, 2.30, 0.72]', 0),
    (1002, 1001, 101, '衣柜 A · 药箱与日用抽屉', '药箱抽屉', '双层抽屉 · 家庭共享',   'drawer_unit',   '[-0.30, 0.65, -1.75]', '[1.45, 1.30, 0.72]', 0),
    (1003, 1001, 101, '床底储物抽屉',            '床底箱',   '低频床品与换季',        'bed_storage',   '[-1.15, 0.28, 0.65]',  '[1.95, 0.56, 2.15]', 0),
    (1004, 1001, 101, '原木书桌抽屉',            '书桌抽屉', '证件与数码配件',        'desk',          '[1.60, 0.42, 0.95]',   '[1.25, 0.84, 0.72]', 0),
    (1005, 1001, 102, '玄关柜 · 出门随手抽屉',   '玄关柜',   '钥匙、雨具与清洁',      'wardrobe_tall', '[-1.90, 1.05, -1.80]', '[1.30, 2.10, 0.65]', 0),
    (1006, 1001, 102, '餐边囤货柜',              '餐边柜',   '咖啡、零食与纸品囤货',  'drawer_unit',   '[0.85, 0.58, -1.80]',  '[2.10, 1.16, 0.68]', 0),
    (1007, 1001, 102, '客厅电视矮柜',            '电视柜',   '游戏机、电池与工具箱',  'low_console',   '[0.30, 0.34, 1.35]',   '[2.40, 0.68, 0.65]', 180),
    (1008, 1001, 103, '厨房吊柜 · 干货烘焙区',   '干货吊柜', '面粉、菌菇与意面',      'wall_cabinet',  '[-0.35, 1.75, -1.55]', '[2.30, 0.88, 0.55]', 0),
    (1009, 1001, 103, '地柜 · 调味与保鲜抽屉',   '调味抽屉', '常用酱油、油品与保鲜膜','drawer_unit',   '[-0.35, 0.48, -1.45]', '[2.30, 0.96, 0.72]', 0),
    (1010, 1001, 103, '高身食品囤货柜',          '高身囤货柜','饮品与大包装粮油',     'wardrobe_tall', '[1.45, 1.10, -1.45]',  '[0.95, 2.20, 0.72]', 0),
    (2001, 1002, 201, '客厅茶水药箱柜',          '父母药箱', '血压计与常备药',        'drawer_unit',   '[-0.80, 0.58, -1.65]', '[1.60, 1.16, 0.70]', 0),
    (2002, 1002, 201, '陈皮茶叶边柜',            '茶叶边柜', '礼盒与干货',            'low_console',   '[1.25, 0.38, -1.65]',  '[1.80, 0.76, 0.68]', 0),
    (2003, 1002, 202, '阳台家政收纳高柜',        '家政高柜', '洗衣凝珠与五金工具',    'wardrobe_tall', '[0.00, 1.05, -1.35]',  '[1.40, 2.10, 0.68]', 0);

-- 抽屉 / 储物分层
INSERT INTO compartments (id, household_id, furniture_id, parent_id, name, kind, local_offset_json, size_json, slide_dir_json, sort_order)
VALUES
    (10001, 1001, 1001, NULL, '换季顶柜格',         'shelf',  '[0, 0.48, 0.02]',   '[1.32, 0.56, 0.60]', '[0, 0, 0.44]',  0),
    (10002, 1001, 1001, NULL, '中层挂衣与压袋格',   'drawer', '[0, -0.22, 0.02]',  '[1.32, 0.50, 0.60]', '[0, 0, 0.38]',  1),
    (10003, 1001, 1002, NULL, '上层常备药格',       'drawer', '[0, 0.24, 0.02]',   '[1.22, 0.36, 0.60]', '[0, 0, 0.52]',  0),
    (10004, 1001, 1002, NULL, '下层护理囤货格',     'drawer', '[0, -0.24, 0.02]',  '[1.22, 0.36, 0.60]', '[0, 0, 0.45]',  1),
    (10005, 1001, 1003, NULL, '床侧滑出储物箱',     'box',    '[0, -0.02, 0.02]',  '[1.05, 0.36, 1.78]', '[0.42, 0, 0]',  0),
    (10006, 1001, 1004, NULL, '重要证件分隔抽屉',   'drawer', '[0, 0.14, 0.02]',   '[1.02, 0.28, 0.58]', '[0, 0, 0.38]',  0),
    (10007, 1001, 1005, NULL, '出门随手抽屉',       'drawer', '[0, 0.20, 0.02]',   '[1.08, 0.38, 0.55]', '[0, 0, 0.45]',  0),
    (10008, 1001, 1006, NULL, '咖啡饮品抽屉',       'drawer', '[0, 0.22, 0.02]',   '[1.78, 0.34, 0.56]', '[0, 0, 0.48]',  0),
    (10009, 1001, 1006, NULL, '日用纸品囤货仓',     'drawer', '[0, -0.22, 0.02]',  '[1.78, 0.36, 0.56]', '[0, 0, 0.40]',  1),
    (10010, 1001, 1007, NULL, '电池与精密工具抽',   'drawer', '[0, 0.02, 0.02]',   '[1.96, 0.34, 0.54]', '[0, 0, -0.40]', 0),
    (10011, 1001, 1008, NULL, '干货与烘焙分层',     'shelf',  '[0, 0, 0.02]',      '[1.94, 0.42, 0.46]', '[0, 0, 0.38]',  0),
    (10012, 1001, 1009, NULL, '调味拉篮',           'drawer', '[0, 0, 0.02]',      '[1.92, 0.40, 0.60]', '[0, 0, 0.46]',  0),
    (10013, 1001, 1010, NULL, '饮品整箱抽拉层',     'drawer', '[0, 0.25, 0.02]',   '[0.78, 0.48, 0.60]', '[0, 0, 0.44]',  0),
    (20001, 1002, 2001, NULL, '血压与慢性病药格',   'drawer', '[0, 0.16, 0.02]',   '[1.35, 0.36, 0.58]', '[0, 0, 0.46]',  0),
    (20002, 1002, 2002, NULL, '普洱与新会陈皮格',   'drawer', '[0, 0.04, 0.02]',   '[1.46, 0.34, 0.56]', '[0, 0, 0.42]',  0),
    (20003, 1002, 2003, NULL, '清洁囤货中格',       'drawer', '[0, 0.18, 0.02]',   '[1.16, 0.42, 0.56]', '[0, 0, 0.42]',  0);

-- 物品
INSERT INTO items (id, household_id, compartment_id, name, category, icon, quantity, expire_at, seasonal, taken_by_user_id, taken_at, updated_by, version)
VALUES
    (1,  1001, 10003, '布洛芬缓释胶囊',         '药品', 'pill',             1,  CURRENT_DATE + 14,  FALSE, NULL, NULL, 2, 1),
    (2,  1001, 10003, '每日复合维生素',         '保健', 'heart-pulse',      1,  CURRENT_DATE + 24,  FALSE, NULL, NULL, 1, 1),
    (3,  1001, 10004, '防水透气创可贴',         '日用', 'bandage',          2,  CURRENT_DATE + 180, FALSE, NULL, NULL, 2, 1),
    (4,  1001, 10001, '长款防风羽绒服',         '冬装', 'shirt',            1,  NULL,               TRUE,  NULL, NULL, 1, 1),
    (5,  1001, 10001, '澳洲羊毛冬被',           '床品', 'layers',           1,  NULL,               TRUE,  NULL, NULL, 2, 1),
    (6,  1001, 10002, '真空压缩收纳袋 (4个)',   '收纳', 'package',          4,  NULL,               TRUE,  NULL, NULL, 1, 1),
    (7,  1001, 10005, '冬季羊绒围巾与手套',     '配饰', 'snowflake',        2,  NULL,               TRUE,  NULL, NULL, 1, 1),
    (8,  1001, 10005, '备用纯棉四件套',         '床品', 'bed-double',       1,  NULL,               FALSE, NULL, NULL, 2, 1),
    (9,  1001, 10006, '护照与港澳通行证',       '证件', 'book-open',        2,  NULL,               FALSE, NULL, NULL, 1, 1),
    (10, 1001, 10006, '家用剪刀与封箱胶带',     '工具', 'scissors',         1,  NULL,               FALSE, 3, NOW() - INTERVAL '18 minutes', 3, 2),
    (11, 1001, 10007, '备用家门钥匙',           '钥匙', 'key-round',        1,  NULL,               FALSE, NULL, NULL, 3, 1),
    (12, 1001, 10007, '便携酒精消毒湿巾',       '清洁', 'sparkles',         3,  CURRENT_DATE + 18,  FALSE, NULL, NULL, 2, 1),
    (13, 1001, 10008, '浅烘挂耳咖啡礼盒',       '饮品', 'coffee',           1,  CURRENT_DATE + 9,   FALSE, NULL, NULL, 1, 1),
    (14, 1001, 10009, '原味抽纸整箱 (18包)',    '囤货', 'package-open',     1,  NULL,               FALSE, NULL, NULL, 2, 1),
    (15, 1001, 10010, '五号/七号碱性电池',      '数码', 'battery-charging', 12, CURRENT_DATE + 320, FALSE, NULL, NULL, 3, 1),
    (16, 1001, 10010, '家用精密螺丝刀套装',     '工具', 'wrench',           1,  NULL,               FALSE, NULL, NULL, 3, 1),
    (17, 1001, 10011, '烘焙低筋面粉 (500g)',    '烘焙', 'wheat',            1,  CURRENT_DATE + 12,  FALSE, NULL, NULL, 2, 1),
    (18, 1001, 10011, '花菇干货礼盒',           '干货', 'soup',             1,  CURRENT_DATE + 20,  FALSE, NULL, NULL, 2, 1),
    (19, 1001, 10012, '特级初榨橄榄油',         '调味', 'droplet',          1,  CURRENT_DATE + 65,  FALSE, NULL, NULL, 2, 1),
    (20, 1001, 10013, '无糖乌龙茶 (整箱)',      '饮品', 'cup-soda',         1,  CURRENT_DATE + 26,  FALSE, NULL, NULL, 1, 1),
    (21, 1002, 20001, '电子臂式血压计',         '医疗', 'heart-pulse',      1,  NULL,               FALSE, NULL, NULL, 3, 1),
    (22, 1002, 20001, '阿司匹林肠溶片',         '药品', 'pill',             1,  CURRENT_DATE + 16,  FALSE, NULL, NULL, 1, 1),
    (23, 1002, 20002, '十年新会老陈皮',         '干货', 'coffee',           2,  NULL,               FALSE, NULL, NULL, 2, 1),
    (24, 1002, 20003, '洗衣凝珠补充装',         '清洁', 'sparkles',         3,  CURRENT_DATE + 22,  FALSE, NULL, NULL, 2, 1);

-- 家庭动态日志
INSERT INTO activity_logs (id, household_id, actor_user_id, actor_name, action_type, summary, location_label, created_at)
VALUES
    (1, 1001, 3, '爸爸', 'TAKE',   '拿走了「家用剪刀与封箱胶带」',         '主卧 · 书桌抽屉',   NOW() - INTERVAL '18 minutes'),
    (2, 1001, 2, '妈妈', 'UPDATE', '更新了「布洛芬缓释胶囊」保质期',       '主卧 · 药箱抽屉',   NOW() - INTERVAL '2 hours'),
    (3, 1001, 1, '我',   'ADD',    '收纳了「长款防风羽绒服」并标记换季',   '主卧 · 衣柜 B',     NOW() - INTERVAL '1 day'),
    (4, 1002, 1, '我',   'UPDATE', '帮忙核对了「阿司匹林肠溶片」有效期',   '父母家客厅 · 父母药箱', NOW() - INTERVAL '1 day');

-- 重置所有表自增序列，避免后续插入主键冲突
SELECT setval(pg_get_serial_sequence('users', 'id'), COALESCE((SELECT MAX(id) FROM users), 1));
SELECT setval(pg_get_serial_sequence('households', 'id'), COALESCE((SELECT MAX(id) FROM households), 1));
SELECT setval(pg_get_serial_sequence('household_members', 'id'), COALESCE((SELECT MAX(id) FROM household_members), 1));
SELECT setval(pg_get_serial_sequence('household_invites', 'id'), COALESCE((SELECT MAX(id) FROM household_invites), 1));
SELECT setval(pg_get_serial_sequence('rooms', 'id'), COALESCE((SELECT MAX(id) FROM rooms), 1));
SELECT setval(pg_get_serial_sequence('furnitures', 'id'), COALESCE((SELECT MAX(id) FROM furnitures), 1));
SELECT setval(pg_get_serial_sequence('compartments', 'id'), COALESCE((SELECT MAX(id) FROM compartments), 1));
SELECT setval(pg_get_serial_sequence('items', 'id'), COALESCE((SELECT MAX(id) FROM items), 1));
SELECT setval(pg_get_serial_sequence('activity_logs', 'id'), COALESCE((SELECT MAX(id) FROM activity_logs), 1));
