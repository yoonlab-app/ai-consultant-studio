// 아이폰 크기 화면에서 AI 단톡방을 눌러 보는 테스트
// 실행: node tests/chat-mobile.cjs   (SCREENSHOT_DIR=<폴더>를 주면 스크린샷을 남깁니다)
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json; charset=utf-8' };
const SHOT_DIR = process.env.SCREENSHOT_DIR || '';

function serve() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
      const file = path.join(ROOT, rel);
      if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

function sse(text) {
  const pieces = text.match(/[\s\S]{1,30}/g) || [''];
  return pieces.map((p, i) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: p }, finish_reason: i === pieces.length - 1 ? 'stop' : null }] }) + '\n\n').join('') + 'data: [DONE]\n\n';
}

const API_SETTINGS = {
  activeProvider: 'openai', persistKeys: true, schema: 7, speed: 'fast',
  providers: {
    openai: { apiKey: 'sk-test-dummy', model: 'gpt-6.2-sol', customModel: '', endpoint: '', temperature: 0.7, maxTokens: 32768 },
    gemini: { apiKey: 'AIzaSyTestDummy1234567890abcdefghijklmn', model: 'gemini-3.8-flash', customModel: '', endpoint: '', temperature: 0.7, maxTokens: 32768 }
  }
};

const ok = (name, extra) => console.log('ok    ' + name + (extra ? ' (' + extra + ')' : ''));
async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
  });
  await context.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ contentType: 'text/css', body: '' }));

  const calls = { openai: [], gemini: [] };
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
  let aiDelay = 1200;
  // 같은 엔진 멤버 둘을 한 번에 부를 때는 [role]별 JSON으로 답한다(묶음 호출 경로).
  const BATCH_TEXTS = {
    risk: '핵심은 예산입니다. 300만원부터 정하고 나머지를 나누세요.',
    editor: '핵심은 예산입니다. 문장을 짧게 다듬어 예산부터 앞에 놓았습니다.'
  };
  // 기준표 모드 응답(JSON 한 장). 카드 렌더링·복사 검증에 쓴다.
  const BENCH_JSON = {
    score: 72,
    verdict: '값은 맞지만 일정이 낙관적입니다',
    kind: 'quote',
    effort_label: '적정 공수',
    effort_value: '개발 3~5일',
    value_label: '적정 견적',
    value_value: '150~250만 원',
    risks: ['번역·검수 공수가 견적에 없습니다', '출시일이 QA 기간을 빼고 잡혔습니다', '유지보수 조건이 비어 있습니다'],
    action: '견적서에 검수 2일과 유지보수 범위를 넣으세요'
  };
  await context.route('https://api.openai.com/**', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    calls.openai.push(body);
    await new Promise(r => setTimeout(r, aiDelay)); // 4명이 동시에 뜨는지 재려고 일부러 늦춘다
    const sys = String((body.messages && body.messages[0] && body.messages[0].content) || '');
    if (sys.includes('기준 판정관')) {
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(JSON.stringify(BENCH_JSON)) });
      return;
    }
    if (sys.includes('"replies"')) {
      const roles = Object.keys(BATCH_TEXTS).filter(id => sys.includes('"' + id + '"'));
      const answer = JSON.stringify({ replies: roles.map(id => ({ role: id, text: BATCH_TEXTS[id] })) });
      await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(answer) });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse('핵심은 예산입니다. 먼저 300만원부터 정하고 나머지를 나누세요.') });
  });
  await context.route('https://generativelanguage.googleapis.com/**', async route => {
    calls.gemini.push(route.request().url());
    await new Promise(r => setTimeout(r, 1200));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: '지표부터 정하세요. 확인할 숫자가 없으면 판단이 흔들립니다.' }] }, finishReason: 'STOP' }] }) });
  });
  await context.route('https://yoonlab-oauth.*.workers.dev/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));

  // 새로 고쳐도 다시 심지 않도록(키를 지우는 시나리오가 있다) 처음 한 번만 넣는다.
  await context.addInitScript(settings => {
    if (localStorage.getItem('__seeded')) return;
    localStorage.setItem('__seeded', '1');
    localStorage.setItem('ai_consultant_studio_api_v4', JSON.stringify(settings));
  }, API_SETTINGS);
  // 타임아웃을 실제 25초만큼 기다리지 않도록 짧게 잡는다(가짜 응답 1.2초보다 길게).
  await context.addInitScript(() => { window.__AI_REPLY_TIMEOUT_MS = Number(localStorage.getItem('__test_timeout')) || 2500; });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  // 동기화 서버는 401로 흉내 내므로(로그인 전 상태) 그 401 소음은 뺀다.
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (/401 \(Unauthorized\)/.test(m.text())) return;
    // 일부로 404를 돌려주는 검증(모델 없음)에서 생기는 브라우저 안내는 뺀다.
    if (/404 \(Not Found\)/.test(m.text())) return;
    errors.push(m.text());
  });
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForSelector('.gc-composer');

  // 시작하기 화면은 매번 첫 진입에 뜬다. 대화방으로 들어가는 헬퍼.
  async function enterChat() {
    if (await page.isVisible('#viewStart')) {
      await page.click('#btnStart');
      await page.waitForSelector('#viewStart', { state: 'hidden' });
    }
  }

  // 0) 첫 진입: 시작하기 화면
  assert.equal(await page.isVisible('#viewStart'), true, '시작하기 화면이 안 떴습니다');
  const startInfo = await page.evaluate(() => {
    const q = s => document.querySelector(s);
    const cta = q('#btnStart').getBoundingClientRect();
    return {
      title: q('.gc-start-title').textContent.trim(),
      sub: q('.gc-start-sub').textContent.trim(),
      cta: q('#btnStart').textContent.trim(),
      logo: q('.gc-start-logo').getAttribute('src'),
      logoW: q('.gc-start-logo').naturalWidth,
      logoH: Math.round(q('.gc-start-logo').getBoundingClientRect().height),
      ctaH: Math.round(cta.height),
      ctaGap: Math.round(window.innerHeight - cta.bottom),
      alt: !q('#btnStartNew').classList.contains('gc-hidden'),
      overflowX: document.documentElement.scrollWidth - window.innerWidth
    };
  });
  assert.equal(startInfo.title, '브레인톡');
  assert.match(startInfo.sub, /AI 팀원/);
  assert.equal(startInfo.cta, '시작하기');
  assert.match(startInfo.logo, /assets\/braintalk-icon-512\.png/);
  assert.ok(startInfo.logoW > 0, '시작하기 로고 이미지를 못 불러옴');
  assert.ok(startInfo.logoH >= 80, String(startInfo.logoH));
  assert.ok(startInfo.ctaH >= 52, '시작하기 버튼이 작습니다 ' + startInfo.ctaH);
  assert.ok(startInfo.ctaGap >= 16, '시작하기 버튼이 화면 바닥에 붙었습니다 ' + startInfo.ctaGap);
  assert.equal(startInfo.alt, false, '기록이 없는데 [새 대화로 시작]이 보입니다');
  assert.ok(startInfo.overflowX <= 0, '가로 넘침 ' + startInfo.overflowX + 'px');
  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'braintalk-start.png') });
  }
  ok('첫 진입에 시작하기 화면이 뜨고 [시작하기]가 안전 여백 안에 있다', startInfo.ctaH + 'px 높이, 바닥 여백 ' + startInfo.ctaGap + 'px');
  await enterChat();
  assert.equal(await page.isHidden('#viewStart'), true);

  // 1) 헤더와 빈 화면 뱃지의 인원 수가 같아야 한다
  const badge = (await page.textContent('#chatEmptyBadge')).trim();
  const head = (await page.textContent('#chatHeadSub')).trim();
  assert.equal(badge, '4명 참여 중', badge);
  assert.ok(head.startsWith('4명 참여 중'), head);
  ok('빈 화면 뱃지와 헤더의 인원 수가 같다', head);

  // 2) 기본 멤버의 엔진이 섞여 있고, 칩에 그대로 보인다
  const engines = await page.$$eval('.gc-chip-engine', els => els.map(e => e.textContent.trim()));
  assert.equal(engines.length, 4, JSON.stringify(engines));
  assert.ok(new Set(engines.map(e => e.split(' ')[0])).size >= 3, JSON.stringify(engines));
  ok('기본 멤버 엔진이 섞여 있다', engines.join(' / '));

  // 3) 하단 입력창·버튼이 화면 바닥에서 20px 이상 떠 있어야 한다(아이폰 하단 툴바 대비)
  const gap = await page.evaluate(() => {
    const send = document.querySelector('#btnChatSend').getBoundingClientRect();
    return Math.round(window.innerHeight - send.bottom);
  });
  assert.ok(gap >= 18, '하단 여백이 ' + gap + 'px');
  const composerPad = await page.evaluate(() => getComputedStyle(document.querySelector('.gc-composer')).paddingBottom);
  assert.match(composerPad, /(2[0-9]|[3-9][0-9])px/);
  ok('입력창·보내기 버튼이 화면 바닥에서 떨어져 있다', 'gap ' + gap + 'px, padding-bottom ' + composerPad);

  // 3-1) 상단 헤더·칩 바는 문서를 밀어도 위로 올라가지 않는다(아이폰 새로고침·스크롤 버그)
  const pinned = await page.evaluate(() => {
    const top = s => Math.round(document.querySelector(s).getBoundingClientRect().top);
    const before = { header: top('.gc-header'), chips: top('.gc-room') };
    window.scrollTo(0, 600);
    document.documentElement.scrollTop = 600;
    document.body.scrollTop = 600;
    document.querySelector('#chatInput').scrollIntoView({ block: 'end' });
    return {
      before,
      after: { header: top('.gc-header'), chips: top('.gc-room') },
      scrollY: Math.round(window.scrollY),
      docScrollable: document.documentElement.scrollHeight > window.innerHeight + 1,
      appH: getComputedStyle(document.documentElement).getPropertyValue('--gc-app-height').trim()
    };
  });
  assert.equal(pinned.before.header, 0, '헤더 top ' + pinned.before.header);
  assert.ok(pinned.before.chips > 0 && pinned.before.chips < 80, '칩 바 top ' + pinned.before.chips);
  assert.equal(pinned.after.header, 0, '스크롤 후 헤더가 밀렸습니다: ' + pinned.after.header);
  assert.equal(pinned.after.chips, pinned.before.chips, '스크롤 후 칩 바가 밀렸습니다');
  assert.equal(pinned.scrollY, 0, '문서가 스크롤됐습니다');
  assert.equal(pinned.docScrollable, false, '문서가 스크롤될 수 있습니다');
  assert.equal(pinned.appH, '844px');
  ok('스크롤을 밀어도 상단 헤더·칩 바가 제자리에 있다', 'header ' + pinned.after.header + 'px, chips ' + pinned.after.chips + 'px');

  // 3-2) 키보드·툴바로 보이는 높이가 바뀌었다 돌아와도 헤더는 맨 위, 입력창은 바닥에 붙는다
  await page.setViewportSize({ width: 390, height: 520 });
  // 헤드리스 브라우저는 뷰포트를 바꾸고도 resize 이벤트를 늦게 보내거나 건너뛰기도 한다.
  // 실제 브라우저처럼 한 번 알려 주고, 화면 높이가 맞을 때까지 기다린다.
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForFunction(() => Math.round(document.querySelector('.gc-composer').getBoundingClientRect().bottom) === window.innerHeight, null, { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(100);
  const smallView = await page.evaluate(() => ({
    header: Math.round(document.querySelector('.gc-header').getBoundingClientRect().top),
    composer: Math.round(document.querySelector('.gc-composer').getBoundingClientRect().bottom),
    h: window.innerHeight,
    appH: getComputedStyle(document.documentElement).getPropertyValue('--gc-app-height').trim()
  }));
  assert.equal(smallView.header, 0, '높이가 줄자 헤더가 밀렸습니다');
  assert.ok(Math.abs(smallView.composer - smallView.h) <= 1, '입력창이 바닥에서 떨어짐: ' + smallView.composer + '/' + smallView.h);
  assert.equal(smallView.appH, smallView.h + 'px');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForFunction(() => Math.round(document.querySelector('.gc-composer').getBoundingClientRect().bottom) === window.innerHeight, null, { timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(100);
  const backView = await page.evaluate(() => ({
    header: Math.round(document.querySelector('.gc-header').getBoundingClientRect().top),
    composer: Math.round(document.querySelector('.gc-composer').getBoundingClientRect().bottom)
  }));
  assert.equal(backView.header, 0, '높이가 돌아오자 헤더가 밀렸습니다');
  assert.equal(backView.composer, 844, '입력창이 바닥에 안 붙었습니다: ' + backView.composer);
  ok('키보드·툴바로 높이가 바뀌어도 헤더와 입력창이 제자리다');

  // 4) 멤버 모달에서 AI 를 바꾸고 저장한 뒤, 새로 고쳐도 그대로여야 한다
  await page.click('#btnChatMembers');
  await page.waitForSelector('#memberModal:not(.gc-hidden)');
  const riskRow = page.locator('.gc-member', { hasText: '리스크 검토' });
  await riskRow.locator('select').first().selectOption('openai');
  await page.waitForTimeout(150);
  const savedProvider = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ai_group_chat_room_v1') || '{}');
    return (d.members || []).find(m => m.roleId === 'risk').providerId;
  });
  assert.equal(savedProvider, 'openai');
  await page.click('#btnMemberDone');
  await page.waitForTimeout(200);
  const chipAfter = await page.$$eval('.gc-chip', els => els.map(e => e.textContent.trim()));
  assert.ok(chipAfter.some(t => t.includes('리스크 검토') && t.includes('OpenAI')), JSON.stringify(chipAfter));
  ok('멤버 모달에서 AI 를 바꾸면 칩에 바로 보인다', chipAfter.join(' / '));

  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.gc-composer');
  await enterChat();
  await page.waitForTimeout(300);
  const chipsReload = await page.$$eval('.gc-chip', els => els.map(e => e.textContent.trim()));
  assert.ok(chipsReload.some(t => t.includes('리스크 검토') && t.includes('OpenAI')), JSON.stringify(chipsReload));
  ok('새로 고쳐도 바꾼 AI 가 그대로 남는다');

  // 5) 보내면 같은 엔진(OpenAI) 멤버 둘은 한 번의 호출로 함께 답한다
  const before = calls.openai.length;
  const started = Date.now();
  await page.fill('#chatInput', '예산 300만원으로 캠페인 기획안을 다듬어 줘');
  await page.click('#btnChatSend');
  await page.waitForTimeout(400);
  const during = calls.openai.length - before;
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
  const elapsed = Date.now() - started;
  assert.equal(during, 1, '같은 엔진 둘인데 호출이 ' + during + '건 나갔습니다');
  assert.equal(calls.openai.length - before, 1, '묶음 호출 뒤 개별 호출이 더 나갔습니다');
  assert.ok(elapsed < 1900 * 2, elapsed + 'ms'); // 한 명씩 1.2초씩이면 2.4초 넘게 걸린다
  const aiBubbles = await page.$$eval('.gc-col', els => els.filter(e => e.querySelector('.gc-engine')).length);
  assert.ok(aiBubbles >= 3, '답변 수 ' + aiBubbles);
  const roundTexts = await page.$$eval('.gc-row:not(.gc-row-me) .gc-bubble', els => els.map(e => e.textContent.trim()));
  assert.ok(roundTexts.includes(BATCH_TEXTS.risk), JSON.stringify(roundTexts));
  assert.ok(roundTexts.includes(BATCH_TEXTS.editor), JSON.stringify(roundTexts));
  ok('같은 엔진 멤버 둘을 한 번의 호출로 답한다', during + '건 호출, 총 ' + elapsed + 'ms, 말풍선 ' + aiBubbles + '개');

  // 6) 짧게 답하라고 시켰는지(프롬프트·max_tokens)
  const first = calls.openai[before];
  const body = JSON.stringify(first);
  assert.match(body, /2~3문장/);
  // 묶음 호출은 멤버 수 * 450 이상으로 잡아 문장이 중간에 잘리지 않게 한다.
  const tokens = Number(first.max_completion_tokens || first.max_tokens);
  assert.ok(tokens >= 900, String(tokens));
  ok('짧은 답변 지시와 충분한 max_tokens', 'max_tokens ' + tokens);

  // 6-1) 이름·아이콘·PWA 메타가 브레인톡으로 바뀌었다
  const brand = await page.evaluate(() => {
    const q = sel => document.querySelector(sel);
    return {
      title: document.title,
      appName: (q('meta[name="application-name"]') || {}).content || '',
      apple: (q('meta[name="apple-mobile-web-app-title"]') || {}).content || '',
      header: (q('.gc-title') || {}).textContent || '',
      logo: (q('.gc-logo') || {}).getAttribute ? q('.gc-logo').getAttribute('src') : '',
      logoWidth: q('.gc-logo') ? q('.gc-logo').naturalWidth : 0,
      favicon: (q('link[rel="icon"]') || {}).getAttribute ? q('link[rel="icon"]').getAttribute('href') : '',
      touch: (q('link[rel="apple-touch-icon"]') || {}).getAttribute ? q('link[rel="apple-touch-icon"]').getAttribute('href') : '',
      manifest: (q('link[rel="manifest"]') || {}).getAttribute ? q('link[rel="manifest"]').getAttribute('href') : ''
    };
  });
  assert.match(brand.title, /브레인톡/);
  assert.equal(brand.appName, '브레인톡');
  assert.equal(brand.apple, '브레인톡');
  assert.match(brand.header.trim(), /브레인톡/);
  assert.match(brand.logo, /assets\/braintalk-icon/);
  assert.ok(brand.logoWidth > 0, '상단 로고 이미지를 불러오지 못했습니다');
  assert.match(brand.favicon, /assets\/favicon\.png/);
  assert.match(brand.touch, /assets\/apple-touch-icon\.png/);
  assert.equal(brand.manifest, 'manifest.json');
  const mf = await page.evaluate(async () => (await fetch('manifest.json')).json());
  assert.equal(mf.name, '브레인톡');
  assert.ok((mf.icons || []).some(i => /assets\/braintalk-icon-512\.png/.test(i.src)), JSON.stringify(mf.icons));
  ok('이름·아이콘·PWA 메타가 브레인톡으로 바뀌었다', brand.header.trim() + ' / ' + brand.logo);

  // 길게 누르기·스크롤 취소를 확인하려면 화면보다 대화가 길어야 한다.
  await page.fill('#chatInput', '예산과 일정을 함께 정리해 줘');
  await page.click('#btnChatSend');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
  await page.waitForTimeout(250);

  // 6-2) 길게 누르기: 420ms 넘게 누르면 메뉴가 열리고, 스크롤하면 열리지 않는다
  const pressBubble = async (sel, holdMs) => {
    const loc = page.locator(sel).last();
    await loc.scrollIntoViewIfNeeded();
    const b = await loc.boundingBox();
    await loc.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: b.x + 20, clientY: b.y + 12 });
    await page.waitForTimeout(holdMs);
    await loc.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, button: 0, clientX: b.x + 20, clientY: b.y + 12 });
  };
  await pressBubble('.gc-row-me .gc-bubble', 520);
  await page.waitForSelector('#msgAction:not(.gc-hidden)', { timeout: 2000 });
  assert.equal(await page.isVisible('#btnMsgCopyAll'), true);
  assert.equal(await page.isVisible('#btnMsgCopyPart'), true);
  assert.equal(await page.isVisible('#btnMsgReply'), true);
  ok('말풍선을 길게 누르면 전체 복사·부분 선택 복사·답장하기 메뉴가 열린다');
  await page.click('#btnMsgActionClose');
  assert.equal(await page.isHidden('#msgAction'), true);

  // 스크롤하면 길게 누르기가 취소된다
  const sb = await page.locator('.gc-row-me .gc-bubble').last().boundingBox();
  await page.locator('.gc-row-me .gc-bubble').last().dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0, clientX: sb.x + 10, clientY: sb.y + 8 });
  const moved = await page.evaluate(() => {
    const box = document.querySelector('#chatMessages');
    const before = box.scrollTop;
    box.scrollTop = before > 20 ? before - 20 : before + 40;
    return box.scrollTop !== before;
  });
  assert.ok(moved, '스크롤할 수 없는 화면입니다');
  await page.waitForTimeout(520);
  assert.equal(await page.isHidden('#msgAction'), true, '스크롤했는데 메뉴가 열렸습니다');
  await page.locator('.gc-row-me .gc-bubble').last().dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, button: 0 });
  ok('스크롤하면 길게 누르기가 취소된다');

  // 6-3) ··· 버튼 → 전체 복사 (클립보드 + 토스트)
  await page.locator('.gc-row-me .gc-more').last().click();
  await page.waitForSelector('#msgAction:not(.gc-hidden)');
  const actionQuote = (await page.textContent('#msgActionQuote')).trim();
  await page.click('#btnMsgCopyAll');
  await page.waitForTimeout(150);
  const copiedAll = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copiedAll.trim(), actionQuote);
  assert.match(await page.textContent('#toastContainer'), /복사했습니다/);
  ok('전체 복사가 말풍선 글을 클립보드에 넣고 토스트를 띄운다', copiedAll.slice(0, 18) + '…');

  // 6-4) 부분 선택 복사: 전용 시트에서 고른 부분만 복사된다
  await page.locator('.gc-row-me .gc-more').last().click();
  await page.waitForSelector('#msgAction:not(.gc-hidden)');
  await page.click('#btnMsgCopyPart');
  await page.waitForSelector('#selectCopyModal:not(.gc-hidden)');
  const sheetText = await page.inputValue('#selectCopyText');
  assert.equal(sheetText.trim(), actionQuote);
  await page.evaluate(() => { const ta = document.querySelector('#selectCopyText'); ta.focus(); ta.setSelectionRange(0, 8); });
  await page.waitForTimeout(80);
  assert.match((await page.textContent('#selectCopyCount')).trim(), /8자/);
  await page.click('#btnSelectCopySelection');
  await page.waitForTimeout(150);
  const copiedPart = await page.evaluate(() => navigator.clipboard.readText());
  assert.equal(copiedPart, sheetText.slice(0, 8));
  assert.equal(await page.isHidden('#selectCopyModal'), true);
  ok('부분 선택 복사로 고른 부분만 복사된다', copiedPart);

  // 6-5) 답장하기: 입력창 위 인용 미리보기 → 전송하면 인용 블록과 프롬프트 맥락
  const aiBubble = page.locator('.gc-row:not(.gc-row-me) .gc-bubble').first();
  await aiBubble.scrollIntoViewIfNeeded();
  const aiText = (await aiBubble.innerText()).trim();
  await page.locator('.gc-row:not(.gc-row-me) .gc-more').first().click();
  await page.waitForSelector('#msgAction:not(.gc-hidden)');
  await page.click('#btnMsgReply');
  await page.waitForSelector('#chatReplyBar:not(.gc-hidden)');
  const replyBar = (await page.textContent('#chatReplyBar')).trim();
  assert.match(replyBar, /에게 답장/);
  assert.ok(replyBar.includes(aiText.slice(0, 8)), replyBar);
  ok('답장하기를 고르면 입력창 위에 인용 미리보기가 뜬다', replyBar.slice(0, 24) + '…');

  const openaiBeforeReply = calls.openai.length;
  await page.fill('#chatInput', '그 기준으로 다음 단계만 정리해 줘');
  await page.click('#btnChatSend');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
  await page.waitForTimeout(200);
  const quoteInMine = (await page.locator('.gc-row-me .gc-quote').last().innerText()).trim();
  assert.ok(quoteInMine.includes(aiText.slice(0, 8)), quoteInMine);
  assert.equal(await page.isHidden('#chatReplyBar'), true);
  const replyPrompt = JSON.stringify(calls.openai.slice(openaiBeforeReply));
  assert.ok(replyPrompt.includes('[답장 대상:'), '프롬프트에 답장 맥락이 없습니다');
  assert.ok(replyPrompt.includes(aiText.slice(0, 8)), '프롬프트에 인용 원문이 없습니다');
  ok('보낸 말에 인용 블록이 붙고 AI 프롬프트에도 [답장 대상]이 전달된다');

  // 6-6) 대화를 스크롤한 상태에서도 상단 헤더·칩 바는 맨 위에 고정된다(아이폰 새로고침 버그)
  await page.evaluate(() => {
    const box = document.querySelector('#chatMessages');
    box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight - 120);
  });
  await page.waitForTimeout(150);
  const headerShot = await page.evaluate(() => ({
    header: Math.round(document.querySelector('.gc-header').getBoundingClientRect().top),
    chips: Math.round(document.querySelector('.gc-room').getBoundingClientRect().top),
    listScroll: Math.round(document.querySelector('#chatMessages').scrollTop),
    docScroll: Math.round(window.scrollY)
  }));
  assert.equal(headerShot.header, 0, '스크롤 후 헤더 top ' + headerShot.header);
  assert.ok(headerShot.chips >= 40 && headerShot.chips < 80, '칩 바 top ' + headerShot.chips);
  assert.equal(headerShot.docScroll, 0);
  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'braintalk-header-fixed.png') });
  }
  ok('대화를 스크롤해도 상단 헤더·칩 바가 맨 위에 고정된다', '목록 스크롤 ' + headerShot.listScroll + 'px, 헤더 ' + headerShot.header + 'px');

  // 동기화 서버 흉내.
  //  · syncOn: 로그인한 것처럼 pull/push에 답한다(pullData가 없으면 원격 없음).
  //  · conflictNext: 다음 push에 '다른 기기가 더 최신'(conflict)으로 답하고, 그 뒤 pull은 conflictData를 준다.
  let syncOn = false, pullData = null, conflictNext = false, conflictData = null;
  await context.route('https://yoonlab-oauth.*.workers.dev/**', async route => {
    const url = route.request().url();
    if (syncOn && url.includes('/api/sync/pull')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(pullData || { exists: false }) });
    if (syncOn && url.includes('/api/sync/push')) {
      if (conflictNext) {
        conflictNext = false;
        pullData = conflictData;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ conflict: true }) });
      }
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, updated_at: Date.now(), revision: 9 }) });
    }
    return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
  });
  async function remoteWith(roomFn) {
    return page.evaluate(src => {
      const room = (0, eval)('(' + src + ')')(JSON.parse(localStorage.getItem('ai_group_chat_room_v1') || '{}'));
      const keys = {};
      ['ai_consultant_studio_theme', 'ai_consultant_studio_api_v4', 'ai_tone_eraser_draft_v1', 'ai_tone_eraser_history_v1'].forEach(k => { const v = localStorage.getItem(k); if (v != null) keys[k] = v; });
      keys.ai_group_chat_room_v1 = JSON.stringify(room);
      localStorage.setItem('ai_consultant_studio_sync_token_v1', JSON.stringify({ token: 'dummy-token', expires: Date.now() + 3600000 }));
      return { exists: true, updated_at: Date.now() + 600000, revision: 8, sync_email: 'someone@example.com', payload_json: JSON.stringify({ v: 1, keys }) };
    }, roomFn.toString());
  }

  // 6-1) 답하는 중에 다른 기기의 대화가 동기화로 들어와도 지워지지 않는다
  //      (답이 길어지는 사이 이 기기가 올린 push가 conflict를 받고, 다른 기기 사본을 내려받는 경우)
  syncOn = true; pullData = null;
  await page.evaluate(() => {
    localStorage.setItem('ai_consultant_studio_sync_token_v1', JSON.stringify({ token: 'dummy-token', expires: Date.now() + 3600000 }));
    localStorage.setItem('__test_timeout', '15000'); // 이번 답변은 길게 걸리게 한다
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.gc-composer');
  // 지난 대화가 있으면 시작하기 화면이 이어하기를 권한다.
  const resume = await page.evaluate(() => ({
    cta: document.querySelector('#btnStart').textContent.trim(),
    altVisible: !document.querySelector('#btnStartNew').classList.contains('gc-hidden'),
    note: document.querySelector('#startNote').textContent.trim()
  }));
  assert.equal(resume.cta, '이전 대화 이어하기', resume.cta);
  assert.equal(resume.altVisible, true, '기록이 있는데 [새 대화로 시작]이 없습니다');
  assert.match(resume.note, /지난 대화/);
  ok('지난 대화가 있으면 [이전 대화 이어하기]와 [새 대화로 시작]을 같이 보여 준다');
  await enterChat();
  await page.waitForTimeout(1000); // 처음 올리기(boot)가 끝나기를 기다린다
  conflictData = await remoteWith(cur => ({ members: cur.members, at: 1, clearedAt: 0, messages: [{ id: 'remote-during-run', role: 'user', text: '다른 기기에서 쓴 말', at: Date.now() }] }));
  conflictNext = true;
  aiDelay = 5000;
  await page.fill('#chatInput', '다른 기기와 같이 쓰면?');
  await page.click('#btnChatSend');
  await page.waitForSelector('#btnChatStop:not(.gc-hidden)');
  await page.waitForFunction(() => /합쳤습니다/.test(document.getElementById('toastContainer').textContent), null, { timeout: 8000 });
  const stillRunning = await page.evaluate(() => !!document.querySelector('#btnChatStop:not(.gc-hidden)'));
  assert.ok(stillRunning, '동기화가 답변이 끝난 뒤에 와서 이 시나리오를 확인하지 못함');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
  aiDelay = 1200;
  await page.waitForTimeout(200);
  const mergedRun = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ai_group_chat_room_v1') || '{}');
    return { ids: (d.messages || []).map(m => m.id), texts: Array.from(document.querySelectorAll('.gc-bubble')).map(e => e.textContent.trim()) };
  });
  assert.ok(mergedRun.ids.includes('remote-during-run'), '받아 온 말이 저장에서 사라짐');
  assert.ok(mergedRun.texts.includes('다른 기기에서 쓴 말'), '받아 온 말이 화면에 없음');
  assert.ok(mergedRun.texts.includes('다른 기기와 같이 쓰면?'), '이 기기 말이 사라짐');
  assert.ok(mergedRun.texts.includes('예산 300만원으로 캠페인 기획안을 다듬어 줘'), '이 기기의 예전 말이 사라짐');
  const thisRound = mergedRun.texts.slice(mergedRun.texts.indexOf('다른 기기와 같이 쓰면?') + 1);
  assert.ok(thisRound.filter(t => /예산입니다/.test(t)).length >= 2, '이번 답변이 사라짐: ' + JSON.stringify(thisRound));
  ok('답하는 중에 받은 다른 기기 대화도 끝난 뒤 합쳐진다');

  // 6-2) [새 대화]: 대화만 비우고, 지운 말은 동기화로 다시 살아나지 않는다
  syncOn = false;
  const oldRoom = await page.evaluate(() => localStorage.getItem('ai_group_chat_room_v1'));
  await page.click('#btnChatClear');
  await page.waitForSelector('#confirmModal:not(.hidden)');
  await page.click('#btnConfirmOk');
  await page.waitForTimeout(200);
  const cleared = await page.evaluate(() => {
    const d = JSON.parse(localStorage.getItem('ai_group_chat_room_v1') || '{}');
    return { n: (d.messages || []).length, clearedAt: d.clearedAt, members: (d.members || []).length, bubbles: document.querySelectorAll('.gc-bubble').length, empty: !!document.querySelector('#chatEmptyBadge') };
  });
  assert.equal(cleared.n, 0);
  assert.equal(cleared.bubbles, 0);
  assert.ok(cleared.clearedAt > 0, '지운 시각이 없음');
  assert.equal(cleared.members, 4, '멤버까지 지워짐');
  assert.ok(cleared.empty, '빈 화면이 안 보임');

  // 6-2-1) 빈 방 화면: 단정한 제목·참여 AI 요약·예시 카드
  const emptyUI = await page.evaluate(() => {
    const q = s => document.querySelector(s);
    const last = document.querySelectorAll('.gc-sample');
    return {
      title: (q('.gc-empty-title') || {}).textContent || '',
      sub: (q('.gc-empty-sub') || {}).textContent || '',
      badge: (q('#chatEmptyBadge') || {}).textContent || '',
      team: (q('#chatEmptyTeam') || {}).textContent || '',
      samples: last.length,
      lastBottom: last.length ? Math.round(last[last.length - 1].getBoundingClientRect().bottom) : 0,
      composerTop: Math.round(q('.gc-composer').getBoundingClientRect().top)
    };
  });
  assert.equal(emptyUI.title, '무엇이든 물어보세요');
  assert.match(emptyUI.sub, /역할마다 다른 관점/);
  assert.equal(emptyUI.badge, '4명 참여 중');
  assert.ok(emptyUI.team.length > 0);
  assert.equal(emptyUI.samples, 3);
  assert.ok(emptyUI.lastBottom <= emptyUI.composerTop, '예시 카드가 입력창을 덮습니다');
  await page.locator('.gc-sample').first().click();
  assert.ok((await page.inputValue('#chatInput')).length > 3, '예시 카드를 눌러도 입력창이 안 채워짐');
  await page.fill('#chatInput', '');
  await page.evaluate(() => document.querySelector('#chatInput').blur());
  ok('빈 방 화면에 제목·참여 AI·예시 카드가 단정하게 놓인다', emptyUI.badge + ' / ' + emptyUI.team + ' / 카드 ' + emptyUI.samples + '개');
  // 아직 [새 대화]를 모르는 다른 기기의 사본: 예전 말 + 지운 뒤에 쓴 말
  const staleRoom = JSON.parse(oldRoom);
  staleRoom.clearedAt = 0;
  staleRoom.messages.push({ id: 'remote-after-clear', role: 'user', text: '지운 뒤에 다른 기기에서 쓴 말', at: Date.now() + 1000 });
  pullData = await remoteWith(new Function('return ' + JSON.stringify(staleRoom)));
  syncOn = true;
  await page.evaluate(() => { sessionStorage.removeItem('studio_sync_applied'); localStorage.removeItem('__test_timeout'); });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.gc-composer');
  await enterChat();
  await page.waitForFunction(() => /합쳤습니다/.test(document.getElementById('toastContainer').textContent), null, { timeout: 8000 });
  await page.waitForTimeout(200);
  const afterSync = await page.evaluate(() => ({
    ids: JSON.parse(localStorage.getItem('ai_group_chat_room_v1')).messages.map(m => m.id),
    bubbles: Array.from(document.querySelectorAll('.gc-bubble')).map(e => e.textContent.trim())
  }));
  assert.deepEqual(afterSync.ids, ['remote-after-clear'], '지운 말이 되살아남: ' + JSON.stringify(afterSync.ids));
  assert.deepEqual(afterSync.bubbles, ['지운 뒤에 다른 기기에서 쓴 말']);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, '가로 넘침 ' + overflow + 'px');
  syncOn = false; pullData = null;
  await page.evaluate(() => localStorage.removeItem('ai_consultant_studio_sync_token_v1'));
  ok('[새 대화]는 대화만 비우고, 지운 말은 동기화로 되살아나지 않는다');

  // 7) 입력창: 플레이스홀더가 한 줄에 들어가고, 모바일에서는 안내줄을 숨긴다
  await page.fill('#chatInput', ''); // 앞 단계에서 예시 카드를 눌러 채운 글을 비우고 플레이스홀더를 잰다
  const inputInfo = await page.evaluate(() => {
    const el = document.querySelector('#chatInput');
    const cs = getComputedStyle(el);
    const c = document.createElement('canvas').getContext('2d');
    c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
    const padT = parseFloat(cs.paddingTop), padB = parseFloat(cs.paddingBottom);
    const lh = parseFloat(cs.lineHeight);
    return {
      placeholder: el.placeholder,
      textW: Math.round(c.measureText(el.placeholder).width),
      avail: Math.round(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)),
      padT, padB, lh,
      lines: Math.round((el.scrollHeight - padT - padB) / lh),
      height: Math.round(el.getBoundingClientRect().height)
    };
  });
  assert.ok(inputInfo.textW <= inputInfo.avail, '플레이스홀더가 넘칩니다: ' + JSON.stringify(inputInfo));
  assert.equal(inputInfo.lines, 1, '플레이스홀더가 여러 줄: ' + JSON.stringify(inputInfo));
  assert.equal(inputInfo.padT, inputInfo.padB, '위아래 패딩이 다릅니다: ' + JSON.stringify(inputInfo));
  const hintDisplay = await page.evaluate(() => getComputedStyle(document.querySelector('.gc-hint')).display);
  assert.equal(hintDisplay, 'none');
  ok('모바일 입력창이 한 줄로 정렬된다', inputInfo.textW + 'px / ' + inputInfo.avail + 'px, 높이 ' + inputInfo.height);

  // 7-1) 기준표 모드: 토글을 켜면 판정표 카드가 뜨고, 길게 누르기···· 메뉴로 복사된다
  await page.click('#btnBenchMode');
  await page.waitForTimeout(150);
  const benchOn = await page.evaluate(() => ({
    pressed: document.getElementById('btnBenchMode').getAttribute('aria-pressed'),
    on: document.getElementById('btnBenchMode').classList.contains('is-on'),
    hint: document.getElementById('benchModeHint').textContent.trim(),
    label: document.getElementById('btnBenchMode').textContent.replace(/\s+/g, '').trim(),
    stored: localStorage.getItem('ai_group_chat_bench_v1')
  }));
  assert.equal(benchOn.pressed, 'true', '기준표 토글이 안 켜졌습니다');
  assert.equal(benchOn.on, true);
  assert.match(benchOn.label, /📊기준표/);
  assert.match(benchOn.hint, /켜짐/);
  assert.equal(benchOn.stored, 'true');

  const cardsBefore = await page.$$eval('.gc-bench', els => els.length);
  await page.fill('#chatInput', '랜딩페이지 외주 300만원 견적, 이대로 가도 되나?');
  await page.click('#btnChatSend');
  await page.waitForSelector('.gc-bench', { timeout: 20000 });
  await page.waitForFunction(() => !document.querySelector('.gc-bench-pending'), null, { timeout: 20000 });
  await page.waitForTimeout(400);
  const card = await page.evaluate(() => {
    const c = document.querySelector('.gc-bench');
    const txt = s => { const e = c.querySelector(s); return e ? e.textContent.trim() : ''; };
    return {
      count: document.querySelectorAll('.gc-bench').length,
      title: txt('.gc-bench-title'),
      score: txt('.gc-bench-score'),
      grade: txt('.gc-bench-grade'),
      verdict: txt('.gc-bench-verdict'),
      metrics: Array.from(c.querySelectorAll('.gc-bench-metric')).map(e => e.textContent.trim()),
      risks: Array.from(c.querySelectorAll('.gc-bench-risks li')).map(e => e.textContent.replace(/^\d/, '').trim()),
      action: txt('.gc-bench-act p'),
      bar: (c.querySelector('.gc-bench-bar i') || {}).style ? c.querySelector('.gc-bench-bar i').style.width : '',
      width: Math.round(c.getBoundingClientRect().width),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      dots: document.querySelectorAll('.gc-dots').length,
      lastChild: document.getElementById('chatMessagesInner').lastElementChild.id
    };
  });
  assert.equal(card.count, cardsBefore + 1, '기준표 카드가 안 붙었습니다');
  assert.equal(card.title, '📊 브레인톡 기준표');
  assert.match(card.score, /72\s*\/\s*100/);
  assert.equal(card.grade, '쓸 만함');
  assert.match(card.verdict, /일정이 낙관적/);
  assert.deepEqual(card.metrics, ['적정 공수개발 3~5일', '적정 견적150~250만 원']);
  assert.equal(card.risks.length, 3, JSON.stringify(card.risks));
  assert.match(card.risks[0], /번역·검수 공수가 견적에 없습니다/);
  assert.match(card.action, /검수 2일과 유지보수 범위/);
  assert.equal(card.bar, '72%');
  assert.ok(card.width > 300, '카드 폭 ' + card.width);
  assert.ok(card.overflow <= 0, '가로 넘침 ' + card.overflow + 'px');
  assert.equal(card.dots, 0, '카드에 •••가 남았습니다');
  assert.equal(card.lastChild.startsWith('msg-'), true);

  // 카드 ··· 버튼 → 전체 복사(마크다운 없는 정리본)
  await page.click('.gc-bench-more');
  await page.waitForTimeout(200);
  const cardSheet = await page.evaluate(() => ({
    open: !document.getElementById('msgAction').classList.contains('gc-hidden'),
    title: document.getElementById('msgActionTitle').textContent.trim()
  }));
  assert.equal(cardSheet.open, true, '카드 메뉴가 안 열렸습니다');
  assert.equal(cardSheet.title, '브레인톡 기준표');
  await page.click('#btnMsgCopyAll');
  await page.waitForTimeout(250);
  const cardClip = await page.evaluate(() => navigator.clipboard.readText());
  assert.match(cardClip, /📊 브레인톡 기준표/);
  assert.match(cardClip, /종합 점수 72점 \/ 100/);
  assert.match(cardClip, /치명적 리스크 3가지/);
  assert.match(cardClip, /1순위 액션: /);
  assert.equal(/\*\*|##|[\u2014\u2013]/.test(cardClip), false, '복사본에 마크다운·긴 하이픈이 남았습니다');

  // 카드를 길게 눌러도 같은 메뉴가 열린다
  await page.locator('.gc-bench').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const cardBox = await page.locator('.gc-bench').first().boundingBox();
  await page.mouse.move(cardBox.x + 50, cardBox.y + 70);
  await page.mouse.down();
  await page.waitForTimeout(560);
  await page.mouse.up();
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => !document.getElementById('msgAction').classList.contains('gc-hidden')), true, '카드 길게 누르기가 안 먹습니다');
  await page.click('#btnMsgActionClose');

  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.evaluate(() => { const b = document.getElementById('chatMessages'); b.scrollTop = b.scrollHeight; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOT_DIR, 'braintalk-benchmark-mobile.png') });
  }
  ok('기준표 토글을 켜면 판정표 카드가 뜨고 복사·길게 누르기가 된다', '카드 ' + card.count + '장, 폭 ' + card.width + 'px');

  // 7-2) 토글을 끄면 기존 단톡방처럼 카드 없이 답한다
  await page.click('#btnBenchMode');
  await page.waitForTimeout(150);
  assert.equal(await page.getAttribute('#btnBenchMode', 'aria-pressed'), 'false');
  const beforeOff = await page.$$eval('.gc-bench', els => els.length);
  await page.fill('#chatInput', '기준표 없이 그냥 답해 줘');
  await page.click('#btnChatSend');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const afterOff = await page.$$eval('.gc-bench', els => els.length);
  assert.equal(afterOff, beforeOff, '모드를 껐는데 카드가 더 생겼습니다');
  assert.equal((await page.textContent('#benchModeHint')).trim().includes('켜짐'), false);
  ok('기준표 모드를 끄면 카드 없이 기존 단톡방 그대로 답한다');

  // 8) 모델이 없어 404가 나도 •••로 남지 않고 이유를 보여 준다
  await context.route('https://generativelanguage.googleapis.com/**', async route => {
    await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 404, message: 'models/gemini-2.5-pro is not found for API version v1beta' } }) });
  });
  await page.fill('#chatInput', '없는 모델로 부르면?');
  await page.click('#btnChatSend');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const after404 = await page.evaluate(() => ({
    dots: document.querySelectorAll('.gc-dots').length,
    status: (document.querySelector('#chatStatus').textContent || '').trim(),
    texts: Array.from(document.querySelectorAll('.gc-bubble')).map(e => e.textContent.trim())
  }));
  assert.equal(after404.dots, 0, '•••가 남았습니다');
  assert.equal(after404.status, '', '대기 카운터가 남았습니다: ' + after404.status);
  assert.ok(after404.texts.some(t => /모델 오류|404|응답을 받지 못했습니다/.test(t)), JSON.stringify(after404.texts));
  ok('404가 나도 말풍선에 이유가 남고 •••가 사라진다');

  // 9) 응답이 영영 오지 않아도 기다리다 멈추고 이유를 보여 준다(타임아웃)
  await context.route('https://generativelanguage.googleapis.com/**', async route => {
    await new Promise(r => { const t = setTimeout(r, 6000); if (t.unref) t.unref(); });
    await route.abort().catch(() => {});
  });
  await page.fill('#chatInput', '응답이 멈추면?');
  await page.click('#btnChatSend');
  await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const afterHang = await page.evaluate(() => ({
    dots: document.querySelectorAll('.gc-dots').length,
    status: (document.querySelector('#chatStatus').textContent || '').trim(),
    texts: Array.from(document.querySelectorAll('.gc-bubble')).map(e => e.textContent.trim())
  }));
  assert.equal(afterHang.dots, 0, '•••가 남았습니다');
  assert.equal(afterHang.status, '', '대기 카운터가 남았습니다: ' + afterHang.status);
  assert.ok(afterHang.texts.some(t => /기다리기를 멈췄습니다|응답을 받지 못했습니다/.test(t)), JSON.stringify(afterHang.texts));
  ok('응답이 멈춰도 •••로 남지 않고 타임아웃 안내가 나온다');

  // 9-1) 상단 로고를 누르면 새로고침되어 시작하기 화면으로 돌아온다
  const brandAttrs = await page.evaluate(() => {
    const b = document.querySelector('#btnChatReload');
    return { tag: b.tagName, title: b.getAttribute('title'), aria: b.getAttribute('aria-label'), cursor: getComputedStyle(b).cursor };
  });
  assert.equal(brandAttrs.tag, 'BUTTON');
  assert.equal(brandAttrs.title, '새로고침');
  assert.equal(brandAttrs.aria, '새로고침');
  assert.equal(brandAttrs.cursor, 'pointer');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('#btnChatReload')]);
  await page.waitForSelector('#viewStart');
  assert.equal(await page.isVisible('#viewStart'), true, '로고 새로고침 뒤 시작하기 화면이 안 떴습니다');
  await enterChat();
  await page.waitForTimeout(300);
  const afterLogo = await page.evaluate(() => ({
    header: Math.round(document.querySelector('.gc-header').getBoundingClientRect().top),
    bubbles: document.querySelectorAll('.gc-bubble').length
  }));
  assert.equal(afterLogo.header, 0);
  assert.ok(afterLogo.bubbles >= 2, '대화가 안 남았습니다: ' + afterLogo.bubbles);
  ok('상단 로고를 누르면 새로고침되고 시작하기 화면부터 다시 뜬다', '대화 ' + afterLogo.bubbles + '개 유지');

  // 10) 키가 하나도 없을 때: 보내면 설정 창이 열리고, 인원 수는 그대로 맞는다
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4') || '{}');
    Object.keys(s.providers || {}).forEach(k => { s.providers[k].apiKey = ''; });
    localStorage.setItem('ai_consultant_studio_api_v4', JSON.stringify(s));
    localStorage.removeItem('ai_tone_eraser_api_keys_local_v1'); // 이 기기 키 사본도 지운다
    sessionStorage.removeItem('ai_consultant_studio_api_v4');    // 같은 탭의 임시 사본도 지운다
  });
  await page.reload({ waitUntil: 'load' });
  await page.waitForSelector('.gc-composer');
  await enterChat();
  await page.waitForTimeout(300);
  const headNoKey = (await page.textContent('#chatHeadSub')).trim();
  assert.match(headNoKey, /명 참여 중 · AI 키 필요/);
  const keyless = await page.$$eval('.gc-chip-engine.is-missing', els => els.length);
  assert.equal(keyless, 4, String(keyless));
  await page.fill('#chatInput', '키 없이 보내면?');
  await page.click('#btnChatSend');
  await page.waitForSelector('#apiModal:not(.hidden)', { timeout: 5000 });
  ok('키가 없으면 보낼 때 AI 설정 창이 열린다', headNoKey);

  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'chat-mobile.png'), fullPage: false });
  }

  assert.deepEqual(errors, []);
  ok('콘솔·페이지 오류 없음');
  await browser.close();
  server.close();
}

main().catch(err => { console.error('FAIL ', err && err.stack || err); process.exit(1); });
