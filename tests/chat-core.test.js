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

test('역할 이름으로 시작하는 다른 낱말은 멘션으로 잡지 않는다', () => {
  const r = G.parseMentions('@글로벌 진출 어때?', members);
  assert.deepEqual(r.roleIds, []);
  assert.deepEqual(r.unknown, [], '역할 이름이 아닌 낱말 때문에 보내기가 막힘');
  assert.equal(r.any, false);
  assert.deepEqual(G.parseMentions('@전략팀장님 의견 줘', members).roleIds, ['strategy']);
  assert.deepEqual(G.parseMentions('@리스크는 어떻게 봐?', members).roleIds, ['risk']);
});
