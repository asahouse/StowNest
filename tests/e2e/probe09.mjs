import { chromium } from '@playwright/test';
const SNAP = {
  householdId: 1001, name: '我的屋企', myRole: 'VIEWER', snapshotVersion: 12,
  members: [{ userId: 4, name: '访客', initials: '访', avatarBg: '#5A524A', role: 'VIEWER' }],
  rooms: [{ id: '101', name: '主卧', areaSqm: 14.5, sortOrder: 0, size: { w: 5.4, d: 4.8 },
    furnitures: [{ id: '1002', roomId: '101', name: '衣柜 A · 药箱与日用抽屉', shortName: '药箱抽屉',
      subtitle: '双层抽屉 · 家庭共享', templateType: 'drawer_unit', pos: [-0.3, 0.65, -1.75],
      size: [1.45, 1.3, 0.72], rotationY: 0, sharedMemberIds: [4],
      compartments: [{ id: '10003', furnitureId: '1002', parentId: null, name: '上层常备药格', kind: 'drawer',
        localOffset: [0, 0.24, 0.02], size: [1.22, 0.36, 0.6], slideDir: [0, 0, 0.52] }] }] }],
  items: [{ id: '1', householdId: 1001, compartmentId: '10003', name: '布洛芬缓释胶囊', category: '药品',
    icon: 'pill', quantity: 1, expireAt: '2026-12-23', seasonal: false, takenByName: null, updatedByName: '我', version: 1 }],
  logs: []
};
const ok = (d) => ({ code: 'OK', message: 'success', data: d });
const b = await chromium.launch({ args: ['--use-gl=angle','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await ctx.newPage();
await p.route('**/api/v1/health', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ service: 'x', status: 'UP' })) }));
await p.route('**/api/v1/auth/login', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ token:'t', userId:4, username:'guest', nickname:'访客', avatarBg:'#5A524A', deviceType:'WEB', defaultHouseholdId:1001, households:[{householdId:1001,name:'我的屋企',role:'VIEWER',snapshotVersion:12}] })) }));
await p.route('**/api/v1/households/1001/snapshot', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok(SNAP)) }));
await p.route('**/api/v1/households/1001/events', r => r.fulfill({ status: 200, contentType: 'text/event-stream', body: 'event: connected\ndata: {"householdId":1001}\n\n' }));
await p.route('**/api/v1/households/1001/ai/quota', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ok({ dailyLimit: 100, dailyRemaining: 100 })) }));
await p.goto('http://127.0.0.1:5173/');
const splash = p.locator('[data-testid="splash-overlay"]');
if (await splash.count()) { const e = p.locator('[data-testid="splash-enter-btn"]'); if (await e.isVisible().catch(()=>false)) await e.click().catch(()=>{}); }
await p.waitForTimeout(2000);
const acct = p.getByTestId('auth-account-input');
if (await acct.count()) { await acct.fill('guest'); await p.getByTestId('auth-password-input').fill('stownest123'); await p.getByTestId('auth-submit-btn').click(); await p.waitForTimeout(1500); }
const read = () => p.evaluate(() => {
  const inner = document.querySelector('[data-testid="bottom-sheet"] .custom-scroll');
  const outer = document.scrollingElement;
  return { inner: inner ? { scrollTop: inner.scrollTop, clientH: inner.clientHeight, scrollH: inner.scrollHeight } : null, outer: outer ? outer.scrollTop : null };
});
const before = await read();
await p.locator('aside button', { hasText: '药箱' }).first().click();
await p.waitForTimeout(2500);
const after = await read();
console.log(JSON.stringify({ before, after }, null, 2));
await b.close();
