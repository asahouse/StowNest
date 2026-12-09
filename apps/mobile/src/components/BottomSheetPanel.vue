<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  ArrowLeft,
  ArrowUpRight,
  Box,
  Camera,
  ChevronUp,
  ListChecks,
  LocateFixed,
  Package,
  Plus,
  Search,
  UserPlus,
  Users,
  ZoomIn
} from 'lucide-vue-next';
import { useSpaceStore } from '@/stores/useSpaceStore';
import { getDaysUntilExpiry, isExpiringSoon, type NavTab } from '@/types/spatial';

const store = useSpaceStore();

const touchStartY = ref<number | null>(null);

const sheetHeightClass = computed(() => {
  if (store.sheetSnap === 'collapsed') return 'h-[15vh]';
  if (store.sheetSnap === 'expanded') return 'h-[82vh]';
  return 'h-[46vh]';
});

function cycleSnap(): void {
  if (store.sheetSnap === 'collapsed') store.sheetSnap = 'half';
  else if (store.sheetSnap === 'half') store.sheetSnap = 'expanded';
  else store.sheetSnap = 'collapsed';
}

function onHandleTouchStart(e: TouchEvent): void {
  touchStartY.value = e.touches[0]?.clientY ?? null;
}

function onHandleTouchEnd(e: TouchEvent): void {
  if (touchStartY.value === null) return;
  const endY = e.changedTouches[0]?.clientY ?? touchStartY.value;
  const dy = endY - touchStartY.value;
  touchStartY.value = null;

  if (dy < -30) {
    store.sheetSnap = store.sheetSnap === 'collapsed' ? 'half' : 'expanded';
  } else if (dy > 30) {
    store.sheetSnap = store.sheetSnap === 'expanded' ? 'half' : 'collapsed';
  }
}

const roomItems = computed(() => store.getItemsInRoom(store.activeRoom.id));
const roomExpCount = computed(() => roomItems.value.filter((i) => isExpiringSoon(i)).length);
const roomSeasCount = computed(() => roomItems.value.filter((i) => i.seasonal).length);

const focusedCompartmentItems = computed(() => {
  if (!store.selectedFurniture) return [];
  if (store.selectedCompartmentId) {
    return store.getItemsInCompartment(store.selectedCompartmentId);
  }
  return store.getItemsInFurniture(store.selectedFurniture.id);
});

const takenCount = computed(() => store.activeItems.filter((i) => Boolean(i.takenByName)).length);

const filteredInventory = computed(() => {
  const list = [...store.activeItems];
  if (store.inventoryFilter === 'expiry') {
    return list
      .filter((i) => isExpiringSoon(i))
      .sort((a, b) => (getDaysUntilExpiry(a.expireAt) ?? 999) - (getDaysUntilExpiry(b.expireAt) ?? 999));
  }
  if (store.inventoryFilter === 'seasonal') return list.filter((i) => i.seasonal);
  if (store.inventoryFilter === 'taken') return list.filter((i) => Boolean(i.takenByName));
  return list;
});

function selectTab(tab: NavTab | 'add'): void {
  if (tab === 'add') {
    store.addModalOpen = true;
    return;
  }
  store.activeTab = tab;
  if (store.sheetSnap === 'collapsed') {
    store.sheetSnap = 'half';
  }
  if (tab === 'search') {
    store.searchOpen = true;
  }
}
</script>

<template>
  <aside
    class="relative z-30 w-full md:w-[390px] lg:w-[420px] md:h-full bg-white border-t md:border-t-0 md:border-l border-[#E6E1D8] flex flex-col shadow-[0_-8px_30px_rgba(43,40,37,0.06)] md:shadow-none transition-[height] duration-300 ease-out rounded-t-3xl md:rounded-none"
    :class="sheetHeightClass"
  >
    <!-- 移动端三段式拖拽手柄（收起 / 半屏 / 全屏） -->
    <div
      class="md:hidden shrink-0 pt-2 pb-1 flex flex-col items-center justify-center cursor-pointer touch-none"
      @touchstart="onHandleTouchStart"
      @touchend="onHandleTouchEnd"
      @click="cycleSnap"
    >
      <div class="w-10 h-1 rounded-full bg-[#DCD6CB]" />
      <div class="text-[10px] text-[#A49E95] mt-1 flex items-center gap-1">
        <ChevronUp
          class="w-3 h-3 transition-transform"
          :class="store.sheetSnap === 'expanded' ? 'rotate-180' : ''"
        />
        <span>{{
          store.sheetSnap === 'collapsed'
            ? '上拉展开储物详情'
            : store.sheetSnap === 'half'
              ? '上拉全屏 · 下拉全览 3D'
              : '下拉回到半屏'
        }}</span>
      </div>
    </div>

    <!-- 主内容滚动区 -->
    <div class="flex-1 overflow-y-auto custom-scroll px-5 pt-3 pb-20">
      <!-- TAB 1: 3D 空间概览 / 单柜多抽屉特写 -->
      <template v-if="store.activeTab === 'space'">
        <template v-if="store.focusedMode && store.selectedFurniture">
          <div class="flex items-center justify-between mb-3">
            <button
              type="button"
              class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#F3F1EC] hover:bg-[#EAE5DC] text-xs font-medium text-[#2B2825] transition"
              @click="store.returnToRoomOverview"
            >
              <ArrowLeft class="w-3.5 h-3.5" />
              <span>返回{{ store.activeRoom.name }}大视野</span>
            </button>
            <span class="text-[11px] text-[#A49E95]">特写模式</span>
          </div>

          <div class="flex items-start justify-between gap-3 pb-3.5 border-b border-[#EAE5DC]">
            <div>
              <div class="flex items-center gap-2">
                <span class="w-2 h-2 rounded-full bg-[#D46B43]" />
                <h2 class="text-base font-semibold text-[#2B2825]">
                  {{ store.selectedFurniture.name }}
                </h2>
              </div>
              <p class="text-xs text-[#756F67] mt-1">
                {{ store.activeRoom.name }} ({{ store.activeRoom.areaSqm }} m²) ·
                {{ store.selectedFurniture.subtitle }}
              </p>
            </div>
            <div class="flex items-center shrink-0 pt-0.5">
              <span
                v-for="mid in store.selectedFurniture.sharedMemberIds"
                :key="mid"
                class="w-6 h-6 rounded-full text-[10px] font-semibold text-white flex items-center justify-center border-2 border-white -ml-1.5 first:ml-0"
                :style="{
                  background:
                    store.activeHousehold.members.find((m) => m.userId === mid)?.avatarBg ??
                    '#D46B43'
                }"
              >
                {{ store.activeHousehold.members.find((m) => m.userId === mid)?.initials ?? '家' }}
              </span>
            </div>
          </div>

          <!-- 多抽屉 / 隔层切换胶囊（5 层模型 Compartment） -->
          <div
            v-if="store.selectedFurniture.compartments.length > 0"
            class="flex items-center gap-1.5 flex-wrap mt-3 pb-2 border-b border-[#F2EFE8]"
          >
            <button
              v-for="comp in store.selectedFurniture.compartments"
              :key="comp.id"
              type="button"
              class="px-3 py-1.5 rounded-xl text-[11px] font-medium transition"
              :class="
                store.selectedCompartmentId === comp.id
                  ? 'bg-[#D46B43] text-white shadow-sm'
                  : 'bg-[#F3F1EC] text-[#756F67] hover:text-[#2B2825]'
              "
              @click="store.selectCompartment(comp.id)"
            >
              {{ comp.name }} ({{ store.getItemsInCompartment(comp.id).length }})
            </button>
          </div>

          <!-- 当前抽屉物品列表 -->
          <div v-if="focusedCompartmentItems.length === 0" class="py-10 text-center text-xs text-[#A49E95]">
            这个格子里还是空的，点右下角「AI 拍照入库」吧
          </div>
          <div v-else class="mt-1">
            <div
              v-for="it in focusedCompartmentItems"
              :key="it.id"
              class="group py-3.5 border-b border-[#F2EFE8] last:border-b-0 flex items-center gap-3"
              :class="{ 'opacity-60': Boolean(it.takenByName) }"
            >
              <div class="w-10 h-10 rounded-xl bg-[#F6F3EC] text-[#8C7355] flex items-center justify-center shrink-0">
                <Package class="w-4 h-4" />
              </div>
              <div class="flex-1 min-w-0">
                <div class="flex items-center gap-1.5">
                  <span
                    class="text-sm font-medium text-[#2B2825] truncate"
                    :class="{ 'line-through': Boolean(it.takenByName) }"
                  >
                    {{ it.name }}
                  </span>
                </div>
                <div class="text-[11px] text-[#8D867C] mt-0.5 flex items-center gap-1.5 flex-wrap">
                  <span>{{ it.category }}</span>
                  <span>·</span>
                  <span>{{
                    it.takenByName ? `${it.takenByName} 拿走了` : `${it.updatedByName} 录入`
                  }}</span>
                </div>
              </div>
              <div class="flex items-center gap-1.5 shrink-0">
                <span
                  v-if="getDaysUntilExpiry(it.expireAt) !== null"
                  class="px-2 py-0.5 rounded-full text-[10px] font-medium"
                  :class="
                    isExpiringSoon(it)
                      ? 'bg-[#FDF5E6] text-[#B27912]'
                      : 'bg-[#F3F1EC] text-[#756F67]'
                  "
                >
                  余 {{ getDaysUntilExpiry(it.expireAt) }} 天
                </span>
                <span
                  v-if="it.seasonal"
                  class="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[#FBF0EB] text-[#D46B43]"
                >
                  换季
                </span>
                <button
                  type="button"
                  class="px-2.5 py-1 rounded-lg text-[11px] font-medium border transition"
                  :class="
                    it.takenByName
                      ? 'border-[#D46B43] text-[#D46B43] bg-[#FBF0EB]'
                      : 'border-[#E6E1D8] text-[#756F67] hover:border-[#2B2825] hover:text-[#2B2825]'
                  "
                  @click="store.toggleTakeItem(it.id)"
                >
                  {{ it.takenByName ? '放回' : '拿走' }}
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- 房间大视野概览 -->
        <template v-else>
          <div class="pb-4 border-b border-[#EAE5DC]">
            <div class="flex items-center justify-between">
              <div>
                <span class="text-[11px] font-medium text-[#D46B43] tracking-wide">区间大视野</span>
                <h2 class="text-lg font-semibold text-[#2B2825] mt-0.5">
                  {{ store.activeRoom.name }}空间概览
                </h2>
              </div>
              <span class="px-2.5 py-1 rounded-xl bg-[#F3F1EC] text-xs font-medium text-[#756F67]">
                {{ store.activeRoom.areaSqm }} m²
              </span>
            </div>

            <div class="grid grid-cols-3 gap-2 mt-3.5">
              <div class="p-2.5 rounded-xl bg-[#F8F6F1]">
                <div class="text-base font-semibold text-[#2B2825]">{{ roomItems.length }}</div>
                <div class="text-[10px] text-[#756F67]">已收纳物品</div>
              </div>
              <div class="p-2.5 rounded-xl bg-[#FDF5E6]">
                <div class="text-base font-semibold text-[#9C6B14]">{{ roomExpCount }}</div>
                <div class="text-[10px] text-[#9C6B14]/80">30天内临期</div>
              </div>
              <div class="p-2.5 rounded-xl bg-[#FBF0EB]">
                <div class="text-base font-semibold text-[#B8542E]">{{ roomSeasCount }}</div>
                <div class="text-[10px] text-[#B8542E]/80">换季物品</div>
              </div>
            </div>
          </div>

          <div class="mt-4">
            <div class="text-xs font-medium text-[#756F67] mb-2.5">
              点击下方家具或 3D 模型，放大查看内部分层存储
            </div>
            <div class="flex flex-col gap-2">
              <button
                v-for="fur in store.activeRoom.furnitures"
                :key="fur.id"
                type="button"
                class="w-full p-3.5 rounded-2xl border border-[#EAE5DC] hover:border-[#D46B43] hover:bg-[#FBF0EB]/35 flex items-center justify-between text-left transition group"
                @click="store.focusFurniture(fur.id)"
              >
                <div>
                  <div class="text-sm font-medium text-[#2B2825] group-hover:text-[#D46B43] transition">
                    {{ fur.name }}
                  </div>
                  <div class="text-[11px] text-[#8D867C] mt-0.5">
                    {{ fur.subtitle }} · {{ fur.compartments.length }} 格 · 共
                    {{ store.getItemsInFurniture(fur.id).length }} 件
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                  <span
                    v-if="store.getItemsInFurniture(fur.id).filter((i) => isExpiringSoon(i)).length > 0"
                    class="px-2 py-0.5 rounded-full text-[10px] bg-[#FDF5E6] text-[#B27912]"
                  >
                    {{ store.getItemsInFurniture(fur.id).filter((i) => isExpiringSoon(i)).length }} 临期
                  </span>
                  <ZoomIn class="w-4 h-4 text-[#A49E95] group-hover:text-[#D46B43] transition" />
                </div>
              </button>
            </div>
          </div>
        </template>
      </template>

      <!-- TAB 2: 极速寻物 -->
      <template v-else-if="store.activeTab === 'search'">
        <h2 class="text-base font-semibold text-[#2B2825] mb-1">极速寻物捷径</h2>
        <p class="text-xs text-[#756F67] mb-4">点任意条目，3D 镜头自动切至对应房间并拉出抽屉</p>

        <div class="grid grid-cols-3 gap-2 mb-5">
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#FDF5E6] text-left hover:ring-1 hover:ring-[#D99B26] transition"
            @click="
              store.setLens('expiry');
              store.activeTab = 'space';
            "
          >
            <div class="text-lg font-semibold text-[#9C6B14]">{{ store.expiringCount }}</div>
            <div class="text-[11px] text-[#9C6B14]/80 mt-0.5">临期预警</div>
          </button>
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#FBF0EB] text-left hover:ring-1 hover:ring-[#D46B43] transition"
            @click="
              store.setLens('seasonal');
              store.activeTab = 'space';
            "
          >
            <div class="text-lg font-semibold text-[#B8542E]">{{ store.seasonalCount }}</div>
            <div class="text-[11px] text-[#B8542E]/80 mt-0.5">换季待理</div>
          </button>
          <button
            type="button"
            class="p-3 rounded-2xl bg-[#F3F1EC] text-left hover:ring-1 hover:ring-[#2B2825]/30 transition"
            @click="
              store.inventoryFilter = 'taken';
              store.activeTab = 'inventory';
            "
          >
            <div class="text-lg font-semibold text-[#2B2825]">{{ takenCount }}</div>
            <div class="text-[11px] text-[#756F67] mt-0.5">家人借出中</div>
          </button>
        </div>

        <div class="text-xs font-medium text-[#756F67] mb-2">高频常找物品（点击直达 3D 特写）</div>
        <div class="flex flex-col gap-1.5">
          <button
            v-for="it in store.activeItems.slice(0, 6)"
            :key="it.id"
            type="button"
            class="w-full p-3 rounded-xl border border-[#EFEBE3] hover:border-[#D46B43] hover:bg-[#FBF0EB]/35 flex items-center justify-between text-left transition"
            @click="store.locateItemIn3D(it.id)"
          >
            <div>
              <div class="text-xs font-medium text-[#2B2825]">{{ it.name }}</div>
              <div class="text-[11px] text-[#8D867C] mt-0.5">
                {{ store.locatePathForCompartment(it.compartmentId)?.room.name }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.furniture.shortName }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.compartment.name }}
              </div>
            </div>
            <ArrowUpRight class="w-4 h-4 text-[#D46B43]" />
          </button>
        </div>
      </template>

      <!-- TAB 3: 全屋物品清单 -->
      <template v-else-if="store.activeTab === 'inventory'">
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-base font-semibold text-[#2B2825]">全屋物品清单</h2>
          <span class="text-[11px] text-[#756F67]">共 {{ filteredInventory.length }} 件</span>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap mb-4">
          <button
            v-for="f in [
              { k: 'all', l: `全部 (${store.activeItems.length})` },
              { k: 'expiry', l: '临期优先' },
              { k: 'seasonal', l: '换季' },
              { k: 'taken', l: '借出中' }
            ] as const"
            :key="f.k"
            type="button"
            class="px-3 py-1.5 rounded-full text-[11px] font-medium transition"
            :class="
              store.inventoryFilter === f.k
                ? 'bg-[#2B2825] text-white'
                : 'bg-[#F3F1EC] text-[#756F67] hover:text-[#2B2825]'
            "
            @click="store.inventoryFilter = f.k"
          >
            {{ f.l }}
          </button>
        </div>

        <div class="flex flex-col divide-y divide-[#F2EFE8]">
          <div
            v-for="it in filteredInventory"
            :key="it.id"
            class="py-3 flex items-center justify-between gap-2 cursor-pointer hover:bg-[#FAF8F4] -mx-2 px-2 rounded-xl transition"
            @click="store.locateItemIn3D(it.id)"
          >
            <div class="min-w-0">
              <div class="text-xs font-medium text-[#2B2825] truncate">{{ it.name }}</div>
              <div class="text-[11px] text-[#8D867C] mt-0.5">
                {{ store.locatePathForCompartment(it.compartmentId)?.room.name }} ·
                {{ store.locatePathForCompartment(it.compartmentId)?.furniture.shortName }}
                {{ it.takenByName ? ` · ${it.takenByName}使用中` : '' }}
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <span
                v-if="isExpiringSoon(it)"
                class="px-2 py-0.5 rounded-full text-[10px] bg-[#FDF5E6] text-[#B27912]"
              >
                余 {{ getDaysUntilExpiry(it.expireAt) }} 天
              </span>
              <LocateFixed class="w-3.5 h-3.5 text-[#A49E95]" />
            </div>
          </div>
        </div>
      </template>

      <!-- TAB 4: 家与我（跨多家庭成员与角色） -->
      <template v-else>
        <div class="flex items-center justify-between gap-2 mb-1">
          <h2 class="text-base font-semibold text-[#2B2825]">
            {{ store.activeHousehold.name }} · 共享成员
          </h2>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-medium"
            :class="
              store.backendMode === 'online'
                ? 'bg-[#EEF5EE] text-[#3F6B42]'
                : 'bg-[#F3F1EC] text-[#756F67]'
            "
          >
            {{ store.backendMode === 'online' ? 'PG 后端实时在线' : '本地 Mock' }}
          </span>
        </div>
        <p class="text-xs text-[#756F67] mb-3">
          当前账号：{{ store.currentUser.nickname }} ({{ store.currentUser.username }}) · 在本屋企身份：{{
            store.activeHousehold.myRole
          }}
        </p>

        <!-- 多家庭账号快速切换体验（测试 Sa-Token + 交叉 RBAC 权限） -->
        <div class="flex items-center gap-1.5 flex-wrap mb-3.5">
          <span class="text-[10px] text-[#A49E95]">切换登录账号:</span>
          <button
            v-for="acc in [
              { u: 'demo', label: '我 (demo)' },
              { u: 'mom', label: '妈妈 (mom)' },
              { u: 'dad', label: '爸爸 (dad)' }
            ] as const"
            :key="acc.u"
            type="button"
            class="px-2.5 py-1 rounded-lg text-[10.5px] font-medium border transition"
            :class="
              store.currentUser.username === acc.u
                ? 'bg-[#2B2825] text-white border-[#2B2825]'
                : 'bg-white text-[#756F67] border-[#E6E1D8] hover:border-[#D46B43]'
            "
            @click="store.switchDemoAccount(acc.u)"
          >
            {{ acc.label }}
          </button>
        </div>

        <div class="flex items-center gap-3 p-3.5 rounded-2xl bg-[#F8F6F1] border border-[#EAE5DC] mb-5">
          <div
            v-for="m in store.activeHousehold.members"
            :key="m.userId"
            class="flex flex-col items-center gap-1"
          >
            <div
              class="w-10 h-10 rounded-full text-xs font-semibold text-white flex items-center justify-center shadow-sm"
              :style="{ background: m.avatarBg }"
            >
              {{ m.initials }}
            </div>
            <span class="text-[11px] text-[#2B2825] font-medium">{{ m.name }}</span>
            <span class="text-[9px] text-[#8D867C]">{{ m.role }}</span>
          </div>

          <button
            type="button"
            class="ml-auto px-3 py-2 rounded-xl bg-white border border-[#E6E1D8] hover:border-[#D46B43] text-xs font-medium text-[#2B2825] flex items-center gap-1.5 transition"
            @click="store.createInviteCode()"
          >
            <UserPlus class="w-3.5 h-3.5 text-[#D46B43]" />
            <span>邀请家人</span>
          </button>
        </div>

        <div class="text-xs font-medium text-[#756F67] mb-2.5">最近物品拿取与入库动态</div>
        <div class="flex flex-col gap-2.5">
          <div
            v-for="log in store.activeHousehold.logs"
            :key="log.id"
            class="p-3 rounded-xl border border-[#F0ECE4] bg-white"
          >
            <div class="flex items-center justify-between text-[11px] text-[#8D867C]">
              <span class="font-medium text-[#2B2825]">{{ log.member }}</span>
              <span>{{ log.time }}</span>
            </div>
            <div class="text-xs text-[#2B2825] mt-1">{{ log.action }}</div>
            <div class="text-[10px] text-[#A49E95] mt-1">{{ log.roomLabel }}</div>
          </div>
        </div>
      </template>
    </div>

    <!-- 悬浮 AI 拍照入库按钮 -->
    <button
      v-if="store.activeTab === 'space'"
      type="button"
      class="absolute right-5 bottom-[74px] z-30 bg-[#D46B43] hover:bg-[#BE5B35] active:scale-95 text-white px-4 py-2.5 rounded-full shadow-lg shadow-[#D46B43]/30 flex items-center gap-2 text-xs font-medium transition"
      @click="store.addModalOpen = true"
    >
      <Camera class="w-4 h-4" />
      <span>AI 拍照入库</span>
    </button>

    <!-- 底部 5-Tab 极简细线导航 -->
    <nav class="shrink-0 h-16 bg-white/95 backdrop-blur border-t border-[#EAE5DC] px-2 flex items-center justify-around">
      <button
        type="button"
        class="flex flex-col items-center justify-center gap-1 w-14 py-1 transition"
        :class="store.activeTab === 'space' ? 'text-[#D46B43]' : 'text-[#A49E95] hover:text-[#2B2825]'"
        @click="selectTab('space')"
      >
        <Box class="w-5 h-5 stroke-[1.75]" />
        <span class="text-[10px] font-medium">3D 空间</span>
      </button>
      <button
        type="button"
        class="flex flex-col items-center justify-center gap-1 w-14 py-1 transition"
        :class="store.activeTab === 'search' ? 'text-[#D46B43]' : 'text-[#A49E95] hover:text-[#2B2825]'"
        @click="selectTab('search')"
      >
        <Search class="w-5 h-5 stroke-[1.75]" />
        <span class="text-[10px] font-medium">搜物</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center w-11 h-11 rounded-2xl bg-[#F3F1EC] hover:bg-[#EAE5DC] text-[#2B2825] transition"
        title="快速入库"
        @click="selectTab('add')"
      >
        <Plus class="w-5 h-5 stroke-[2]" />
      </button>
      <button
        type="button"
        class="flex flex-col items-center justify-center gap-1 w-14 py-1 transition"
        :class="store.activeTab === 'inventory' ? 'text-[#D46B43]' : 'text-[#A49E95] hover:text-[#2B2825]'"
        @click="selectTab('inventory')"
      >
        <ListChecks class="w-5 h-5 stroke-[1.75]" />
        <span class="text-[10px] font-medium">清单</span>
      </button>
      <button
        type="button"
        class="flex flex-col items-center justify-center gap-1 w-14 py-1 transition"
        :class="store.activeTab === 'family' ? 'text-[#D46B43]' : 'text-[#A49E95] hover:text-[#2B2825]'"
        @click="selectTab('family')"
      >
        <Users class="w-5 h-5 stroke-[1.75]" />
        <span class="text-[10px] font-medium">家与我</span>
      </button>
    </nav>
  </aside>
</template>
