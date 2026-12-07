// 실행: node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../chat-core.js');

const members = G.defaultMembers(['gemini']);

test('앱 이름은 브레인톡(BrainTalk)으로 한 곳에서 정한다', () => {
  assert.equal(G.BRAND.name, '브레인톡');
  assert.equal(G.BRAND.en, 'BrainTalk');
  assert.match(G.buildMemberSystemPrompt({ roleId: 'pm' }), /브레인톡/);
});

test('기본 멤버는 전략팀장·리스크 검토·문장 에디터·실행 PM 4명이다', () => {
  assert.deepEqual(members.map(m => m.roleId), ['strategy', 'risk', 'editor', 'pm']);
});

test('기본 멤버의 엔진은 한 곳으로 몰지 않고 섞인다', () => {
  const list = G.defaultMembers(['gemini']);
  assert.deepEqual(list.map(m => m.providerId), ['gemini', 'anthropic', 'openai', 'deepseek']);
  assert.equal(new Set(list.map(m => m.providerId)).size, 4);
});

test('저장된 멤버의 엔진은 키가 없어도 그대로 둔다', () => {
  const saved = [{ roleId: 'risk', providerId: 'anthropic', model: '' }];
  assert.equal(G.normalizeMembers(saved, ['gemini'])[0].providerId, 'anthropic');
  assert.equal(G.repairMembers(saved, ['gemini'])[0].providerId, 'anthropic');
  // 없는 엔진 이름만 걸러 낸다.
  assert.equal(G.normalizeMembers([{ roleId: 'risk', providerId: 'nope' }], ['gemini'])[0].providerId, 'gemini');
});

test('멤버는 5명을 넘지 않고, 없는 역할은 버린다', () => {
  const list = G.normalizeMembers([
    { roleId: 'strategy' }, { roleId: 'risk' }, { roleId: 'editor' },
    { roleId: 'pm' }, { roleId: 'data' }, { roleId: 'customer' }, { roleId: 'nope' }, { roleId: 'strategy' }
  ], ['gemini']);
  assert.equal(list.length, 5);
  assert.deepEqual(list.map(m => m.roleId), ['strategy', 'risk', 'editor', 'pm', 'data']);
});

test('@이름으로 부른 AI만 고른다', () => {
  const r = G.parseMentions('@전략 이거 먼저 봐 줘', members);
  assert.deepEqual(r.roleIds, ['strategy']);
  assert.equal(r.any, true);
  assert.deepEqual(r.unknown, []);
});

test('짧은 별칭과 영문 이름도 알아본다', () => {
  assert.deepEqual(G.parseMentions('@리스크 관점에서 봐 줘', members).roleIds, ['risk']);
  assert.deepEqual(G.parseMentions('@PM 일정만 정리해', members).roleIds, ['pm']);
  assert.deepEqual(G.parseMentions('@에디터님 문장 봐 주세요', members).roleIds, ['editor']);
});

test('@전체는 방에 있는 모두를 부른다', () => {
  const r = G.parseMentions('@전체 다들 의견 줘', members);
  assert.deepEqual(r.roleIds.sort(), ['editor', 'pm', 'risk', 'strategy']);
});

test('방에 없는 역할을 부르면 unknown으로 알려 준다', () => {
  const r = G.parseMentions('@데이터 숫자로 봐 줘', members);
  assert.deepEqual(r.roleIds, []);
  assert.deepEqual(r.unknown, ['데이터 분석가']);
});

test('멘션이 없으면 아무도 고르지 않는다', () => {
  const r = G.parseMentions('그냥 일반 질문입니다', members);
  assert.equal(r.any, false);
  assert.deepEqual(r.unknown, []);
});

test('URL 안의 @핸들은 멘션으로 잡지 않는다', () => {
  const r = G.parseMentions('https://youtube.com/@example_channel?si=abc123 이 영상 봐 줘', members);
  assert.equal(r.any, false);
  assert.deepEqual(r.roleIds, []);
  assert.deepEqual(r.unknown, []);
});

test('이메일 주소의 @는 멘션으로 잡지 않는다', () => {
  const r = G.parseMentions('user@example.com 으로 보내 줘', members);
  assert.equal(r.any, false);
  assert.deepEqual(r.roleIds, []);
  assert.deepEqual(r.unknown, []);
});

test('URL과 진짜 멘션이 같이 있으면 멘션만 고른다', () => {
  const r = G.parseMentions('https://youtube.com/@example_channel 링크 보고 @전략 의견 줘', members);
  assert.deepEqual(r.roleIds, ['strategy']);
  assert.deepEqual(r.unknown, []);
});

test('참가자 프롬프트에 역할과 말하는 규칙이 들어간다', () => {
  const sys = G.buildMemberSystemPrompt({ roleId: 'risk', providerId: 'gemini' });
  assert.match(sys, /리스크 검토/);
  assert.match(sys, /긴 하이픈/);
  assert.match(sys, /2~3문장/);
});

test('차례 요청문에 주제와 앞사람 발언이 들어간다', () => {
  const prompt = G.buildRoundPrompt({
    member: { roleId: 'pm', providerId: 'gemini' },
    topic: '신규 캠페인 기획',
    messages: [
      { role: 'user', text: '신규 캠페인 기획을 봐 줘' },
      { role: 'ai', roleId: 'strategy', text: '예산을 먼저 정해야 합니다.' }
    ]
  });
  assert.match(prompt, /신규 캠페인 기획/);
  assert.match(prompt, /전략팀장: 예산을 먼저 정해야 합니다/);
  assert.match(prompt, /실행 PM/);
});

test('긴 대화는 뒤쪽만 남겨 프롬프트가 넘치지 않는다', () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ role: 'user', text: '메시지 ' + i + ' ' + 'x'.repeat(300) }));
  const text = G.transcriptText(many, { maxChars: 2000 });
  assert.ok(text.length <= 2200, String(text.length));
  assert.match(text, /메시지 39/);
  assert.doesNotMatch(text, /메시지 0 /);
});

test('최종안 프롬프트는 토론 내용을 담고 긴 하이픈 금지를 지시한다', () => {
  const prompt = G.buildFinalPrompt({ messages: [{ role: 'user', text: '예산 300만원으로 캠페인' }] });
  assert.match(prompt, /예산 300만원/);
  assert.match(G.FINAL_SYSTEM, /긴 하이픈/);
  assert.match(G.FINAL_SYSTEM, /토론에 나온 내용만/);
});

test('AI 글의 긴 하이픈·마크다운·챗봇 말투를 지운다', () => {
  const out = G.tidy('물론입니다! **핵심**은 예산입니다 — 먼저 300만원을 정하세요.\n\n## 다음 단계\n- 보고서 작성\n\n도움이 되셨길 바랍니다.');
  assert.doesNotMatch(out, /—/);
  assert.doesNotMatch(out, /\*\*/);
  assert.doesNotMatch(out, /##/);
  assert.doesNotMatch(out, /물론입니다/);
  assert.doesNotMatch(out, /도움이 되셨길/);
  assert.match(out, /핵심은 예산입니다, 먼저 300만원을 정하세요/);
});

test('긴 하이픈이 문장 끝에 오면 쉼표를 남기지 않는다', () => {
  assert.equal(G.tidy('결론은 하나—'), '결론은 하나');
  assert.equal(G.tidy('첫째—둘째'), '첫째, 둘째');
});

test('답장 대상은 프롬프트에 [답장 대상: 작성자 "원문"]으로 들어간다', () => {
  const prompt = G.buildRoundPrompt({
    member: { roleId: 'risk' },
    topic: '캠페인 예산',
    messages: [{ role: 'user', text: '예산 300만원으로 기획안을 다듬어 줘' }],
    reply: { id: 'c1', role: 'ai', roleId: 'strategy', author: '전략팀장', text: '예산을 먼저 300만원으로 정하세요.' }
  });
  assert.ok(prompt.includes('[답장 대상: 전략팀장 "예산을 먼저 300만원으로 정하세요."]'), prompt);
  assert.match(prompt, /이어받아 답한다/);
  // 주제와 앞사람 발언도 그대로 남는다.
  assert.match(prompt, /예산 300만원으로 기획안을 다듬어 줘/);
});

test('답장 대상이 없거나 비어 있으면 답장 줄을 넣지 않는다', () => {
  const prompt = G.buildRoundPrompt({ member: { roleId: 'pm' }, topic: '다음 주 할 일' });
  assert.doesNotMatch(prompt, /답장 대상/);
  assert.equal(G.buildReplyLine(null), '');
  assert.equal(G.buildReplyLine({ text: '   ' }), '');
  assert.equal(G.normalizeReply(null), null);
});

test('저장된 인용은 모양을 다듬고, 작성자가 없으면 역할 이름을 쓴다', () => {
  const r = G.normalizeReply({ id: 'm1', role: 'ai', roleId: 'editor', text: '  줄바꿈\n  포함  ' });
  assert.equal(r.author, '문장 에디터');
  assert.equal(r.text, '줄바꿈 포함');
  assert.equal(r.role, 'ai');
  assert.equal(G.normalizeReply({ role: 'user', text: '내 말' }).author, '나');
  assert.equal(G.normalizeReply({ role: 'ai', roleId: '없는역할', text: 'x' }).author, '나');
});

test('긴 인용은 300자에서 줄이고 말줄임표를 붙인다', () => {
  const line = G.buildReplyLine({ author: '나', text: 'x'.repeat(400) });
  assert.ok(line.length < 340, String(line.length));
  assert.match(line, /…"\]$/);
});

test('숫자 범위의 대시는 물결표로 바꾼다', () => {
  assert.equal(G.tidy('기한은 12월 3–5일, 예산 10 — 20만 원입니다.'), '기한은 12월 3~5일, 예산 10~20만 원입니다.');
  assert.equal(G.tidy('예산은 정했다 — 300만 원이다.'), '예산은 정했다, 300만 원이다.');
});

// ---------------------------------------------------------------------------
// 같은 엔진 묶음(배치) 호출
// ---------------------------------------------------------------------------
const fourGemini = [
  { roleId: 'strategy', providerId: 'gemini', model: '' },
  { roleId: 'risk', providerId: 'gemini', model: '' },
  { roleId: 'editor', providerId: 'gemini', model: '' },
  { roleId: 'pm', providerId: 'gemini', model: '' }
];

test('같은 엔진 멤버 2명 이상은 한 그룹으로 묶는다', () => {
  const groups = G.planRoundGroups(fourGemini);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].mode, 'batch');
  assert.equal(groups[0].providerId, 'gemini');
  assert.deepEqual(groups[0].members.map(m => m.roleId), ['strategy', 'risk', 'editor', 'pm']);
  // 묶음 출력은 멤버 수 * 450 이상
  assert.ok(groups[0].maxTokens >= 4 * 450, String(groups[0].maxTokens));
});

test('엔진이 섞이면 엔진별로 묶고, 혼자인 엔진은 단일 호출로 둔다', () => {
  const groups = G.planRoundGroups([
    { roleId: 'strategy', providerId: 'gemini' },
    { roleId: 'risk', providerId: 'gemini' },
    { roleId: 'editor', providerId: 'openai' },
    { roleId: 'pm', providerId: 'gemini' }
  ]);
  assert.equal(groups.length, 2);
  const gemini = groups.find(g => g.providerId === 'gemini');
  const openai = groups.find(g => g.providerId === 'openai');
  assert.equal(gemini.mode, 'batch');
  assert.equal(gemini.members.length, 3);
  assert.equal(openai.mode, 'single');
});

test('같은 엔진이라도 모델이 다르면 따로 묶는다', () => {
  const groups = G.planRoundGroups([
    { roleId: 'strategy', providerId: 'gemini', model: 'gemini-3.8-flash' },
    { roleId: 'risk', providerId: 'gemini', model: 'gemini-3.5-flash-lite' }
  ]);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(g => g.mode), ['single', 'single']);
});

test('한 명뿐이면 기존 단일 호출 그대로다', () => {
  const groups = G.planRoundGroups([{ roleId: 'pm', providerId: 'gemini' }]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].mode, 'single');
  assert.equal(groups[0].maxTokens, G.SINGLE_MAX_TOKENS);
  assert.ok(G.SINGLE_MAX_TOKENS >= 700);
  // 단일 호출은 지금까지 쓰던 차례 요청문을 그대로 쓴다.
  const prompt = G.buildRoundPrompt({ member: groups[0].members[0], topic: '주제' });
  assert.match(prompt, /실행 PM/);
});

test('묶음 시스템 프롬프트는 참가자마다 역할과 JSON 출력 형식을 넣는다', () => {
  const sys = G.buildBatchSystemPrompt(fourGemini);
  for (const m of fourGemini) {
    assert.ok(sys.includes(G.ROLES[m.roleId].name), m.roleId);
    assert.ok(sys.includes('"' + m.roleId + '"'), m.roleId);
  }
  assert.match(sys, /replies/);
  assert.match(sys, /JSON/);
  assert.match(sys, /2~3문장/);
});

test('묶음 요청문은 주제·대화·참가자 전원을 담는다', () => {
  const prompt = G.buildBatchPrompt({
    members: fourGemini.slice(0, 3),
    topic: '게임 소개 문구',
    messages: [{ role: 'user', text: '게임 소개 문구 써 줘' }]
  });
  assert.match(prompt, /게임 소개 문구/);
  assert.match(prompt, /나: 게임 소개 문구 써 줘/);
  assert.match(prompt, /전략팀장/);
  assert.match(prompt, /리스크 검토/);
  assert.match(prompt, /문장 에디터/);
  assert.match(prompt, /3명/);
  assert.match(prompt, /JSON/);
});

test('묶음 응답 JSON을 멤버별로 나눈다', () => {
  const raw = '```json\n{"replies":[{"role":"strategy","text":"먼저 타깃을 정하세요."},' +
    '{"role":"risk","text":"유저 이탈을 먼저 봐야 합니다."},' +
    '{"role":"editor","text":"문장을 짧게 다듬었습니다."},' +
    '{"role":"pm","text":"오늘 문구 두 개를 쓰세요."}]}\n```';
  const out = G.parseBatchReplies(raw, fourGemini);
  assert.equal(out.format, 'json');
  assert.deepEqual(out.missing, []);
  assert.deepEqual(out.replies.map(r => r.roleId), ['strategy', 'risk', 'editor', 'pm']);
  assert.equal(out.texts.risk, '유저 이탈을 먼저 봐야 합니다.');
  assert.equal(out.replies[3].text, '오늘 문구 두 개를 쓰세요.');
});

test('역할 이름이나 id로 키를 둔 JSON도 읽는다', () => {
  const byName = G.parseBatchReplies('{"전략팀장":"방향을 먼저 잡죠.","리스크 검토":"예산이 샙니다."}', fourGemini.slice(0, 2));
  assert.deepEqual(byName.missing, []);
  assert.equal(byName.texts.strategy, '방향을 먼저 잡죠.');
  assert.equal(byName.texts.risk, '예산이 샙니다.');
  const byId = G.parseBatchReplies('[{"roleId":"pm","content":"내일까지 정리합니다."}]', fourGemini);
  assert.equal(byId.texts.pm, '내일까지 정리합니다.');
  assert.deepEqual(byId.missing, ['strategy', 'risk', 'editor']);
});

test('JSON 대신 [역할] 구분 태그로 와도 읽는다', () => {
  const raw = '[전략팀장]\n먼저 타깃을 정하세요.\n\n[리스크 검토]\n이탈 위험이 큽니다.\n\n### 문장 에디터\n문장을 짧게 고쳤습니다.\n\n실행 PM: 오늘 두 개만 쓰세요.';
  const out = G.parseBatchReplies(raw, fourGemini);
  assert.equal(out.format, 'tag');
  assert.deepEqual(out.missing, []);
  assert.equal(out.texts.strategy, '먼저 타깃을 정하세요.');
  assert.equal(out.texts.editor, '문장을 짧게 고쳤습니다.');
  assert.equal(out.texts.pm, '오늘 두 개만 쓰세요.');
});

test('묶음 응답에서 빠진 멤버는 missing으로 알려 개별 폴백하게 한다', () => {
  const raw = '{"replies":[{"role":"strategy","text":"방향은 이쪽입니다."},{"role":"pm","text":"할 일은 두 개입니다."}]}';
  const out = G.parseBatchReplies(raw, fourGemini);
  assert.deepEqual(out.replies.map(r => r.roleId), ['strategy', 'pm']);
  assert.deepEqual(out.missing, ['risk', 'editor']);
  // 빈 답도 빠진 것으로 본다.
  const blank = G.parseBatchReplies('{"replies":[{"role":"strategy","text":"   "}]}', fourGemini.slice(0, 2));
  assert.deepEqual(blank.missing, ['strategy', 'risk']);
});

test('중간에 잘린 JSON은 완성된 답만 건져 낸다', () => {
  const raw = '{"replies":[{"role":"strategy","text":"먼저 타깃을 정하세요."},{"role":"risk","text":"이탈 위험을 먼저'; 
  const out = G.parseBatchReplies(raw, fourGemini);
  assert.equal(out.texts.strategy, '먼저 타깃을 정하세요.');
  assert.ok(out.missing.includes('risk'));
});

test('알아볼 수 없는 응답은 전원 missing으로 돌려 개별 호출로 메운다', () => {
  const out = G.parseBatchReplies('그냥 한 줄로 답했습니다.', fourGemini.slice(0, 2));
  assert.equal(out.format, 'none');
  assert.deepEqual(out.missing, ['strategy', 'risk']);
});

test('말풍선 시차는 150~250ms 안이다', () => {
  assert.ok(G.BATCH_BUBBLE_DELAY_MS >= 150 && G.BATCH_BUBBLE_DELAY_MS <= 250, String(G.BATCH_BUBBLE_DELAY_MS));
});

test('역할 이름으로 시작하는 다른 낱말은 멘션으로 잡지 않는다', () => {
  const r = G.parseMentions('@글로벌 진출 어때?', members);
  assert.deepEqual(r.roleIds, []);
  assert.deepEqual(r.unknown, [], '역할 이름이 아닌 낱말 때문에 보내기가 막힘');
  assert.equal(r.any, false);
  assert.deepEqual(G.parseMentions('@전략팀장님 의견 줘', members).roleIds, ['strategy']);
  assert.deepEqual(G.parseMentions('@리스크는 어떻게 봐?', members).roleIds, ['risk']);
});

// ===== 기준표(판정) 모드 =====

const benchJson = {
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

test('기준표 프롬프트는 점수·공수·견적·리스크·액션을 JSON 하나로 요구한다', () => {
  const sys = G.BENCH_SYSTEM;
  assert.match(sys, /기준 판정관/);
  assert.match(sys, /"score"/);
  assert.match(sys, /"effort_value"/);
  assert.match(sys, /"value_value"/);
  assert.match(sys, /"risks"/);
  assert.match(sys, /"action"/);
  assert.match(sys, /정확히 3개/);
  // 냉정하게, 범위로 쓰라고 못 박는다.
  assert.match(sys, /아첨하지 않는다/);
  assert.match(sys, /범위/);
  // UI·프롬프트에 긴 하이픈을 넣지 않는다.
  assert.equal(/[\u2014\u2013]/.test(sys), false);
  assert.ok(G.BENCH_MAX_TOKENS >= 1000);
});

test('기준표 요청문에는 사용자 문제와 지금까지 오간 말이 함께 들어간다', () => {
  const out = G.buildBenchPrompt({
    topic: '랜딩페이지 외주 300만원 견적',
    messages: [
      { role: 'user', text: '견적 봐줘' },
      { role: 'ai', roleId: 'risk', text: '검수 공수가 빠졌습니다.' }
    ]
  });
  assert.match(out, /\[사용자가 올린 문제\]/);
  assert.match(out, /랜딩페이지 외주 300만원 견적/);
  assert.match(out, /\[방에서 오간 말\]/);
  assert.match(out, /리스크 검토: 검수 공수가 빠졌습니다/);
  assert.match(out, /\[지금 할 일\]/);
});

test('기준표 JSON을 그대로 읽어 카드 값으로 바꾼다', () => {
  const out = G.parseBenchmark('```json\n' + JSON.stringify(benchJson) + '\n```');
  assert.equal(out.score, 72);
  assert.equal(out.verdict, '값은 맞지만 일정이 낙관적입니다');
  assert.equal(out.kind, 'quote');
  assert.equal(out.effortLabel, '적정 공수');
  assert.equal(out.effortValue, '개발 3~5일');
  assert.equal(out.valueLabel, '적정 견적');
  assert.equal(out.valueValue, '150~250만 원');
  assert.equal(out.risks.length, 3);
  assert.equal(out.action, '견적서에 검수 2일과 유지보수 범위를 넣으세요');
  assert.equal(out.format, 'json');
});

test('기획·콘텐츠 안건이면 제작 시간과 기대 가치로 자동으로 바뀐다', () => {
  const out = G.parseBenchmark(JSON.stringify({
    score: 55, verdict: '근거가 없다', kind: 'content',
    effort_value: '2~3일', value_value: '조회 1만~3만',
    risks: ['타깃이 넓다', '제목이 약하다', '자료가 없다'], action: '타깃을 한 줄로 좁혀라'
  }));
  assert.equal(out.kind, 'content');
  assert.equal(out.effortLabel, '예상 제작 시간');
  assert.equal(out.valueLabel, '기대 가치·효율');
  const text = G.benchText(out);
  assert.match(text, /예상 제작 시간: 2~3일/);
  assert.match(text, /기대 가치·효율: 조회 1만~3만/);
});

test('기준표 응답이 흔들려도 점수·라벨을 최대한 건져 낸다', () => {
  // 점수가 문자열이거나 범위를 벗어난 경우
  assert.equal(G.parseBenchmark(JSON.stringify({ score: '78점', verdict: '괜찮습니다' })).score, 78);
  assert.equal(G.parseBenchmark(JSON.stringify({ score: 140, verdict: '괜찮습니다' })).score, 100);
  assert.equal(G.parseBenchmark(JSON.stringify({ score: -5, verdict: '괜찮습니다' })).score, 0);
  // 중첩·별칭 키
  const nested = G.parseBenchmark(JSON.stringify({ benchmark: { total: 64, summary: '일정이 위험합니다' } }));
  assert.equal(nested.score, 64);
  assert.equal(nested.verdict, '일정이 위험합니다');
  // {label, value} 짝으로 온 경우
  const pair = G.parseBenchmark(JSON.stringify({
    score: 70, effort: { label: '적정 공수', value: '3~5일' }, price: { label: '적정 견적', value: '150~250만 원' }
  }));
  assert.equal(pair.effortValue, '3~5일');
  assert.equal(pair.valueValue, '150~250만 원');
  // 긴 하이픈·마크다운은 카드에 남기지 않는다
  const dirty = G.parseBenchmark(JSON.stringify({ score: 60, verdict: '**일정이** 위험 — 검수 필요' }));
  assert.equal(/[\u2014\u2013*]/.test(dirty.verdict), false, dirty.verdict);
});

test('기준표 응답이 JSON이 아니어도 문장에서 점수·총평·액션을 건진다', () => {
  const out = G.parseBenchmark('종합 점수: 41점\n총평: 근거가 없습니다\n1. 예산 근거 없음\n2. 검수 공수 누락\n1순위 액션: 범위표부터 쓰세요');
  assert.equal(out.format, 'text');
  assert.equal(out.score, 41);
  assert.equal(out.verdict, '근거가 없습니다');
  assert.equal(out.risks.length, 2);
  assert.equal(out.action, '범위표부터 쓰세요');
});

test('기준표라고 볼 수 없는 응답은 null로 돌려 안내 줄로 대신한다', () => {
  assert.equal(G.parseBenchmark('그냥 좋은 기획 같습니다.'), null);
  assert.equal(G.parseBenchmark(''), null);
  assert.equal(G.parseBenchmark(null), null);
});

test('기준표 복사본은 마크다운 없이 점수·지표·리스크·액션을 담는다', () => {
  const text = G.benchText(G.parseBenchmark(JSON.stringify(benchJson)));
  assert.match(text, /^📊 브레인톡 기준표/);
  assert.match(text, /종합 점수 72점 \/ 100/);
  assert.match(text, /총평: 값은 맞지만 일정이 낙관적입니다/);
  assert.match(text, /적정 공수: 개발 3~5일/);
  assert.match(text, /적정 견적: 150~250만 원/);
  assert.match(text, /치명적 리스크 3가지/);
  assert.match(text, /1\. 번역·검수 공수가 견적에 없습니다/);
  assert.match(text, /1순위 액션: /);
  assert.equal(/[\u2014\u2013]|\*\*/.test(text), false);
});

test('점수대에 따라 카드 배지가 달라진다', () => {
  assert.equal(G.benchGrade(92).label, '탄탄함');
  assert.equal(G.benchGrade(72).label, '쓸 만함');
  assert.equal(G.benchGrade(55).label, '보완 필요');
  assert.equal(G.benchGrade(31).label, '다시 짜야 함');
  assert.equal(G.benchGrade(null).label, '');
});
