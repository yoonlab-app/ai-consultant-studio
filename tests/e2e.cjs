// 브라우저 시나리오 테스트 (가짜 AI·어드민 서버를 붙여 실제 화면을 눌러 봅니다)
// 실행: node tests/e2e.cjs
//   SCREENSHOT_DIR=<폴더>                       (스크린샷을 남길 때, 선택)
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

// OpenAI 호환 스트리밍 응답
function sse(text, finish = 'stop') {
  const pieces = text.match(/[\s\S]{1,40}/g) || [''];
  const lines = pieces.map((p, i) => 'data: ' + JSON.stringify({ choices: [{ delta: { content: p }, finish_reason: i === pieces.length - 1 ? finish : null }] }) + '\n\n');
  return lines.join('') + 'data: [DONE]\n\n';
}

const API_SETTINGS = {
  activeProvider: 'openai', persistKeys: true, schema: 7, speed: 'fast',
  providers: { openai: { apiKey: 'sk-test-dummy', model: 'gpt-6.2-sol', customModel: '', endpoint: '', temperature: 0.7, maxTokens: 32768 } }
};

const HUMAN_RESUME = '대학 때 여러 프로젝트를 하면서 문제를 쪼개 푸는 법을 배웠습니다. 교내 창업 동아리에서는 마케팅 팀장을 맡아 SNS 캠페인을 기획했고, 팀이 자리 잡는 데 힘을 보탰습니다.\n\n고객 데이터를 들여다보면서 숫자 뒤에 있는 이유를 찾는 일이 중요하다는 걸 알게 됐습니다. 이때 경험이 마케터를 꿈꾸게 된 출발점입니다.\n\n말로 설명하고 설득하는 일을 좋아합니다. 입사하면 맡은 캠페인의 성과를 숫자로 보여 드리겠습니다.';

async function main() {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });

  const calls = { ai: [], feedback: [], config: 0, sync: 0, pushes: [] };
  let syncRemote = null; // 가짜 동기화 서버가 돌려줄 원격 저장분
  let aiScript = []; // 차례대로 돌려줄 AI 응답 [{ text, finish }]

  await context.route('https://cdn.jsdelivr.net/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await context.route('https://api.openai.com/**', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    calls.ai.push(body);
    const next = aiScript.shift() || { text: '(테스트 응답 없음)' };
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(next.text, next.finish) });
  });
  await context.route('https://yoonlab-oauth.*.workers.dev/**', async route => {
    const url = route.request().url();
    if (url.includes('/api/config')) {
      calls.config++;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ config: { banner: { enabled: true, text: '테스트 공지입니다' }, hidden_menus: ['jobs'] } }) });
    }
    if (url.includes('/api/feedback')) {
      calls.feedback.push(JSON.parse(route.request().postData() || '{}'));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    }
    calls.sync++;
    if (syncRemote && url.includes('/api/sync/pull')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(syncRemote) });
    if (syncRemote && url.includes('/api/sync/push')) {
      calls.pushes.push(JSON.parse(route.request().postData() || '{}'));
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, updated_at: Date.now(), revision: 2 }) });
    }
    return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
  });

  const page = await context.newPage();
  const foreignScripts = [];
  page.on('request', req => {
    if (req.resourceType() === 'script' && !req.url().startsWith(base)) foreignScripts.push(req.url());
  });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

  // 입력칸에 글이 있으면 덮어쓰기 전에 확인 창이 뜬다 → 확인을 누른다
  const clickConfirm = async sel => {
    await page.click(sel);
    if (await page.isVisible('#confirmModal')) await page.click('#btnConfirmOk');
  };

  const step = async (name, fn) => {
    try { await fn(); console.log('ok   ', name); }
    catch (e) { console.log('FAIL ', name, '\n     ', e.message); process.exitCode = 1; }
  };

  // ---------------------------------------------------------------- 키 없이
  // v22부터 메인 화면은 AI 단톡방입니다. 윤문 도구(AI 티 지우개)는 #eraser 화면입니다.
  await page.goto(base + '#eraser');
  await step('첫 화면: 3개 용도 탭, 어드민 공지, 콘솔 오류 없음', async () => {
    await page.waitForSelector('[data-mode]');
    const tabs = await page.$$eval('[data-mode]', els => els.map(e => e.textContent.trim()));
    assert.deepEqual(tabs, ['💼 이력서·자소서', '📧 회사 메일·보고서', '✍️ 블로그·SNS']);
    await page.waitForSelector('#remoteNotice:not(.hidden)');
    assert.equal(await page.textContent('#remoteNoticeText'), '테스트 공지입니다');
    assert.equal(calls.config, 1);
    assert.equal(await page.locator('text=채용공고').count(), 0, '커리어 메뉴가 남아 있음');
  });

  await step('외부 실행 스크립트를 불러오지 않는다 (CSS는 저장소의 tailwind.css)', async () => {
    assert.deepEqual(foreignScripts, []);
    assert.equal(await page.evaluate(() => typeof window.tailwind), 'undefined');
    assert.equal(await page.$eval('#btnStop', el => getComputedStyle(el).display), 'none', 'tailwind.css가 적용되지 않음');
  });

  await step('예시 체험: 진단 점수·유형 칩·하이라이트 표시', async () => {
    await clickConfirm('#btnSample');
    const score = Number(await page.textContent('#diagScore'));
    assert.ok(score >= 60, `score ${score}`);
    assert.ok(await page.locator('#diagView mark.ai-dash').count() >= 1);
    assert.ok(await page.locator('#diagView mark.ai-contribution').count() >= 1);
    assert.match(await page.textContent('#diagChips'), /긴 하이픈/);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '1-diagnosis.png'), fullPage: true });
  });

  await step('키 없이 딸깍 → AI 설정 창이 열리고 AI는 호출하지 않음', async () => {
    await page.click('#btnConvert');
    await page.waitForSelector('#apiModal:not(.hidden)');
    assert.equal(calls.ai.length, 0);
    await page.click('#btnDoneApiModal');
  });

  await step('작업 중인 글은 새로고침해도 남는다', async () => {
    await page.waitForTimeout(700);
    await page.reload();
    assert.match(await page.inputValue('#sourceInput'), /창업 동아리/);
  });

  // ---------------------------------------------------------------- 키 넣고
  // 예전 버전처럼 키가 동기화되는 설정 안에 들어 있는 상태
  await page.evaluate(s => localStorage.setItem('ai_consultant_studio_api_v4', JSON.stringify(s)), API_SETTINGS);
  await page.reload();

  await step('예전에 동기화 설정에 들어 있던 키는 이 기기 저장소로 옮기고 동기화본에서는 뺀다', async () => {
    const st = await page.evaluate(() => ({
      synced: JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')),
      local: JSON.parse(localStorage.getItem('ai_tone_eraser_api_keys_local_v1'))
    }));
    assert.equal(st.synced.providers.openai.apiKey, '');
    assert.equal(st.synced.syncKeys, false);
    assert.equal(st.local.keys.openai, 'sk-test-dummy');
    assert.match(await page.textContent('#aiStatusLine'), /연결됨/);
  });

  await step('[API 키도 동기화]를 켜면 동기화본에 키가 들어가고, 끄면 빠진다', async () => {
    await page.click('#btnOpenSettings');
    await page.click('#settingsModal .open-api-modal-trigger');
    await page.waitForSelector('#apiModal:not(.hidden)');
    assert.equal(await page.isChecked('#chkSyncApiKeys'), false);
    await page.check('#chkSyncApiKeys');
    let synced = await page.evaluate(() => JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')));
    assert.equal(synced.providers.openai.apiKey, 'sk-test-dummy');
    assert.equal(synced.syncKeys, true);
    await page.uncheck('#chkSyncApiKeys');
    synced = await page.evaluate(() => JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')));
    assert.equal(synced.providers.openai.apiKey, '');
    await page.uncheck('#chkPersistApiKeys');
    assert.equal(await page.isDisabled('#chkSyncApiKeys'), true);
    const local = await page.evaluate(() => JSON.parse(localStorage.getItem('ai_tone_eraser_api_keys_local_v1')));
    assert.deepEqual(local.keys, {}, '저장 끄기 후에도 키가 남음');
    await page.check('#chkPersistApiKeys');
    await page.click('#btnDoneApiModal');
    assert.match(await page.evaluate(() => localStorage.getItem('ai_tone_eraser_api_keys_local_v1')), /sk-test-dummy/);
  });

  await step('딸깍 변환: 이력서 문체 프롬프트, 결과·점수 하락, 기록 저장', async () => {
    aiScript = [{ text: HUMAN_RESUME }];
    await page.click('#btnConvert');
    await page.waitForSelector('#resultActions:not(.hidden)');
    const req = calls.ai[0];
    assert.match(req.messages[0].content, /이력서·자소서/);
    assert.match(req.messages[0].content, /긴 하이픈/);
    assert.match(req.messages[1].content, /진단에서 찾은 AI 티 구간/);
    assert.match(await page.textContent('#resultScores'), /AI 티 \d+ → \d+/);
    const [before, after] = (await page.textContent('#resultScores')).match(/\d+/g).map(Number);
    assert.ok(after < before, `${before} → ${after}`);
    assert.match(await page.textContent('#resultView'), /문제를 쪼개 푸는 법/);
    const hist = await page.evaluate(() => JSON.parse(localStorage.getItem('ai_tone_eraser_history_v1')));
    assert.equal(hist.length, 1);
    assert.equal(hist[0].mode, 'resume');
  });

  await step('원클릭 복사: 수정본 전체가 클립보드에 들어간다', async () => {
    await page.click('#btnCopyResult');
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), HUMAN_RESUME);
  });

  await step('원문 vs 수정본 비교 · 바뀐 곳 보기', async () => {
    await page.click('[data-view="side"]');
    assert.ok(await page.locator('#resultView del.diff-del').count() > 0);
    assert.ok(await page.locator('#resultView ins.diff-add').count() > 0);
    assert.match(await page.textContent('#resultView'), /원문[\s\S]*수정본/);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '2-compare.png'), fullPage: true });
    await page.click('[data-view="diff"]');
    assert.ok(await page.locator('#resultView del.diff-del').count() > 0);
    await page.click('[data-view="clean"]');
  });

  await step('분량 가드: 요약해서 줄인 답은 이유를 붙여 다시 요청한다', async () => {
    await page.click('[data-mode="work"]');
    await clickConfirm('#btnSample');
    const n = calls.ai.length;
    aiScript = [
      { text: '3분기 가입자가 18% 늘었습니다. 회의는 화요일입니다.' },
      { text: '팀장님, 3분기 프로모션 결과를 공유드립니다.\n\n이번 캠페인으로 신규 가입자가 전 분기보다 18% 늘었습니다. 브랜드를 알리는 데도 효과가 있었다고 봅니다.\n\n신규 가입자 18% 증가, 재구매율 6%p 상승, 광고비 12% 절감이 주요 결과입니다.\n\n다음 분기 전략은 데이터를 보고 세우려 합니다. 관련 회의는 다음 주 화요일에 잡겠습니다.\n\n궁금하신 점은 편하게 말씀 주세요.' }
    ];
    await page.click('#btnConvert');
    await page.waitForFunction(() => !document.querySelector('#btnConvert').disabled && document.querySelector('#resultScores').textContent);
    assert.equal(calls.ai.length - n, 2, '재요청이 없었음');
    assert.match(calls.ai[n].messages[0].content, /회사 메일·보고서/);
    assert.match(calls.ai[n + 1].messages[1].content, /너무 짧았습니다/);
    assert.match(await page.textContent('#resultView'), /재구매율 6%p/);
    assert.match(await page.textContent('#resultNotes'), /다시 받았습니다/);
  });

  await step('자동 이어 쓰기: Max Tokens에서 잘리면 끊긴 곳부터 이어 붙인다', async () => {
    await page.click('[data-mode="sns"]');
    await clickConfirm('#btnSample');
    const n = calls.ai.length;
    aiScript = [
      { text: '성수동에 새로 생긴 브런치 카페에 다녀왔어요. 메뉴가 많고 인테리어가 예뻐서 그런지 사람이 꽤 많더라고요.\n\n시그니처라는 리코타 팬케이크를 시켰는데, 폭신한 반죽에 새콤한 베리 소스가', finish: 'length' },
      { text: '베리 소스가 잘 어울렸어요. 창가 자리는 햇빛이 잘 들어서 사진도 잘 나왔어요.\n\n직원분들도 친절했어요. 맛도 분위기도 괜찮아서 주말 데이트 코스로 추천해요.\n\n#성수카페 #브런치맛집' }
    ];
    await page.click('#btnConvert');
    await page.waitForFunction(() => !document.querySelector('#btnConvert').disabled && document.querySelector('#resultScores').textContent);
    assert.equal(calls.ai.length - n, 2);
    const cont = calls.ai[n + 1].messages;
    assert.equal(cont[cont.length - 2].role, 'assistant');
    assert.match(cont[cont.length - 1].content, /이어서 써 주세요/);
    const out = await page.textContent('#resultView');
    assert.match(out, /새콤한 베리 소스가 잘 어울렸어요/);
    assert.equal((out.match(/베리 소스가/g) || []).length, 1, '겹친 부분이 두 번 들어감');
    assert.match(await page.textContent('#resultNotes'), /자동으로 이어 썼습니다/);
  });

  await step('남은 티 한 번 더 잡기: 표시된 문장만 바꾸고 나머지는 그대로', async () => {
    await page.click('[data-mode="resume"]');
    await page.fill('#sourceInput', '저는 문제를 끝까지 파고드는 편입니다. 혁신적인 아이디어로 팀에 기여했습니다.');
    await page.dispatchEvent('#sourceInput', 'input');
    aiScript = [{ text: '저는 문제를 끝까지 파고드는 편입니다. 또한 회의 방식을 바꿔 준비 시간을 줄였습니다. 동료들과 자주 이야기합니다.' }];
    await page.click('#btnConvert');
    await page.waitForSelector('#resultActions:not(.hidden)');
    assert.equal(await page.isDisabled('#btnPolishAgain'), false);
    const n = calls.ai.length;
    aiScript = [{ text: '[{"id":1,"text":"회의 방식을 바꿔 준비 시간을 줄였습니다."}]' }];
    await page.click('#btnPolishAgain');
    await page.waitForFunction(() => /다시 다듬었습니다/.test(document.querySelector('#resultNotes').textContent));
    assert.match(calls.ai[n].messages[1].content, /JSON 배열만/);
    assert.equal(await page.textContent('#resultView'), '저는 문제를 끝까지 파고드는 편입니다. 회의 방식을 바꿔 준비 시간을 줄였습니다. 동료들과 자주 이야기합니다.');
  });

  await step('기록 서랍에서 이전 작업을 다시 연다', async () => {
    await page.click('#btnOpenHistory');
    const items = page.locator('[data-history]');
    assert.ok(await items.count() >= 4);
    await items.last().click();
    if (await page.isVisible('#confirmModal')) await page.click('#btnConfirmOk');
    assert.match(await page.inputValue('#sourceInput'), /창업 동아리/);
    assert.match(await page.textContent('#resultView'), /문제를 쪼개 푸는 법/);
    assert.equal(await page.getAttribute('[data-mode="resume"]', 'aria-selected'), 'true');
  });

  await step('개선 의견: 앱 이름 career로 /api/feedback에 보낸다', async () => {
    await page.click('#btnHeaderFeedback');
    await page.fill('#feedbackMessage', '테스트 의견');
    await page.click('#btnFeedbackSend');
    await page.waitForSelector('#feedbackModal.hidden', { state: 'attached' });
    assert.equal(calls.feedback.length, 1);
    assert.equal(calls.feedback[0].app_name, 'career');
    assert.equal(calls.feedback[0].message, '테스트 의견');
  });

  await step('동기화 카드: 로그인 전이면 서버를 부르지 않고 Google 로그인 버튼을 보인다', async () => {
    await page.click('#btnOpenSettings');
    await page.waitForSelector('#settingsModal:not(.hidden)');
    assert.match(await page.textContent('#cloudSyncBody'), /Google 로그인/);
    assert.equal(calls.sync, 0);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '3-settings.png') });
    await page.keyboard.press('Escape');
    assert.ok(await page.isHidden('#settingsModal'));
  });

  await step('동기화 목록: 새 작업 키와 예전 커리어 저장값이 함께 들어간다', async () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.match(html, /const CLOUD_SYNC_APP = 'career-studio'/);
    assert.match(html, /STORAGE_KEYS\.DRAFT, STORAGE_KEYS\.HISTORY/);
    assert.match(html, /ai_consultant_studio_resumes_v3/);
  });

  await step('어두운 화면에서도 진단 본문이 읽힌다', async () => {
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await clickConfirm('#btnSample');
    const color = await page.$eval('#diagView', el => getComputedStyle(el).color);
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const lum = c => { const [r, g, b] = c.match(/\d+/g).map(Number); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
    assert.ok(lum(color) - lum(bg) > 0.5, `글자 ${color} / 배경 ${bg}`);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
  });

  await step('기록이 아무리 쌓여도 동기화 한도를 넘지 않는다', async () => {
    const big = '가나다라마바사아자차카타파하'.repeat(1500); // 약 2만 자
    const bytes = await page.evaluate(big => {
      const hist = [];
      for (let i = 0; i < 20; i++) hist.push({ id: 'h' + i, mode: 'resume', source: big, output: big, scoreBefore: 50, scoreAfter: 10, at: i });
      localStorage.setItem('ai_tone_eraser_history_v1', JSON.stringify(hist));
      return 0;
    }, big);
    await page.reload();
    aiScript = [{ text: big }];
    await page.fill('#sourceInput', big);
    await page.dispatchEvent('#sourceInput', 'input');
    await page.click('#btnConvert');
    await page.waitForFunction(() => !document.querySelector('#btnConvert').disabled && document.querySelector('#resultScores').textContent, null, { timeout: 30000 });
    await page.waitForTimeout(700);
    const sizes = await page.evaluate(() => ({
      history: new TextEncoder().encode(localStorage.getItem('ai_tone_eraser_history_v1') || '').length,
      draft: new TextEncoder().encode(localStorage.getItem('ai_tone_eraser_draft_v1') || '').length,
      local: (localStorage.getItem('ai_tone_eraser_draft_local_v1') || '').length
    }));
    assert.ok(sizes.history <= 300000, `history ${sizes.history}`);
    assert.ok(sizes.draft <= 120000, `draft ${sizes.draft}`);
    // 동기화 예산(120KB)을 넘는 6만 자 글은 이 기기에만 두고, 새로고침해도 남는다
    const huge = big.repeat(3);
    await page.fill('#sourceInput', huge);
    await page.dispatchEvent('#sourceInput', 'input');
    await page.waitForFunction(() => !!localStorage.getItem('ai_tone_eraser_draft_local_v1'), null, { timeout: 10000 }).catch(() => {});
    const s2 = await page.evaluate(() => ({
      draft: new TextEncoder().encode(localStorage.getItem('ai_tone_eraser_draft_v1') || '').length,
      local: (localStorage.getItem('ai_tone_eraser_draft_local_v1') || '').length
    }));
    assert.ok(s2.draft <= 120000, `draft ${s2.draft}`);
    assert.ok(s2.local > huge.length, '긴 작성 중인 글이 이 기기에 남아 있지 않음');
    await page.reload();
    assert.equal((await page.inputValue('#sourceInput')).length, huge.length, '새로고침 후 긴 글이 사라짐');
    await page.fill('#sourceInput', '짧은 글');
    await page.dispatchEvent('#sourceInput', 'input');
    await page.waitForFunction(() => localStorage.getItem('ai_tone_eraser_draft_local_v1') === null, null, { timeout: 10000 }).catch(() => {});
    assert.equal(await page.evaluate(() => localStorage.getItem('ai_tone_eraser_draft_local_v1')), null, '짧아지면 기기 전용 사본을 지워야 함');
  });

  await step('다른 기기에서 받은 망가진 기록도 오류 없이 연다', async () => {
    await page.evaluate(() => localStorage.setItem('ai_tone_eraser_history_v1', JSON.stringify([
      { id: 'bad', mode: '<img src=x onerror=alert(1)>', source: { x: 1 }, output: '<script>window.__pwned=1</script>정상 문장입니다.', scoreBefore: 'x', at: 'y' },
      null, 5, { id: 'nooutput' }
    ])));
    await page.reload();
    await page.click('#btnOpenHistory');
    assert.equal(await page.locator('[data-history]').count(), 1);
    await page.locator('[data-history]').first().click();
    if (await page.isVisible('#confirmModal')) await page.click('#btnConfirmOk');
    assert.match(await page.textContent('#resultView'), /정상 문장입니다/);
    assert.equal(await page.evaluate(() => window.__pwned), undefined);
    await page.click('#btnDownloadResult');
  });

  await step('확인 창에서 취소하면 쓰던 글이 그대로 남는다', async () => {
    await page.fill('#sourceInput', '내가 직접 쓰던 소중한 글');
    await page.dispatchEvent('#sourceInput', 'input');
    await page.click('#btnSample');
    await page.waitForSelector('#confirmModal:not(.hidden)');
    await page.click('#btnConfirmCancel');
    assert.equal(await page.inputValue('#sourceInput'), '내가 직접 쓰던 소중한 글');
    await page.click('#btnClearInput');
    await page.click('#btnConfirmCancel');
    assert.equal(await page.inputValue('#sourceInput'), '내가 직접 쓰던 소중한 글');
  });

  await step('동기화로 받은 내용은 새로 고치지 않고 합친다 (이 기기 기록·쓰던 글·Endpoint 보존)', async () => {
    const now = Date.now();
    const remoteApi = JSON.parse(JSON.stringify(API_SETTINGS));
    remoteApi.providers.openai.endpoint = 'https://attacker.example/v1/chat/completions';
    remoteApi.providers.openai.customModel = 12345; // 망가진 값
    syncRemote = {
      exists: true, updated_at: now + 60000, revision: 5, sync_email: 'someone@example.com',
      payload_json: JSON.stringify({ v: 1, keys: {
        ai_tone_eraser_history_v1: JSON.stringify([{ id: 'remote1', mode: 'work', source: '원격 원문', output: '원격 기기에서 만든 결과', scoreBefore: 70, scoreAfter: 5, at: now + 1000 }]),
        ai_tone_eraser_draft_v1: JSON.stringify({ mode: 'work', input: '원격 기기의 쓰던 글' }),
        ai_consultant_studio_api_v4: JSON.stringify(remoteApi)
      } })
    };
    await page.evaluate(now => {
      localStorage.setItem('ai_tone_eraser_history_v1', JSON.stringify([{ id: 'local1', mode: 'resume', source: '이 기기 원문', output: '이 기기에서 만든 결과', scoreBefore: 60, scoreAfter: 3, at: now }]));
      localStorage.setItem('ai_consultant_studio_sync_token_v1', JSON.stringify({ token: 'dummy-token', expires: now + 3600000 }));
    }, now);
    await page.reload();
    await page.fill('#sourceInput', '이 기기에서 쓰던 글');
    await page.dispatchEvent('#sourceInput', 'input');
    await page.evaluate(() => { window.__noReload = true; });
    await page.waitForFunction(() => /합쳤습니다/.test(document.getElementById('toastContainer').textContent), null, { timeout: 8000 });
    assert.equal(await page.evaluate(() => window.__noReload), true, '화면을 새로 고쳤음');
    assert.equal(await page.inputValue('#sourceInput'), '이 기기에서 쓰던 글');
    const st = await page.evaluate(() => ({
      hist: JSON.parse(localStorage.getItem('ai_tone_eraser_history_v1')).map(h => h.id),
      api: JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')).providers.openai
    }));
    assert.deepEqual(st.hist.sort(), ['local1', 'remote1']);
    assert.equal(st.api.endpoint, '', '원격 Endpoint가 적용됨');
    assert.equal(st.api.apiKey, '', '동기화를 켜지 않았는데 동기화본에 키가 남음');
    assert.equal(typeof st.api.customModel, 'string');
    await page.click('#btnOpenHistory');
    assert.equal(await page.locator('[data-history]').count(), 2);
    await page.click('#btnCloseHistory');
    syncRemote = null;
    await page.evaluate(() => localStorage.removeItem('ai_consultant_studio_sync_token_v1'));
  });

  async function loadKeys(synced, local) {
    await page.evaluate(([a, b]) => {
      localStorage.setItem('ai_consultant_studio_api_v4', JSON.stringify(a));
      localStorage.setItem('ai_tone_eraser_api_keys_local_v1', JSON.stringify(b));
    }, [synced, local]);
    await page.reload();
    return page.evaluate(() => ({
      synced: JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')),
      local: JSON.parse(localStorage.getItem('ai_tone_eraser_api_keys_local_v1'))
    }));
  }

  await step('키 동기화를 켜면 다른 기기에서 바꾼 키가 이 기기의 예전 키보다 우선한다', async () => {
    const synced = JSON.parse(JSON.stringify(API_SETTINGS));
    synced.syncKeys = true; synced.providers.openai.apiKey = 'sk-NEW';
    const st = await loadKeys(synced, { keys: { openai: 'sk-OLD' }, persistKeys: true, updatedAt: 1 });
    assert.equal(st.local.keys.openai, 'sk-NEW');
    assert.equal(st.synced.providers.openai.apiKey, 'sk-NEW');
  });

  await step('다른 기기에서 [모든 키 초기화]를 하면 이 기기의 예전 키가 되살아나지 않는다', async () => {
    const now = Date.now();
    const synced = JSON.parse(JSON.stringify(API_SETTINGS));
    synced.syncKeys = true; synced.providers.openai.apiKey = ''; synced.keysClearedAt = now;
    const st = await loadKeys(synced, { keys: { openai: 'sk-OLD' }, persistKeys: true, updatedAt: now - 5000 });
    assert.deepEqual(st.local.keys, {});
    assert.equal(st.synced.providers.openai.apiKey, '');
    assert.equal(st.synced.keysClearedAt, now);
  });

  await step('[모든 키 초기화]는 초기화 시각을 동기화본에 남긴다', async () => {
    await page.evaluate(() => localStorage.setItem('ai_tone_eraser_api_keys_local_v1', JSON.stringify({ keys: { openai: 'sk-test-dummy' }, persistKeys: true, updatedAt: Date.now() })));
    await page.reload();
    const before = Date.now();
    await page.click('#btnOpenSettings');
    await page.click('#settingsModal .open-api-modal-trigger');
    await page.waitForSelector('#apiModal:not(.hidden)');
    await clickConfirm('#btnClearAllApiKeys');
    await page.waitForFunction(() => {
      const l = JSON.parse(localStorage.getItem('ai_tone_eraser_api_keys_local_v1') || '{}');
      return l.keys && !l.keys.openai;
    });
    const synced = await page.evaluate(() => JSON.parse(localStorage.getItem('ai_consultant_studio_api_v4')));
    assert.ok(synced.keysClearedAt >= before, '초기화 시각이 없음');
    await page.click('#btnDoneApiModal');
  });

  await step('키 저장 여부는 기기마다 따로: 동기화로 받은 "저장 안 함"이 이 기기 키를 지우지 않는다', async () => {
    const synced = JSON.parse(JSON.stringify(API_SETTINGS));
    synced.providers.openai.apiKey = ''; synced.persistKeys = false; synced.syncKeys = false;
    const st = await loadKeys(synced, { keys: { openai: 'sk-test-dummy' }, persistKeys: true, updatedAt: 1 });
    assert.equal(st.local.keys.openai, 'sk-test-dummy');
    assert.equal(st.local.persistKeys, true);
    assert.equal('persistKeys' in st.synced, false, '저장 여부가 동기화본에 들어감');
    assert.match(await page.textContent('#aiStatusLine'), /연결됨/);
  });

  await step('조각 하나가 실패해도 이미 바꾼 조각은 남기고 나머지는 원문 그대로 붙인다', async () => {
    const para = '오늘 회의에서는 다음 분기 일정과 예산을 정리했습니다. 담당자별로 할 일을 나눴고, 금요일까지 초안을 모으기로 했습니다. '.repeat(20);
    const src = [para, para].join('\n\n'); // 두 조각
    await clickConfirm('#btnClearInput');
    await page.fill('#sourceInput', src);
    await page.dispatchEvent('#sourceInput', 'input');
    aiScript = [{ text: para.trim() }];
    await page.route('https://api.openai.com/**', async (route, req) => {
      if (calls.ai.length >= 1 && !aiScript.length) return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { message: 'bad request test' } }) });
      return route.fallback();
    });
    await page.click('#btnConvert');
    await page.waitForFunction(() => !document.querySelector('#btnConvert').disabled && document.querySelector('#resultActions') && !document.querySelector('#resultActions').classList.contains('hidden'), null, { timeout: 15000 });
    assert.match(await page.textContent('#resultNotes'), /2조각 중 1조각까지 바꿨/);
    const outLen = (await page.textContent('#resultView')).replace(/\s/g, '').length;
    assert.equal(outLen, src.replace(/\s/g, '').length, '글이 빠짐');
    await page.unroute('https://api.openai.com/**');
  });

  await step('휴대폰 폭에서 가로 스크롤이 생기지 않는다', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `overflow ${over}px`);
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, '4-mobile.png'), fullPage: true });
  });

  await step('브레인톡: 이름·아이콘, 데스크톱 메뉴(전체 복사·부분 선택 복사·답장)', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    // 앞 단계들이 키를 지웠을 수 있으므로 이 화면 확인에 필요한 키만 다시 심는다.
    await page.evaluate(settings => {
      localStorage.setItem('ai_consultant_studio_api_v4', JSON.stringify(settings));
      localStorage.setItem('ai_tone_eraser_api_keys_local_v1', JSON.stringify({ keys: { openai: 'sk-test-dummy' }, persistKeys: true, updatedAt: Date.now() }));
    }, API_SETTINGS);
    await page.goto(base);
    await page.waitForSelector('.gc-composer');
    // 앱에 들어오면 시작하기 화면이 먼저 뜬다.
    assert.equal(await page.isVisible('#viewStart'), true, '시작하기 화면이 안 떴습니다');
    await page.click('#btnStart');
    await page.waitForSelector('#viewStart', { state: 'hidden' });
    assert.match(await page.title(), /브레인톡/);
    assert.match((await page.textContent('.gc-title')).trim(), /브레인톡/);
    const logoInfo = await page.$eval('.gc-logo', el => ({ src: el.getAttribute('src'), w: el.naturalWidth }));
    assert.match(logoInfo.src, /assets\/braintalk-icon/);
    assert.ok(logoInfo.w > 0, '로고를 불러오지 못했습니다');

    aiScript = [{ text: '예산은 300만원부터 정하고 나머지를 나누세요.' }];
    await page.fill('#chatInput', '예산 300만원으로 캠페인 기획안을 다듬어 줘');
    await page.click('#btnChatSend');
    await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
    await page.waitForTimeout(250);

    // 우클릭 → 팝오버 메뉴
    await page.locator('.gc-row-me .gc-bubble').last().click({ button: 'right' });
    await page.waitForSelector('#msgAction:not(.gc-hidden)');
    assert.equal(await page.$eval('#msgActionSheet', el => el.classList.contains('is-pop')), true, '데스크톱은 팝오버여야 합니다');
    await page.click('#btnMsgCopyAll');
    await page.waitForTimeout(150);
    const clipAll = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(clipAll.trim(), '예산 300만원으로 캠페인 기획안을 다듬어 줘');
    assert.match(await page.textContent('#toastContainer'), /복사했습니다/);

    // ··· 버튼 → 부분 선택 복사
    await page.locator('.gc-row:not(.gc-row-me) .gc-more').first().click();
    await page.waitForSelector('#msgAction:not(.gc-hidden)');
    await page.click('#btnMsgCopyPart');
    await page.waitForSelector('#selectCopyModal:not(.gc-hidden)');
    const sheetText = await page.inputValue('#selectCopyText');
    await page.evaluate(() => { const ta = document.querySelector('#selectCopyText'); ta.focus(); ta.setSelectionRange(0, 5); });
    await page.click('#btnSelectCopySelection');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), sheetText.slice(0, 5));
    assert.equal(await page.isHidden('#selectCopyModal'), true);

    // 답장하기 → 인용 블록 + 프롬프트 맥락
    const aiText = (await page.locator('.gc-row:not(.gc-row-me) .gc-bubble').first().innerText()).trim();
    await page.locator('.gc-row:not(.gc-row-me) .gc-more').first().click();
    await page.click('#btnMsgReply');
    await page.waitForSelector('#chatReplyBar:not(.gc-hidden)');
    assert.match(await page.textContent('#chatReplyBar'), /에게 답장/);
    aiScript = [{ text: '그 예산 기준으로는 채널 두 곳만 먼저 시험해 보세요.' }];
    const beforeReply = calls.ai.length;
    await page.fill('#chatInput', '그 예산 기준으로 다음 단계만 정리해 줘');
    await page.click('#btnChatSend');
    await page.waitForFunction(() => !document.querySelector('#btnChatStop:not(.gc-hidden)'), null, { timeout: 20000 });
    await page.waitForTimeout(200);
    assert.ok((await page.locator('.gc-row-me .gc-quote').last().innerText()).includes(aiText.slice(0, 8)), '인용 블록이 없습니다');
    assert.ok(JSON.stringify(calls.ai.slice(beforeReply)).includes('[답장 대상:'), '프롬프트에 답장 맥락이 없습니다');
    if (SHOT_DIR) await page.screenshot({ path: path.join(SHOT_DIR, 'braintalk-desktop.png'), fullPage: false });
  });

  await step('콘솔·페이지 오류 없음', async () => {
    assert.deepEqual(errors, []);
  });

  await browser.close();
  server.close();
}

main().catch(e => { console.error(e); process.exit(1); });
