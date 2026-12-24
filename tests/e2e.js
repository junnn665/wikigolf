// 通しテスト：node tests/e2e.js （python3 -m http.server 8123 を先に起動）
// Wikipedia は tests/mockwiki.js、Firebase は tests/fakenet.js で置きかえる
const { chromium } = require('playwright');
const { handle } = require('./mockwiki.js');
const BASE = process.env.BASE || 'http://localhost:8123';
const SHOTS = process.env.SHOTS || '';

let fails = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) fails++; };

async function setup(ctx, { title = false, bonus = false } = {}) {
  // タイトル画面はふだんのテストでは飛ばす
  if (!title) await ctx.addInitScript(() => { try { sessionStorage.setItem('wg_titled', '1'); } catch { /* 無視 */ } });
  // ログインボーナスもふだんは出さない
  if (!bonus) await ctx.addInitScript(() => { try { localStorage.setItem('wg_nobonus', '1'); } catch { /* 無視 */ } });
  await ctx.route(/ja\.wikipedia\.org\/w\/api\.php/, (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(handle(r.request().url())) }));
  await ctx.route(/upload\.wikimedia\.org|gstatic\.com/, (r) => r.abort());
}
const click = async (p, sel) => { await p.locator(sel).first().click(); };
const linkT = (t) => `#article a.wg-a[data-t="${t}"]`;

(async () => {
  const b = await chromium.launch();
  // ---------- ログインボーナス ----------
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    await setup(ctx, { bonus: true });
    const p = await ctx.newPage();
    // きのうまで3日つづけて来ていたことにする
    await p.addInitScript(() => {
      if (sessionStorage.getItem('lbt')) return;
      sessionStorage.setItem('lbt', '1');
      const d = new Date(); d.setDate(d.getDate() - 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      localStorage.setItem('wg_login', JSON.stringify({ last: k, streak: 3, total: 6, best: 3 }));
      localStorage.setItem('wg_xp', '0');
    });
    await p.goto(BASE + '/index.html');
    await p.waitForSelector('.lbx', { timeout: 5000 });
    const t = await p.textContent('.lbx');
    ok(t.includes('連続 4 日目') && t.includes('通算7日'), 'その日はじめて開くとログインボーナスが出る（連続4日目・通算7日）');
    ok(t.includes('+35 XP'), '4日目のスタンプは +35 XP');
    ok(t.includes('さくら'), '通算7日でボール「さくら」が手に入る');
    ok((await p.locator('.lb7.got').count()) === 4, 'スタンプが4つ押されている');
    ok((await p.evaluate(() => +localStorage.getItem('wg_xp'))) === 35, 'スタンプの経験値が入る');
    // くじを引かずに開きなおしても、くじだけもう一度出る（スタンプは二重にならない）
    await p.reload();
    await p.waitForSelector('.lbx .cup', { timeout: 5000 });
    ok((await p.evaluate(() => +localStorage.getItem('wg_xp'))) === 35, '開きなおしてもスタンプは二重にならない');
    const prizes = await p.evaluate(() => JSON.parse(localStorage.getItem('wg_login')).lot.prizes);
    ok(prizes.length === 3, 'くじの中身が3つ決まっている');
    await click(p, '.lbx .cup');
    await p.waitForSelector('.lot-res.show', { timeout: 4000 });
    const pz = prizes[0];
    const after = await p.evaluate(() => ({ xp: +localStorage.getItem('wg_xp'), x2: +(localStorage.getItem('wg_xp2') || 0), looks: JSON.parse(localStorage.getItem('wg_lotlooks') || '[]') }));
    ok(pz.type === 'xp' ? after.xp === 35 + pz.n : pz.type === 'x2' ? after.x2 === pz.n : after.looks.includes(pz.key), `くじの景品が入る（${pz.type}）`);
    ok((await p.locator('.cup.open').count()) === 3, 'ほかのカップの中身も見える');
    await click(p, '.lbx-ok');
    await p.reload();
    await p.waitForTimeout(1500);
    ok((await p.locator('.lbx').count()) === 0, '同じ日は2回出ない');
    // 査定ポイント：たくさん打つと、速くても点が伸びない
    const pt = await p.evaluate(async () => { const g = await import('./js/golf.js'); return [g.rating(13, 2, 180000).pts, g.rating(5, 2, 150000).pts, g.rating(2, 2, 30000).pts, g.rating(13, 2, 20000).pts]; });
    ok(pt[0] === 0 && pt[3] === 0, `13打（パー2）は速くても0pt（${pt[0]}・${pt[3]}）`);
    ok(pt[1] === 25 && pt[2] === 147, `5打2分半は25pt・パー30秒は147pt（${pt[1]}・${pt[2]}）`);
    await ctx.close();
  }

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
  // ---------- タイトル画面 → 空撮ホーム ----------
  {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    await setup(ctx, { title: true });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/index.html`);
    await p.waitForSelector('#title:not(.hidden)');
    ok(await p.isVisible('.tt-tap'), 'タイトル画面に TAP TO START');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/0-title.png` });
    await p.click('#title');
    await p.waitForSelector('#home.a-intro', { timeout: 4000 });
    ok(true, 'タップするとホームが空撮の演出で出る');
    ok(await p.evaluate(() => document.querySelector('#home .hero').offsetWidth > 300), '演出中もホームの幅がくずれない');
    await p.waitForFunction(() => !document.getElementById('title'), null, { timeout: 4000 });
    ok((await p.textContent('#sc-topic')).includes('→'), `空撮に今日のホール：${await p.textContent('#sc-topic')}`);
    await p.waitForTimeout(3300);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/0-home.png` });
    ok(!(await p.getAttribute('#home', 'class')).includes('a-intro'), '演出のあとは intro が外れる');
    await p.reload();
    await p.waitForSelector('#home:not(.hidden)');
    ok(await p.locator('#title:not(.hidden)').count() === 0, '同じタブで開きなおしたらタイトルは出ない');
    await p.click('[data-go="howto"]');
    await p.click('#howto .btn.icon');
    await p.waitForSelector('#home.a-enter');
    ok(true, 'ホームにもどるとメニューが順に出る');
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
    await p.evaluate(() => localStorage.setItem('wg_coms', '["normal"]'));
    await click(p, '[data-go="setup-com"]');
    await click(p, '#com-list .com-row[data-i="0"] [data-v="oni"]');
    ok(await p.locator('#com-list .com-row').count() === 1, 'COMは最初1人');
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
    ok(title.includes('COMの勝ち'), `おにのCOMが勝つ：${title}`);
    const routes = await p.$$eval('.res-row', (rs) => rs.map((r) => r.querySelector('.sc').textContent));
    ok(/^[34]/.test(routes[0]), `COMは3〜4打：${routes}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/4-com-result.png`, fullPage: true });
    // 複数のCOM：はじめて＋おに＋よわい
    await click(p, '#res-btns .btn.ghost');
    await click(p, '[data-go="setup-com"]');
    await click(p, '#com-add');
    await click(p, '#com-add');
    ok(await p.locator('#com-list .com-row').count() === 3, 'COMを3人に増やせる');
    await click(p, '#com-list .com-row[data-i="0"] [data-v="baby"]');
    await click(p, '#com-list .com-row[data-i="1"] [data-v="oni"]');
    await click(p, '#com-list .com-row[data-i="2"] [data-v="weak"]');
    ok(JSON.parse(await p.evaluate(() => localStorage.getItem('wg_coms'))).map((c) => c.lv).join() === 'baby,oni,weak', '1人ずつ強さを選べて保存される');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/4b-com-setup.png` });
    await click(p, '#setup-topic [data-k="custom"]');
    await p.fill('#pk-s', '日本');
    await p.fill('#pk-g', 'パン');
    await click(p, '#setup-start');
    await p.waitForSelector('#play:not(.hidden)', { timeout: 8000 });
    await p.waitForFunction(() => document.querySelectorAll('#pl-rivals .lb:not(.ghost)').length === 4);
    const rv = await p.textContent('#pl-rivals');
    ok(rv.includes('COM A（はじめて）') && rv.includes('COM B（おに）') && rv.includes('COM C（よわい）'), 'リーダーボードにCOMが3人');
    await click(p, '[data-play="giveup"]');
    await click(p, '.modal [data-a="yes"]');
    await p.waitForSelector('#result:not(.hidden)', { timeout: 60000 });
    ok(await p.locator('.res-row').count() === 4, '結果に4人ならぶ');
    const t2 = await p.textContent('.res-head');
    ok(t2.includes('の勝ち') && (t2.includes('優勝は') || t2.includes('同率1位')), `複数COMの結果：${t2.replace(/\s+/g, ' ').slice(0, 80)}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/4c-com-multi.png`, fullPage: true });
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
    await p.waitForTimeout(1300);
    await B.click('#pl-stamp');
    await B.locator('#st-in').pressSequentially('その記事うまいね！');
    await B.press('#st-in', 'Enter');
    await A.waitForFunction(() => document.getElementById('stamp-pop').textContent.includes('その記事うまいね！'), null, { timeout: 3000 });
    ok(true, '手入力のスタンプが届く');
    // 途中経過の順位表
    ok((await A.textContent('#pl-board-h')).includes('タップで順位表'), 'リーダーボードに途中経過');
    await A.click('#pl-board');
    await A.waitForSelector('#stand-body .card-r');
    const sb = await A.textContent('#stand-body');
    ok(sb.includes('途中経過') && sb.includes('ボブ') && sb.includes('プレイ中'), `順位表：${sb.replace(/\s+/g, ' ').slice(0, 70)}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/6b-standings.png` });
    await A.click('.modal [data-a="close"]');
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
    // 待合室でもスタンプ
    await B.waitForSelector('#lobby:not(.hidden)');
    await p.waitForTimeout(1300);
    await B.click('#lb-stamp');
    await B.fill('#st-in', 'もう1回やろう');
    await B.click('.modal [data-a="send"]');
    await A.waitForFunction(() => document.getElementById('stamp-pop').textContent.includes('もう1回やろう'), null, { timeout: 3000 });
    ok(true, '待合室でもスタンプが届く');
    await A.waitForFunction(() => document.getElementById('lb-chat').textContent.includes('もう1回やろう'), null, { timeout: 3000 });
    ok((await A.textContent('#lb-chat')).includes('その記事うまいね！'), 'メッセージの記録が待合室に残る');
    // 準備OK
    await B.click('#lb-ready');
    await A.waitForFunction(() => document.getElementById('lb-players').textContent.includes('準備OK'), null, { timeout: 3000 });
    ok((await A.textContent('#lb-msg')).includes('準備OK 1/1'), `ホストに準備OKが見える：${await A.textContent('#lb-msg')}`);
    // 投票
    await A.click('#lb-picker [data-k="easy"]');
    await A.click('#lb-mkvote');
    await B.waitForSelector('#lb-vote .vote', { timeout: 3000 });
    await B.click('#lb-vote .vote[data-vi="2"]');
    await A.click('#lb-vote .vote[data-vi="2"]');
    await A.waitForFunction(() => document.querySelector('#lb-vote .vote[data-vi="2"] b').textContent === '2票', null, { timeout: 3000 });
    const cand = (await A.textContent('#lb-vote .vote[data-vi="2"]')).replace(/TEE|PIN|\d票/g, '|').split('|').filter(Boolean);
    await A.click('#lb-vote [data-a="decide"]');
    await B.waitForFunction((g) => document.getElementById('lb-guest').textContent.includes(g), cand[1], { timeout: 3000 });
    ok(true, `投票でお題が決まる：${cand.join(' → ')}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/7b-lobby2.png` });
    await A.click('#lb-picker [data-k="custom"]');
    // フレンド登録
    await B.evaluate(() => { window.confirm = () => true; });
    await B.click('#lb-players li[data-pid="alice"]');
    ok(!(await B.isVisible('.modal [data-a="kick"]')), 'ゲストには「退出させる」が出ない');
    await B.click('.modal [data-a="friend"]');
    ok(await B.evaluate(() => JSON.parse(localStorage.getItem('wg_friends') || '[]').some((f) => f.pid === 'alice')), 'フレンドに登録できる');
    // 招待（ボブ → アリス）
    await B.click('#lb-invite');
    await B.click('.modal [data-inv="alice"]');
    await A.waitForSelector('.modal h2:has-text("招待")', { timeout: 4000 });
    ok(true, 'フレンド招待が届く');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- 対人戦にCOMを混ぜる ----------
  {
    const ctx = await b.newContext({ viewport: { width: 800, height: 820 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/tests/online.html`);
    await p.waitForTimeout(800);
    const A = p.frame({ url: /pid=alice/ });
    const B = p.frame({ url: /pid=bob/ });
    await A.click('[data-go="online"]');
    await A.fill('#mp-name', 'アリス');
    await A.click('#mp-create');
    await A.waitForSelector('#lobby:not(.hidden)');
    const code = (await A.textContent('#lb-tiles')).trim();
    await B.click('[data-go="online"]');
    await B.fill('#mp-name', 'ボブ');
    await B.fill('#mp-code', code);
    await B.click('#mp-join');
    await B.waitForSelector('#lobby:not(.hidden)');
    await A.click('#lb-comlv [data-v="oni"]');
    await A.click('#lb-addcom');
    await A.click('#lb-comlv [data-v="baby"]');
    await A.click('#lb-addcom');
    await B.waitForFunction(() => document.querySelectorAll('#lb-players li.com').length === 2, null, { timeout: 4000 });
    const lp = await B.textContent('#lb-players');
    ok(lp.includes('COM A（おに）') && lp.includes('COM B（はじめて）'), `待合室にCOMが入る：${lp.replace(/\s+/g, ' ').slice(0, 90)}`);
    await B.click('#lb-players li.com');
    ok(await B.locator('#lb-players li.com').count() === 2, 'ゲストはCOMを外せない');
    await A.evaluate(() => { window.confirm = () => true; });
    await A.click('#lb-players li.com:has-text("はじめて")');
    await A.waitForFunction(() => document.querySelectorAll('#lb-players li.com').length === 1, null, { timeout: 3000 });
    ok(true, 'ホストはCOMを外せる');
    ok(!(await A.textContent('#lb-msg')).includes('準備OK 0/2'), `COMは準備OKに数えない：${await A.textContent('#lb-msg')}`);
    await A.click('#lb-picker [data-k="custom"]');
    await A.fill('#pk-s', '日本');
    await A.fill('#pk-g', 'パン');
    await B.waitForFunction(() => document.getElementById('lb-guest').textContent.includes('パン'), null, { timeout: 4000 });
    await A.click('#lb-start');
    await B.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await B.waitForFunction(() => document.getElementById('pl-rivals').textContent.includes('COM A'), null, { timeout: 4000 });
    ok(true, 'プレイ中のリーダーボードにCOM');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    for (const X of [A, B]) {
      await X.click('[data-play="giveup"]');
      await X.click('.modal [data-a="yes"]');
    }
    await B.waitForSelector('#result:not(.hidden)', { timeout: 30000 });
    const rows = await B.$$eval('.res-row', (rs) => rs.map((r) => r.textContent.replace(/\s+/g, ' ')));
    ok(rows.length === 3 && rows[0].includes('COM A'), `人が終わるとCOMは早送りしてカップイン：${rows[0].slice(0, 60)}`);
    ok((await B.textContent('.res-title')).includes('カップインならず'), 'COMに負ける');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- ビンゴのオンライン対戦 ----------
  {
    const ctx = await b.newContext({ viewport: { width: 800, height: 820 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/tests/online.html`);
    await p.waitForTimeout(800);
    const A = p.frame({ url: /pid=alice/ });
    let B = p.frame({ url: /pid=bob/ });
    await A.click('[data-go="online"]');
    await A.fill('#mp-name', 'アリス');
    await A.click('#mp-create');
    await A.waitForSelector('#lobby:not(.hidden)');
    const code = (await A.textContent('#lb-tiles')).trim();
    await B.click('[data-go="online"]');
    await B.fill('#mp-name', 'ボブ');
    await B.fill('#mp-code', code);
    await B.click('#mp-join');
    await B.waitForSelector('#lobby:not(.hidden)');
    await A.click('#lb-kind [data-k="bingo"]');
    await A.waitForSelector('#lb-bgopts:not(.off)');
    ok(!(await A.isVisible('#lb-picker')), 'ビンゴにするとお題えらびが消える');
    await B.waitForFunction(() => document.getElementById('lb-guest').textContent.includes('ビンゴ対戦'), null, { timeout: 4000 });
    ok(true, 'ゲストにビンゴ対戦と見える');
    await A.evaluate(() => {
      const cells = Array.from({ length: 25 }, (_, i) => `ダミー${i}`);
      cells[0] = '寿司'; cells[6] = '魚'; cells[12] = null; cells[18] = 'サメ'; cells[24] = 'クジラ';
      window.__wgBingoCard = { cells, start: '日本' };
    });
    await A.click('#lb-start');
    await B.waitForSelector('#play:not(.hidden) .bg-mini', { timeout: 10000 });
    await A.waitForSelector('#play:not(.hidden) .bg-mini', { timeout: 10000 });
    ok(true, '2人ともビンゴカードでスタート');
    await B.waitForSelector(linkT('寿司'));
    await B.click(linkT('寿司'));
    await A.waitForFunction(() => document.getElementById('pl-rivals').textContent.includes('1マス'), null, { timeout: 4000 });
    ok(true, `相手のビンゴの進み具合が見える：${(await A.textContent('#pl-rivals')).replace(/\s+/g, ' ').slice(0, 80)}`);
    // 再読みこみしてもマスが戻る
    await B.evaluate(() => { window.onbeforeunload = null; location.reload(); }).catch(() => {});
    await p.waitForTimeout(1500);
    B = p.frame({ url: /pid=bob/ });
    await B.waitForSelector('#play:not(.hidden) .bg-mini', { timeout: 8000 });
    await B.waitForFunction(() => document.getElementById('pl-board-h').textContent.includes('マス 1/24'), null, { timeout: 5000 });
    ok(true, '再読みこみしてもビンゴのマスが戻る');
    for (const t of ['魚', 'サメ', 'クジラ']) { await B.waitForSelector(linkT(t)); await B.click(linkT(t)); await B.waitForFunction((x) => document.getElementById('pl-title').textContent === x || !document.getElementById('result').classList.contains('hidden'), t); }
    await B.waitForSelector('#wait-list li', { timeout: 6000 });
    ok((await B.textContent('.modal h2')).includes('BINGO'), 'ビンゴしたら待機画面');
    await A.click('[data-play="giveup"]');
    await A.click('.modal [data-a="yes"]');
    await B.waitForSelector('#result:not(.hidden)', { timeout: 6000 });
    await A.waitForSelector('#result:not(.hidden)', { timeout: 6000 });
    ok((await B.textContent('.res-title')).includes('優勝'), `ボブが優勝：${await B.textContent('.res-title')}`);
    ok((await A.textContent('.res-title')).includes('2位'), `アリスは2位：${await A.textContent('.res-title')}`);
    ok(await B.locator('.res-row .bg-tiny').count() === 2, '結果にみんなのマス');
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/12-bingo-online.png` });
    await A.click('#res-btns .btn.primary');
    await A.waitForSelector('#lobby:not(.hidden)');
    ok(await A.isVisible('#lb-bgopts'), '待合室にもどってもビンゴの設定のまま');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- 新機能：コース作り・OB・クラブ・振り返り・再開・ラウンド・図鑑・チーム戦・観戦 ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 820 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await p.goto(`${BASE}/tests/online.html?n=3`);
    await p.waitForTimeout(800);
    let A = p.frame({ url: /pid=alice/ });
    const B = p.frame({ url: /pid=bob/ });
    const C = p.frame({ url: /pid=carol/ });
    await A.evaluate(() => localStorage.setItem('wg_name', 'アリス'));
    // コースを作る（OB：東京都）
    await A.click('[data-go="courses"]');
    await A.click('#cs-new');
    await A.fill('#ce-name', 'すしコース');
    await A.fill('#ce-s', '日本');
    await A.fill('#ce-g', 'シャーク');
    await A.fill('#ce-h', '東京都');
    await A.click('.modal [data-a="ok"]');
    await A.waitForSelector('.modal [data-a="solo"]', { timeout: 5000 });
    ok((await A.textContent('.modal')).includes('サメ'), 'コースを公開できる（転送先に直る）');
    await A.click('.modal [data-a="solo"]');
    await A.waitForSelector('#intro:not(.hidden) .in-hole', { timeout: 8000 });
    ok((await A.textContent('#intro')).includes('東京都'), 'ホール紹介にOBが出る');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await A.waitForSelector(linkT('東京都'));
    ok(await A.locator('#article a.wg-ob').count() === 1, 'OBのリンクに印がつく');
    ok((await A.textContent('#pl-hz')).includes('東京都'), 'OBの一覧が出る');
    await A.click(linkT('東京都'));
    await A.waitForFunction(() => document.getElementById('pl-strokes').textContent === '1');
    ok(await A.textContent('#pl-title') === '日本', 'OBは+1打でその場にとどまる');
    // クラブ：パター
    await A.click('#pl-clubs');
    await A.click('.club[data-c="p"]');
    await A.waitForSelector('.putt li', { timeout: 5000 });
    ok((await A.textContent('.putt')).includes('魚'), `パターでゴールの手前が分かる：${await A.textContent('.putt')}`);
    await A.click('.modal .btn');
    ok((await A.textContent('#pl-clubs small')).includes('2'), 'クラブはのこり2');
    await A.click(linkT('寿司'));
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '寿司');
    await A.click(linkT('魚'));
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '魚');
    await A.click(linkT('サメ'));
    await A.waitForSelector('#result:not(.hidden)', { timeout: 6000 });
    ok((await A.textContent('.res-sub')).includes('4打'), `OB込みで4打：${await A.textContent('.res-sub')}`);
    ok(await A.locator('.rmap svg').count() === 1, 'ルートの路線図が出る');
    ok((await A.textContent('.sp')).includes('寿司'), `最短ルートが出る：${await A.textContent('.sp-route')}`);
    await A.waitForSelector('#best-box:not(.hidden) .best-row', { timeout: 6000 });
    ok((await A.textContent('#best-box')).includes('最少打数'), `みんなの記録（最少打数・最速）：${(await A.textContent('#best-box .best-h')).trim()}`);
    await A.waitForFunction(() => !document.getElementById('review').textContent.includes('ふり返っています'), null, { timeout: 6000 });
    ok(true, `キャディの振り返り：${(await A.textContent('#review')).slice(11, 80)}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/8-course-result.png` });
    // ほかの人にもコースが見える
    await B.click('[data-go="courses"]');
    await B.waitForSelector('.cs-item', { timeout: 4000 });
    ok((await B.textContent('#cs-list')).includes('すしコース'), 'みんなのコースに並ぶ');
    await B.click('.btn.icon[data-go="home"] >> visible=true');
    // 途中から再開
    await A.click('#res-btns .btn.ghost');
    await A.evaluate(() => window.__wg.startSession({ mode: 'solo', holes: 2, base: { kind: 'custom', start: '日本', goal: '寿司', strict: false, hazards: false, clubs: true } }));
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await A.waitForSelector(linkT('富士山'));
    await A.click(linkT('富士山'));
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '富士山');
    await A.evaluate(() => { window.onbeforeunload = null; location.reload(); }).catch(() => {});
    await p.waitForTimeout(1500);
    A = p.frame({ url: /pid=alice/ });
    await A.waitForSelector('#resume:not(.hidden)', { timeout: 5000 });
    ok((await A.textContent('#resume')).includes('1打'), `ホームに「続きから」：${await A.textContent('#resume')}`);
    await A.click('#resume');
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '富士山', null, { timeout: 8000 });
    ok(await A.textContent('#pl-strokes') === '1', '続きから再開できる');
    await A.click(linkT('日本'));
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '日本');
    await A.click(linkT('寿司'));
    await A.waitForSelector('#result:not(.hidden)', { timeout: 6000 });
    await A.click('#res-btns .btn.primary');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await A.waitForSelector(linkT('寿司'));
    await A.click(linkT('寿司'));
    await A.waitForSelector('#result:not(.hidden)', { timeout: 6000 });
    ok((await A.textContent('.res-head')).includes('ホールインワン') || (await A.textContent('.res-head')).includes('HOLE IN ONE'), `2ホール目はホールインワン：${await A.textContent('.res-en')}`);
    await A.click('#res-btns .btn.primary');
    await A.waitForSelector('.card-r.total');
    ok((await A.textContent('.card-r.total')).includes('4'), `ラウンドの合計：${await A.textContent('.card-r.total')}`);
    // 図鑑・バッジ
    await A.click('#res-btns .btn.ghost');
    await A.click('[data-go="dex"]');
    const got = await A.locator('.bdg.got').count();
    ok(got >= 3, `バッジがもらえる（${got}個）`);
    ok((await A.textContent('#dex-list')).includes('寿司'), '図鑑にたどった記事');
    await A.click('#dex .btn.icon');
    // チーム戦＋観戦
    await A.click('[data-go="online"]');
    await A.fill('#mp-name', 'アリス');
    await A.click('#mp-create');
    await A.waitForSelector('#lobby:not(.hidden)');
    await A.waitForFunction(() => /^\d{4}$/.test(document.getElementById('lb-tiles').textContent.trim()));
    const code = (await A.textContent('#lb-tiles')).trim();
    await B.click('[data-go="online"]');
    await B.fill('#mp-name', 'ボブ');
    await B.fill('#mp-code', code);
    await B.click('#mp-join');
    await B.waitForSelector('#lobby:not(.hidden)');
    await C.click('[data-go="online"]');
    await C.fill('#mp-code', code);
    await C.click('#mp-watch');
    await C.waitForSelector('#spectate:not(.hidden)');
    ok(true, '観戦で入れる');
    await A.waitForFunction(() => document.querySelectorAll('#lb-players li').length === 2);
    ok(true, '観戦の人は参加者に入らない');
    await A.click('#lb-mode [data-m="team"]');
    await A.click('#lb-picker [data-k="custom"]');
    await A.fill('#pk-s', '日本');
    await A.fill('#pk-g', 'サメ');
    await B.waitForFunction(() => document.getElementById('lb-guest').textContent.includes('チーム戦'), null, { timeout: 4000 });
    ok(true, 'ゲストにチーム戦と分かる');
    await A.click('#lb-start');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 14000 });
    await B.waitForSelector('#play:not(.hidden)', { timeout: 14000 });
    await A.waitForSelector(linkT('寿司'));
    await A.click(linkT('寿司'));
    await B.waitForFunction(() => document.getElementById('pl-title').textContent === '寿司', null, { timeout: 5000 });
    ok(await B.textContent('#pl-strokes') === '1', 'チーム戦：相方の画面も動く');
    await A.waitForSelector(linkT('魚'));
    await A.click(linkT('魚'));
    await p.waitForTimeout(400);
    ok(await A.textContent('#pl-title') === '寿司', 'チーム戦：相方の番には打てない');
    await B.click(linkT('魚'));
    await A.waitForFunction(() => document.getElementById('pl-title').textContent === '魚', null, { timeout: 5000 });
    await C.waitForFunction(() => document.getElementById('sp-feed').textContent.includes('魚'), null, { timeout: 5000 });
    ok(true, `観戦：実況が流れる「${(await C.textContent('#sp-feed li')).slice(8, 60)}」`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/9-team-spectate.png` });
    await A.waitForSelector(linkT('サメ'));
    await A.click(linkT('サメ'));
    await A.waitForSelector('#result:not(.hidden)', { timeout: 8000 });
    await B.waitForSelector('#result:not(.hidden)', { timeout: 8000 });
    ok((await B.textContent('.res-sub')).includes('3打'), `チーム戦の結果：${await B.textContent('.res-sub')}`);
    await C.waitForFunction(() => document.getElementById('sp-feed').textContent.includes('カップイン'), null, { timeout: 5000 });
    ok(true, '観戦：カップインの実況');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  // ---------- 第3弾：リプレイ・COMの思考・履歴・週間リーグ・レベル・文字・キック・観戦から参加 ----------
  {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 820 } });
    await setup(ctx);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); });
    await p.goto(`${BASE}/tests/online.html?n=3`);
    await p.waitForTimeout(800);
    const A = p.frame({ url: /pid=alice/ });
    const B = p.frame({ url: /pid=bob/ });
    const C = p.frame({ url: /pid=carol/ });
    // COM：性格・思考・リプレイ
    await A.evaluate(() => localStorage.setItem('wg_name', 'アリス'));
    await A.click('[data-go="setup-com"]');
    await A.selectOption('#com-list select[data-st="0"]', 'hub');
    ok(JSON.parse(await A.evaluate(() => localStorage.getItem('wg_coms')))[0].st === 'hub', 'COMの性格を選べる');
    await A.click('#com-rule [data-r="pts"]');
    ok((await A.textContent('#com-rule-d')).includes('pt'), 'COM対戦でpt勝負を選べる');
    await A.click('#setup-topic [data-k="custom"]');
    await A.fill('#pk-s', '日本');
    await A.fill('#pk-g', 'サメ');
    await A.click('#setup-start');
    await A.waitForSelector('#play:not(.hidden)', { timeout: 10000 });
    await A.waitForSelector('#pl-rivals .think', { timeout: 8000 });
    ok(true, `COMの思考が見える：${await A.textContent('#pl-rivals .think')}`);
    ok((await A.textContent('#pl-rivals')).includes('大物'), 'COMの名前に性格');
    // 文字の大きさ
    await A.click('#pl-fs');
    ok(await A.evaluate(() => document.body.dataset.fs) === '1', '文字を大きくできる');
    {
      const w = await ctx.newPage();
      await w.goto(`${BASE}/index.html?pid=wide`);
      await w.click('[data-go="setup-com"]');
      await w.click('#setup-topic [data-k="custom"]');
      await w.fill('#pk-s', '日本'); await w.fill('#pk-g', 'サメ');
      await w.click('#setup-start');
      await w.waitForSelector('#play:not(.hidden) #pl-rivals .lb', { timeout: 10000 });
      ok(await w.evaluate(() => getComputedStyle(document.getElementById('pl-board')).gridArea.startsWith('board')), '横長の画面ではリーダーボードが横');
      if (SHOTS) await w.screenshot({ path: `${SHOTS}/10-wide.png` });
      await w.close();
    }
    await A.click('#pl-fs'); await A.click('#pl-fs');
    // キャディ：ピンの言葉
    await A.click('[data-play="find"]');
    await A.waitForSelector('#fd-chips .chip', { timeout: 5000 });
    await A.click('#fd-chips .chip');
    ok((await A.inputValue('#fd-q')).length > 0, `キャディにピンの言葉：${await A.textContent('#fd-chips')}`);
    await A.click('.modal [data-a="close"]');
    for (const t of ['寿司', '魚', 'サメ']) { await A.waitForSelector(linkT(t)); await A.click(linkT(t)); }
    await A.waitForSelector('#result:not(.hidden)', { timeout: 60000 });
    ok((await A.textContent('.res-head')).includes('ptで勝負'), `pt勝負の結果：${(await A.textContent('.res-sub')).slice(0, 60)}`);
    ok(await A.locator('.res-row .ptb.main').count() >= 1, `結果にptが大きく出る：${await A.textContent('.res-row .ptb')}`);
    await A.click('#res-btns button:has-text("リプレイ")');
    await A.waitForSelector('.rp-list li', { timeout: 3000 });
    await p.waitForTimeout(1200);
    ok((await A.textContent('.rp-list')).includes('あなた'), `リプレイが動く：${(await A.textContent('#rp-clock'))}`);
    await A.click('.modal [data-a="close"]');
    await A.click('#res-btns button:has-text("お気に入り")');
    ok(await A.evaluate(() => JSON.parse(localStorage.getItem('wg_favs')).length === 1), 'お題をお気に入りにできる');
    // 履歴・お気に入りから選ぶ
    await A.click('#res-btns .btn.ghost');
    ok(/Lv\d+/.test(await A.textContent('#home-hcp')), `ホームにレベル：${await A.textContent('#home-hcp')}`);
    await A.click('[data-go="setup-solo"]');
    await A.click('#setup-topic [data-k="easy"]');
    await A.click('#setup-topic [data-a="hist"]');
    await A.waitForSelector('.hs-pick');
    await A.click('.hs-pick');
    ok(await A.inputValue('#pk-g') === 'サメ', '履歴からお題を選べる');
    await A.click('#setup .btn.icon');
    // 週間リーグ
    await A.click('[data-go="daily-board"]');
    await A.click('#dy-tabs [data-t="week"]');
    await A.waitForFunction(() => !document.getElementById('dy-body').textContent.includes('読みこみ中'), null, { timeout: 5000 });
    ok((await A.textContent('#dy-body')).includes('今週'), '週間リーグが見られる');
    await A.click('#daily .btn.icon');
    // ビンゴ（ななめ：寿司・魚・FREE・サメ・クジラ）
    await A.click('[data-go="bingo"]');
    ok(await A.isVisible('#bg-start'), 'ビンゴの画面が開く');
    await A.evaluate(() => {
      const cells = Array.from({ length: 25 }, (_, i) => `ダミー${i}`);
      cells[0] = '寿司'; cells[6] = '魚'; cells[12] = null; cells[18] = 'サメ'; cells[24] = 'クジラ';
      window.__wg.bingo({ cells, start: '日本', lines: 1, daily: null });
    });
    await A.waitForSelector('#play:not(.hidden) .bg-mini', { timeout: 8000 });
    await A.waitForSelector(linkT('寿司'));
    ok(await A.locator('#article a.wg-mark').count() === 1, 'ビンゴのマスへのリンクに印');
    for (const t of ['寿司', '魚', 'サメ']) { await A.waitForSelector(linkT(t)); await A.click(linkT(t)); await A.waitForFunction((x) => document.getElementById('pl-title').textContent === x, t); }
    ok((await A.textContent('#pl-board-h')).includes('0 / 1列'), `ビンゴの進み具合：${await A.textContent('#pl-board-h')}`);
    await A.click('#pl-board');
    await A.waitForSelector('.bg-card button.on');
    ok(await A.locator('.bg-card button.on:not(.free)').count() === 3, 'カードで3マス埋まっている');
    await A.click('.modal [data-a="close"]');
    await A.click(linkT('クジラ'));
    await A.waitForSelector('#result:not(.hidden)', { timeout: 8000 });
    ok((await A.textContent('.res-head')).includes('4打でビンゴ'), `ビンゴの結果：${await A.textContent('.res-title')}`);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/11-bingo.png` });
    await A.click('#res-btns .btn.ghost');
    // 着せかえ
    await A.click('[data-go="looks"]');
    await A.waitForSelector('.lk');
    ok(await A.locator('.lk.locked').count() > 0, 'まだ使えない着せかえにはカギ');
    ok(await A.locator('.lk[data-k="mark"][data-id="🎱"]:not(.locked)').count() === 1, 'ビンゴのバッジでマークが手に入る');
    await A.click('.lk[data-k="mark"][data-id="🎱"]');
    await A.click('.modal [data-a="close"]');
    // キック・観戦から参加
    await A.click('[data-go="online"]');
    await A.click('#mp-create');
    await A.waitForFunction(() => /^\d{4}$/.test(document.getElementById('lb-tiles').textContent.trim()));
    const code = (await A.textContent('#lb-tiles')).trim();
    await B.click('[data-go="online"]'); await B.fill('#mp-name', 'ボブ'); await B.fill('#mp-code', code); await B.click('#mp-join');
    await A.waitForFunction(() => document.querySelectorAll('#lb-players li').length === 2);
    await A.evaluate(() => { window.confirm = () => true; });
    await A.click('#lb-players li[data-pid="bob"]');
    await A.click('.modal [data-a="kick"]');
    await B.waitForSelector('#home:not(.hidden)', { timeout: 4000 });
    ok(true, 'ホストは退出させられる');
    await C.click('[data-go="online"]'); await C.fill('#mp-name', 'キャロル'); await C.fill('#mp-code', code); await C.click('#mp-watch');
    await C.waitForSelector('#spectate:not(.hidden)');
    await C.click('#sp-join');
    await C.waitForSelector('#lobby:not(.hidden)', { timeout: 4000 });
    ok(true, '観戦から参加できる');
    await A.waitForFunction(() => document.getElementById('lb-players').textContent.includes('キャロル'), null, { timeout: 3000 });
    ok(/Lv\d/.test(await A.textContent('#lb-players')), '待合室にレベル');
    ok((await A.textContent('#lb-players')).includes('🎱 アリス'), '待合室で名前の横にマーク');
    await A.click('#lb-players li[data-pid="carol"]');
    await A.click('.modal [data-a="host"]');
    await C.waitForSelector('#lb-host:not(.hidden)', { timeout: 3000 });
    ok(true, 'ホストを渡せる');
    ok(errs.length === 0, `エラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
  await b.close();
  console.log(fails ? `\n${fails} 件失敗` : '\nすべて成功');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
