/**
 * A5 入库（真机输入路径）+ PO 加严三层。
 *
 * 加严口径（PO 追加，优先于原 spec）：
 *  a. 真机输入路径必须走一次 `adb shell input text`（CDP 的 page.type 不等于真机输入法路径）；
 *  b. 输入形态覆盖 **空值**（应视为「不设过期」）与 **`0` 天**（QA-BUG-020 的 `Number('') === 0` 触发点）；
 *  c. 提交后**断言入库真值**：回读 `GET /items` 的 `expireAt`，与「今天 + N 天」比对。
 *
 * 口径实测（本 spec 会打印，报告同口径）：
 *  - `expireDays` 空值 → `parseExpireDays('') === null` → 请求体 `expireDays: null` → 后端 `expireAt = null`；
 *  - `expireDays = 0`   → 前端 `parseExpireDays(0) === null`（`days >= 1` 才保留），且 `<input type="number" min="1">`
 *    的 HTML 原生校验会直接阻止提交；后端 `createItem` 对 `expireDays <= 0` 同样落 `expireAt = null`。
 *    即「0 天」在两端都不代表「今天到期」，而是「不设过期」—— 这是当前产品口径，本 spec 按此断言。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE, todayPlusDays, type ItemDto } from '../src/api';
import { loginAs, openItemForm, resetToAuthPanel, stabilizeForeground, typeWithDeviceInput } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

const EXPIRE_PLACEHOLDER = '如 15';

test.describe('A5 入库（真机输入：adb shell input text）', () => {
  test('正数天数：真机输入 → 提交 → 回读 expireAt = 今天+N', async ({ device, api, ui }) => {
    // 预先授予通知权限：否则带有效期的入库会触发系统权限弹窗抢焦点，
    // 之后所有 `adb shell input text` 都打到弹窗上（层 2 实测踩过）。首次请求路径由 A11 单独验。
    device.grantNotifications();
    const qa = await createOwnerHousehold(api, 'a5');
    console.log(
      `[A5] OWNER username=${qa.owner.username} householdId=${qa.householdId} compartmentId=${qa.compartmentId}`
    );

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);

    // 聚焦到家具 → 选中第一个抽屉（modal 打开时会带出 selectedCompartmentId）
    // 注意：pin 只渲染「当前房间」的家具。B1 后注册只建空白屋企，本用例的 QA 夹具
    // 已通过现有 API 建好最小房间「验收房间」+ 家具（它是当前唯一房间）；
    // 这里仍显式点房间标签选中目标房间，再点该房间的 pin，避免依赖隐式激活房间。
    let step = Date.now();
    const marks: string[] = [];
    const mark = (label: string) => marks.push(`${label}=${Date.now() - step}ms`);
    await ui.page.getByTestId(`room-label-${qa.roomId}`).click({ timeout: 15_000 }).catch(async () => {
      await ui.page.locator('button.vertical-text', { hasText: '验收房间' }).click({ timeout: 15_000 }).catch(() => undefined);
    });
    mark('切房间');
    await ui.page.waitForTimeout(1200);
    const pin = ui.page.getByTestId(`pin-${qa.furnitureId}`);
    const pinVisible = await pin.isVisible().catch(() => false);
    if (pinVisible) {
      await pin.click({ timeout: 15_000 });
    } else {
      await ui.page.locator('div.cursor-pointer', { hasText: 'QA柜' }).first().click({ timeout: 15_000 }).catch(() => undefined);
    }
    mark('点家具');
    console.log(`[A5] 进入入库表单路径耗时：${marks.join(' ')} pinVisible=${pinVisible}`);
    await ui.page.waitForTimeout(800);

    await openItemForm(ui);
    const expireInput = ui.page.getByPlaceholder(EXPIRE_PLACEHOLDER);
    await expect(expireInput).toBeVisible({ timeout: 15_000 });

    // ---- 真机输入路径：先 click 聚焦，再由 adb 注入按键 ----
    const nameInput = ui.sheet.itemNameInput;
    const itemName = `QAVit${Date.now().toString().slice(-4)}`;
    await typeWithDeviceInput(device, nameInput, itemName);
    await typeWithDeviceInput(device, expireInput, '7');
    await ui.page.waitForTimeout(600);

    const typed = await ui.page.evaluate(() => {
      const numeric = document.querySelector('input[type="number"]') as HTMLInputElement | null;
      const text = document.querySelector('[data-testid="item-name-input"]') as HTMLInputElement | null;
      return { name: text?.value ?? null, expire: numeric?.value ?? null, expireType: typeof (numeric as unknown as { valueAsNumber?: number })?.valueAsNumber };
    });
    console.log(`[A5] 真机输入落值 name="${typed.name}" expireDays="${typed.expire}" (valueAsNumber 类型=${typed.expireType})`);
    expect(typed.name).toBe(itemName);
    expect(typed.expire).toBe('7');

    // 抓真实提交报文（证明 type=number 的模型是 number/null，而不是字符串）
    const requestBodies: string[] = [];
    ui.page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/items')) requestBodies.push(req.postData() ?? '');
    });

    await ui.sheet.submitItemBtn.click();
    await expect(ui.sheet.photoScanModal).toBeHidden({ timeout: 20_000 });
    await ui.page.waitForTimeout(1500);
    console.log(`[A5] 提交报文=${requestBodies.join(' | ')}`);
    expect(requestBodies.length).toBeGreaterThan(0);
    expect(requestBodies[0]).toContain('"expireDays":7');

    // ---- 入库真值断言（不看 Toast）----
    const items = await api.listItems(qa.owner.token, qa.householdId);
    const created = items.find((it: ItemDto) => it.name === itemName);
    expect(created, `后端应能查到物品 ${itemName}`).toBeTruthy();
    console.log(
      `[A5] 入库真值 itemId=${created!.id} name=${created!.name} expireAt=${created!.expireAt} 期望=${todayPlusDays(7)}`
    );
    expect(String(created!.expireAt)).toBe(todayPlusDays(7));
    await ui.screenshot('A5-01-item-created');
  });

  test('空值：不设过期（请求体 expireDays=null，后端 expireAt=null）', async ({ device, api, ui }) => {
    device.grantNotifications();
    device.resolvePermissionDialog();
    const qa = await createOwnerHousehold(api, 'a5e');
    console.log(`[A5-空值] username=${qa.owner.username} householdId=${qa.householdId}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await ui.page.waitForTimeout(600);
    await openItemForm(ui);

    const nameInput = ui.sheet.itemNameInput;
    const itemName = `QAEmpty${Date.now().toString().slice(-4)}`;
    await typeWithDeviceInput(device, nameInput, itemName);

    const requestBodies: string[] = [];
    ui.page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/items')) requestBodies.push(req.postData() ?? '');
    });

    await ui.sheet.submitItemBtn.click();
    await expect(ui.sheet.photoScanModal).toBeHidden({ timeout: 20_000 });
    await ui.page.waitForTimeout(1200);
    console.log(`[A5-空值] 提交报文=${requestBodies.join(' | ')}`);
    expect(requestBodies[0] ?? '').toContain('"expireDays":null');

    const items = await api.listItems(qa.owner.token, qa.householdId);
    const created = items.find((it: ItemDto) => it.name === itemName);
    expect(created, `空值物品应入库：${itemName}`).toBeTruthy();
    console.log(`[A5-空值] 入库真值 itemId=${created!.id} expireAt=${created!.expireAt}（期望 null）`);
    expect(created!.expireAt).toBeNull();
  });

  test('0 天：原生 min=1 阻止提交，且后端口径 expireDays<=0 → 不设过期（记录口径，不假设通过）', async ({ device, api, ui }) => {
    device.grantNotifications();
    device.resolvePermissionDialog();
    const qa = await createOwnerHousehold(api, 'a5z');
    console.log(`[A5-0天] username=${qa.owner.username} householdId=${qa.householdId}`);

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await ui.page.waitForTimeout(600);
    await openItemForm(ui);

    const nameInput = ui.sheet.itemNameInput;
    const itemName = `QAZero${Date.now().toString().slice(-4)}`;
    await typeWithDeviceInput(device, nameInput, itemName);
    const expireInput = ui.page.getByPlaceholder(EXPIRE_PLACEHOLDER);
    await typeWithDeviceInput(device, expireInput, '0');

    const validity = await ui.page.evaluate(() => {
      const numeric = document.querySelector('input[type="number"]') as HTMLInputElement | null;
      return { value: numeric?.value ?? null, valid: numeric?.checkValidity() ?? null, min: numeric?.min ?? null };
    });
    console.log(`[A5-0天] 输入值=${validity.value} min=${validity.min} HTML 校验通过=${validity.valid}`);

    await ui.sheet.submitItemBtn.click();
    await ui.page.waitForTimeout(1500);

    // 前端 min=1 → 原生校验阻止提交：弹窗仍开着，且后端没有这条物品
    const modalStillOpen = await ui.sheet.photoScanModal.isVisible().catch(() => false);
    const items = await api.listItems(qa.owner.token, qa.householdId);
    const persisted = items.find((it: ItemDto) => it.name === itemName);
    console.log(`[A5-0天] 提交后弹窗仍开=${modalStillOpen} 后端是否落库=${Boolean(persisted)}`);
    expect(modalStillOpen, '0 天应被原生校验拦下（弹窗不关闭）').toBe(true);
    expect(persisted, '0 天不应产生入库记录').toBeFalsy();

    // 接口口径核对：直接给后端 expireDays=0，落库 expireAt 应为 null（= 不设过期，而不是「今天到期」）
    const apiCreated = await api.createItem(qa.owner.token, qa.householdId, {
      compartmentId: qa.compartmentId,
      name: `${itemName}-api`,
      expireDays: 0
    });
    const afterApi = await api.listItems(qa.owner.token, qa.householdId);
    const apiItem = afterApi.find((it: ItemDto) => it.id === String(apiCreated.itemId) || it.name === `${itemName}-api`);
    console.log(`[A5-0天] 接口 expireDays=0 → itemId=${apiItem?.id} expireAt=${apiItem?.expireAt}（口径：不设过期）`);
    expect(apiItem?.expireAt).toBeNull();

    await ui.page.keyboard.press('Escape').catch(() => undefined);
    await ui.screenshot('A5-02-zero-days-blocked');
  });
});
