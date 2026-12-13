// 通しテスト：node tests/e2e.js （python3 -m http.server 8123 を先に起動）
// Wikipedia は tests/mockwiki.js、Firebase は tests/fakenet.js で置きかえる
const { chromium } = require('playwright');
const { handle } = require('./mockwiki.js');
const BASE = process.env.BASE || 'http://localhost:8123';
const SHOTS = process.env.SHOTS || '';

let fails = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) fails++; };

async function setup(ctx) {
  await ctx.route(/ja\.wikipedia\.org\/w\/api\.php/, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(handle(r.request().url())) }));
  await ctx.route(/upload\.wikimedia\.org|gstatic\.com/, (r) => r.abort());
}
const click = async (p, sel) => { await p.locator(sel).first().click(); };
const linkT = (t) => `#article a.wg-a[data-t="${t}"]`;

(async () => {
  const b = await chromium.launch();
  // ---------- ひとりで練習（自分で決めたお題） ----------
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/index.html`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/1-home.png` });
    await click(p, '[data-go="setup-solo"]');
    await click(p, '#setup-topic [data-k="custom"]');
    await p.fill('#pk-s', '日本');
    await p.fill('#pk-g', 'シャーク'); // 転送ページ → サメ
    await click(p, '#setup-start');
    await p.waitForSelector('#play:not(.hidden)', { timeout: 8000 });
    await p.waitForSelector(linkT('寿司'));
    ok(await p.textContent('#pl-goal') === 'サメ', 'ゴールが転送先（サメ）になる');
    ok(await p.locator('#article a.wg-a').count() === 4, '飛べるリンクは4つ（画像・赤リンク・外部・カテゴリは除外）');
    ok(await p.evaluate(() => !window.HACKED), 'script/onerror は動かない');
    ok(await p.locator('#article .wg-red').count() === 1, '赤リンクは灰色の文字');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/2-play.png` });
    await click(p, linkT('富士山'));
    await p.waitForFunction(() => document.getElementById('pl-title').textContent === '富士山');
    ok(await p.textContent('#pl-strokes') === '1', '1打');
    await p.waitForFunction(() => document.getElementById('pl-par').textContent === 'PAR 3', null, { timeout: 5000 });
    ok(true, 'パーが計算される（PAR 3）');
    await click(p, '#pl-back');
    await p.waitForFunction(() => document.getElementById('pl-title').textContent === '日本');
    ok(await p.textContent('#pl-strokes') === '2', 'もどるも1打');
    // さがす
    await click(p, '[data-play="find"]');
    await p.fill('#fd-q', '寿');
    ok(await p.locator('.fd-list li[data-i]').count() === 1, 'リンク検索で1件');
    await click(p, '.fd-list li[data-i]');
    await click(p, linkT('寿司'));
    await p.waitForFunction(() => document.getElementById('pl-title').textContent === '寿司');
    await click(p, linkT('魚'));
    await p.waitForFunction(() => document.getElementById('pl-title').textContent === '魚');
    await click(p, linkT('サメ'));
    await p.waitForSelector('#result:not(.hidden)', { timeout: 5000 });
    ok((await p.textContent('.res-sub')).includes('5打'), `結果：${await p.textContent('.res-head')}`);
    ok((await p.textContent('.res-head')).includes('ダブルボギー'), 'パー3で5打はダブルボギー');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/3-result.png`, fullPage: true });
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- COM対戦 ----------
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/index.html`);
    await click(p, '[data-go="setup-com"]');
    await click(p, '#com-seg [data-v="strong"]');
    await click(p, '#setup-topic [data-k="custom"]');
    await p.fill('#pk-s', '日本');
    await p.fill('#pk-g', 'パン');
    await click(p, '#setup-start');
    await p.waitForSelector('#play:not(.hidden)', { timeout: 8000 });
    await p.waitForSelector('#pl-rivals .lb');
    ok((await p.textContent('#pl-rivals')).includes('COM'), 'COMの進み具合が出る');
    // 遠回り：日本→寿司→米→寿司→日本→アメリカ→ハンバーガー→パン
    for (const t of ['富士山', '日本', 'アメリカ合衆国', 'ハンバーガー', 'パン']) {
      await p.waitForSelector(linkT(t));
      await click(p, linkT(t));
      await p.waitForFunction((x) => document.getElementById('pl-title').textContent === x || !document.getElementById('result').classList.contains('hidden'), t);
    }
    await p.waitForSelector('#result:not(.hidden)', { timeout: 30000 });
    const title = await p.textContent('.res-title');
    ok(title.includes('COMの勝ち'), `つよいCOMが最短（3打）で勝つ：${title}`);
    const routes = await p.$$eval('.res-row', (rs) => rs.map((r) => r.querySelector('.sc').textContent));
    ok(routes[0].startsWith('3'), `COMは3打：${routes}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/4-com-result.png`, fullPage: true });
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- フレンド対戦（偽データベース・2画面） ----------
  {
    const ctx = await b.newContext({ viewport: { width: 800, height: 820 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await p.goto(`${BASE}/tests/online.html`);
    await p.waitForTimeout(800);
    let A = p.frame({ url: /pid=alice/ });
    const B = p.frame({ url: /pid=bob/ });
    await A.click('[data-go="online"]');
    await A.fill('#mp-name', 'アリス');
    await A.click('#mp-create');
    await A.waitForSelector('#lobby:not(.hidden)');
    const code = (await A.textContent('#lb-tiles')).trim();
    ok(/^\d{4}$/.test(code), `部屋番号 ${code}`);
    await B.click('[data-go="online"]');
    await B.fill('#mp-name', 'ボブ');
    await B.fill('#mp-code', code);
    await B.click('#mp-join');
    await B.waitForSelector('#lobby:not(.hidden)');
    await A.waitForFunction(() => document.querySelectorAll('#lb-players li').length === 2);
    ok(true, '2人が待合室にいる');
    await A.click('#lb-picker [data-k="custom"]');
    await A.fill('#pk-s', '日本');
    await A.fill('#pk-g', 'サメ');
    await B.waitForFunction(() => document.getElementById('lb-guest').textContent.includes('サメ'), null, { timeout: 4000 });
    ok(true, 'ゲストにお題が見える');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/5-lobby.png` });
    await A.click('#lb-start');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await B.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    ok(true, '2人とも同時にスタート');
    await A.waitForSelector(linkT('寿司'));
    await A.click(linkT('寿司'));
    await B.waitForFunction(() => document.getElementById('pl-rivals').textContent.includes('寿司'), null, { timeout: 4000 });
    ok(true, '相手の現在地が見える');
    // 再読みこみしても続きから
    await A.evaluate(() => { window.onbeforeunload = null; location.reload(); }).catch(() => {});
    await p.waitForTimeout(1500);
    A = p.frame({ url: /pid=alice/ });
    await A.waitForSelector('#play:not(.hidden)', { timeout: 8000 });
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '寿司', null, { timeout: 5000 });
    ok(await A.textContent('#pl-strokes') === '1', '再読みこみしても打数とページが戻る');
    await B.click('#pl-stamp');
    await B.click('.stamps [data-s="👍"]');
    await A.waitForSelector('#stamp-pop .stamp', { timeout: 3000 });
    ok(true, 'スタンプが届く');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/6-online-play.png` });
    await A.waitForSelector(linkT('魚')); await A.click(linkT('魚'));
    await A.waitForSelector(linkT('サメ')); await A.click(linkT('サメ'));
    await A.waitForSelector('#wait-list li', { timeout: 4000 });
    ok(true, '先にゴールした人は待機画面');
    await B.click('[data-play="giveup"]');
    await B.click('.modal [data-a="yes"]');
    await A.waitForSelector('#result:not(.hidden)', { timeout: 5000 });
    await B.waitForSelector('#result:not(.hidden)', { timeout: 5000 });
    ok((await A.textContent('.res-title')).includes('優勝'), `アリス：${await A.textContent('.res-title')}`);
    ok(!(await B.textContent('.res-title')).includes('優勝'), `ボブ：${await B.textContent('.res-title')}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/7-online-result.png` });
    // もう一回
    await A.click('#res-btns button:first-child');
    await B.click('#res-btns button:first-child');
    await A.waitForSelector('#lobby:not(.hidden)');
    ok(await A.isVisible('#lb-start'), 'ホストは次の対戦をスタートできる');
    // フレンド登録
    await B.evaluate(() => { window.confirm = () => true; });
    await B.click('#lb-players li[data-pid="alice"]');
    ok(await B.evaluate(() => JSON.parse(localStorage.getItem('wg_friends') || '[]').some((f) => f.pid === 'alice')), 'フレンドに登録できる');
    // 招待（ボブ → アリス）
    await B.click('#lb-invite');
    await B.click('.modal [data-inv="alice"]');
    await A.waitForSelector('.modal h2:has-text("招待")', { timeout: 4000 });
    ok(true, 'フレンド招待が届く');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `\n${fails} 件失敗` : '\nすべて成功');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
