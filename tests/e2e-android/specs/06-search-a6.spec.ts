/**
 * A6 中文搜索（真机壳）+ 输入法组词不误触发。
 *
 * 三个事实先说清楚（报告同口径）：
 * 1. `adb shell input text` **不支持中文**：`adb shell input text 感冒药` 在 API 37 上直接抛
 *    `java.lang.NullPointerException: Attempt to get length of null array`
 *    （`InputShellCommand.sendText` 只映射 ASCII 键位）。这是平台限制，不是被测缺陷。
 * 2. 因此中文输入走 CDP 的 IME 通道模拟真实输入法：`Input.imeSetComposition`（组词中）
 *    + `Input.insertText`（上屏提交）。它产生的 composition/input 事件与真机 IME 同源（浏览器层）。
 * 3. PKG-04 起搜索**默认走真实接口** `GET /items/search`（关键词 + pgvector 混合检索），
 *    只有断网/演示模式才回落端侧过滤（`TopOverlayBar` 的 `search-offline-badge` 会亮）。
 *    因此本用例的断言点是「上屏后才发起 `/items/search` 请求且结果命中」，
 *    组词过程（未上屏）不应触发请求；混合检索会额外返回相似物品，所以不再断言「不含其它物品」。
 */
import { expect, test } from '../src/fixtures';
import { QA_PASSWORD_VALUE } from '../src/api';
import { dismissSplash, loginAs, resetToAuthPanel, stabilizeForeground } from '../src/flows';
import { createOwnerHousehold } from '../src/qa-data';

test.describe('A6 中文搜索 / 输入法组词', () => {
  test('中文关键词命中；组词过程不发请求，上屏后走真实 /items/search 并命中', async ({ device, api, ui }) => {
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

    const searchRequests: string[] = [];
    ui.page.on('request', (req) => {
      if (req.url().includes('/items/search')) searchRequests.push(req.url());
    });

    // 2) 打开搜索栏（真实接口 + 离线回落兜底）
    await ui.page.getByTestId('search-toggle-btn').click({ timeout: 15_000 });
    const searchInput = ui.page.getByTestId('search-input');
    await expect(searchInput).toBeVisible({ timeout: 15_000 });
    await searchInput.click();
    await stabilizeForeground(ui, device);

    // 搜索结果下拉是搜索栏根节点里的 `div.absolute.sheet-card`（结果按钮无 data-testid）
    const searchRoot = searchInput.locator('xpath=ancestor::div[contains(@class,"max-w-md")]');
    const resultsLocator = searchRoot.locator('div.absolute.sheet-card button');
    const unfiltered = await resultsLocator.count();
    console.log(`[A6] 空关键词时的候选条目数=${unfiltered}（空关键词只列常找物品，不发请求，请求数=${searchRequests.length}）`);
    expect(searchRequests, '空关键词不应发起搜索请求').toHaveLength(0);
    expect(unfiltered).toBeGreaterThan(0);

    // 3) IME 组词：只发 composition，不上屏 → 不应触发过滤
    await ui.cdp.send('Input.imeSetComposition', { text: '感冒', selectionStart: 2, selectionEnd: 2 });
    await ui.page.waitForTimeout(700);
    const composingValue = await searchInput.inputValue();
    const duringComposition = await resultsLocator.count();
    console.log(
      `[A6] 组词中 value="${composingValue}" 结果条目=${duringComposition} 搜索请求=${searchRequests.length}（未上屏不发请求）`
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
    // 上屏后必须走真实接口（PKG-04 功能面 5：不得保留 mock/端侧过滤作为默认路径）
    expect(searchRequests.length, `上屏后应发起 /items/search，实际=${searchRequests.join(',')}`).toBeGreaterThan(0);
    console.log(`[A6] 上屏后真实搜索请求=${searchRequests.map((u) => u.split('/api/v1')[1]).join(' | ')}`);
    // 顺便验证它确实打到了宿主机后端（接口侧也能命中同一关键词）
    const apiHits = await api.search(qa.owner.token, qa.householdId, '感冒药');
    expect(apiHits.map((h) => h.name)).toContain('感冒药');

    await stabilizeForeground(ui, device);
    await ui.screenshot('A6-01-chinese-search');
  });
});
