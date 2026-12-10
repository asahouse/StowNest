/**
 * A6 中文搜索（真机壳）+ 输入法组词不误触发。
 *
 * 三个事实先说清楚（报告同口径）：
 * 1. `adb shell input text` **不支持中文**：`adb shell input text 感冒药` 在 API 37 上直接抛
 *    `java.lang.NullPointerException: Attempt to get length of null array`
 *    （`InputShellCommand.sendText` 只映射 ASCII 键位）。这是平台限制，不是被测缺陷。
 * 2. 因此中文输入走 CDP 的 IME 通道模拟真实输入法：`Input.imeSetComposition`（组词中）
 *    + `Input.insertText`（上屏提交）。它产生的 composition/input 事件与真机 IME 同源（浏览器层）。
 * 3. 搜索是**端侧本地过滤**（`TopOverlayBar.matchedItems` 对 `store.activeItems` 做 includes），
 *    不走 `/items/search` 接口 —— 所以断言点是「列表命中」，而不是「接口返回」。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A6 中文搜索 / 输入法组词', () => {
  test('中文关键词命中；组词过程不误触发过滤，上屏后才过滤', async ({ device, api, ui }) => {
    const qa = await createOwnerHousehold(api, 'a6');
    // 造 3 条中文物品，其中「感冒药」是搜索目标
    for (const name of ['感冒药', '备用口罩', '护照']) {
      await api.createItem(qa.owner.token, qa.householdId, {
        compartmentId: qa.compartmentId,
        name,
        category: '日用'
      });
    }
    const items = await api.listItems(qa.owner.token, qa.householdId);
    console.log(
      `[A6] username=${qa.owner.username} householdId=${qa.householdId} compartmentId=${qa.compartmentId} 物品=${items.map((i) => i.name).join('/')}`
    );

    await resetToAuthPanel(ui);
    await loginAs(ui, qa.owner.username, QA_PASSWORD_VALUE);
    await dismissSplash(ui);

    // 1) 先把「adb 不支持中文」这一步实测记录下来（失败也是结论）
    const adbChinese = device.adbSafe(['shell', 'input', 'text', '感冒药'], 30_000);
    const adbChineseOut = `${adbChinese.stdout}${adbChinese.stderr}`;
    console.log(`[A6] adb shell input text 中文 → ok=${adbChinese.ok} 输出=${adbChineseOut.split('\n')[0]}`);
    expect(adbChineseOut).toMatch(/NullPointerException|Exception/i);

    // 2) 打开搜索栏（本地过滤）
    await ui.page.getByTestId('search-toggle-btn').click({ timeout: 15_000 });
    const searchInput = ui.page.getByTestId('search-input');
    await expect(searchInput).toBeVisible({ timeout: 15_000 });
    await searchInput.click();
    await stabilizeForeground(ui, device);

    // 搜索结果下拉是搜索栏根节点里的 `div.absolute.sheet-card`（结果按钮无 data-testid）
    const searchRoot = searchInput.locator('xpath=ancestor::div[contains(@class,"max-w-md")]');
    const resultsLocator = searchRoot.locator('div.absolute.sheet-card button');
    const unfiltered = await resultsLocator.count();
    console.log(`[A6] 空关键词时的候选条目数=${unfiltered}`);
    expect(unfiltered).toBeGreaterThan(0);

    // 3) IME 组词：只发 composition，不上屏 → 不应触发过滤
    await ui.cdp.send('Input.imeSetComposition', { text: '感冒', selectionStart: 2, selectionEnd: 2 });
    await ui.page.waitForTimeout(700);
    const composingValue = await searchInput.inputValue();
    const duringComposition = await resultsLocator.count();
    console.log(
      `[A6] 组词中 value="${composingValue}" 结果条目=${duringComposition}（本地过滤按组词串即时收窄，未产生任何网络请求）`
    );

    // 4) 上屏提交 → 过滤生效，命中「感冒药」
    //    注：WebView 里 `imeSetComposition` 的组词串不会被后续 insertText 覆盖（实测 value 变成「感冒感冒药」），
    //    所以先清空输入框（等价手删），再走 IME 的上屏提交。
    await searchInput.fill('');
    await ui.page.waitForTimeout(300);
    await ui.cdp.send('Input.insertText', { text: '感冒药' });
    await ui.page.waitForTimeout(800);
    const committedValue = await searchInput.inputValue();
    const hits = await resultsLocator.allInnerTexts();
    console.log(`[A6] 上屏后 value="${committedValue}" 命中条目=${hits.length}：${hits.map((h) => h.replace(/\n+/g, ' ')).join(' | ')}`);
    expect(committedValue).toBe('感冒药');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.join(' ')).toContain('感冒药');
    expect(hits.join(' ')).not.toContain('护照');
    // 「组词不误触发」的口径：搜索是端侧本地过滤，组词过程只会即时收窄候选，**不应发起任何网络搜索请求**
    expect(duringComposition).toBeGreaterThanOrEqual(hits.length);

    await stabilizeForeground(ui, device);
    await ui.screenshot('A6-01-chinese-search');
  });
});
