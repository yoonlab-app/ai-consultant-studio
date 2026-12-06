/* 브레인톡(BrainTalk) 두뇌
   화면을 그리지 않고, 계산만 하는 파일입니다(프롬프트·멘션 해석·글 정리).
   - 역할(페르소나) 정의와 기본 멤버 구성
   - 참가자별 시스템 프롬프트, 차례별 요청문, 최종안 요청문
   - @이름 멘션 해석, 답장(인용) 맥락, AI 티 정리(긴 하이픈·마크다운 제거)
   브라우저에서는 window.GroupChat, 테스트에서는 module.exports로 씁니다. */
(function (global) {
  'use strict';

  // 앱 이름. 화면·프롬프트·테스트가 같은 값을 쓰도록 한 곳에 둡니다.
  var BRAND = { name: '브레인톡', en: 'BrainTalk' };

  // ---------------------------------------------------------------------------
  // 1. 역할(페르소나)
  //    Gemini 키 하나만 있어도 네 역할이 서로 다른 관점으로 말하도록 만드는 것이 핵심입니다.
  // ---------------------------------------------------------------------------
  var ROLES = {
    strategy: {
      id: 'strategy',
      name: '전략팀장',
      tag: '전략',
      aliases: ['전략팀장', '전략', '팀장', '기획', '방향'],
      glyph: '전',
      tint: '#E9EFFF',
      ink: '#1D4ED8',
      desc: '목표와 우선순위를 잡고 방향을 정리합니다.',
      persona: '너는 이 방의 전략팀장이다. 무엇을 먼저 할지, 어떤 선택지가 남는지, 이 일이 성공하면 무엇이 달라지는지를 잡는다. 결론을 첫 문장에 놓고 근거를 뒤에 붙인다.'
    },
    risk: {
      id: 'risk',
      name: '리스크 검토',
      tag: '리스크',
      aliases: ['리스크검토', '리스크', '검토', '반대', '비판', '위험'],
      glyph: '리',
      tint: '#FBEEE7',
      ink: '#9A3412',
      desc: '허점과 실패 경우를 먼저 짚습니다.',
      persona: '너는 리스크 검토 담당이다. 계획에서 빠진 전제, 틀렸을 때 생길 일, 비용이 새는 지점을 짚는다. 막연한 걱정 대신 구체적인 실패 경우를 하나 들고, 어떻게 막을지도 한 줄 붙인다. 반대만 하려고 하지 않는다.'
    },
    editor: {
      id: 'editor',
      name: '문장 에디터',
      tag: '에디터',
      aliases: ['문장에디터', '에디터', '문장', '말투', '윤문', '글'],
      glyph: '문',
      tint: '#E9F2EC',
      ink: '#166534',
      desc: 'AI 티를 지우고 사람 말투로 다듬습니다.',
      persona: '너는 문장 에디터다. 지금까지 나온 말에서 번역투, 상투 접속사, 과한 미사여구, 긴 하이픈, 챗봇 같은 인사를 찾아 지적하고, 사람이 쓴 것처럼 고친 문장을 바로 보여 준다. 새 내용을 지어내지 않고 말투만 고친다.'
    },
    pm: {
      id: 'pm',
      name: '실행 PM',
      tag: '실행',
      aliases: ['실행pm', 'pm', '실행', '일정', '할일', '다음단계'],
      glyph: '실',
      tint: '#EDF0F6',
      ink: '#334155',
      desc: '할 일과 순서, 기한을 정합니다.',
      persona: '너는 실행 PM이다. 지금 결정된 것을 바로 할 일 두세 개로 쪼개고, 순서와 기한을 정한다. 누가 무엇을 언제까지 하는지 분명히 쓰고, 오늘 할 수 있는 일부터 놓는다.'
    },
    data: {
      id: 'data',
      name: '데이터 분석가',
      tag: '데이터',
      aliases: ['데이터분석가', '데이터', '분석', '숫자', '지표'],
      glyph: '분',
      tint: '#E7F3F5',
      ink: '#0E7490',
      desc: '숫자와 근거로 확인할 것을 찾습니다.',
      persona: '너는 데이터 분석가다. 지금 말에 숫자나 근거가 빠진 곳을 짚고, 무엇을 어떤 지표로 확인하면 되는지 알려 준다. 모르는 숫자를 지어내지 않고, 확인 방법을 대신 제안한다.'
    },
    customer: {
      id: 'customer',
      name: '고객 관점',
      tag: '고객',
      aliases: ['고객관점', '고객', '독자', '사용자', '유저'],
      glyph: '고',
      tint: '#F5EEF4',
      ink: '#7E3A6B',
      desc: '받는 사람이 어떻게 느낄지 봅니다.',
      persona: '너는 고객 관점 담당이다. 이 글·기획을 처음 보는 사람이 어디서 멈추고 무엇을 궁금해할지 말한다. 어려운 말을 생활 단어로 바꾸고, 읽는 사람이 얻는 것을 한 줄로 정리한다.'
    }
  };

  var ROLE_ORDER = ['strategy', 'risk', 'editor', 'pm', 'data', 'customer'];
  var DEFAULT_ROLE_IDS = ['strategy', 'risk', 'editor', 'pm'];
  var MAX_MEMBERS = 5;

  // 기본 방은 한 엔진으로 몰지 않고 섞는다(요청: 전략=Gemini, 리스크=Claude, 에디터=GPT, 실행=DeepSeek).
  // 키가 없는 엔진이어도 그대로 둔다. 이때는 화면에서 '키 없음'으로 알리고 [Gemini로] 한 번에 바꾸게 한다.
  var DEFAULT_PROVIDERS = { strategy: 'gemini', risk: 'anthropic', editor: 'openai', pm: 'deepseek' };
  var KNOWN_PROVIDERS = ['gemini', 'openai', 'anthropic', 'xai', 'deepseek', 'perplexity', 'openrouter', 'custom'];

  // ---------------------------------------------------------------------------
  // 2. 말하는 방식 (모든 참가자 공통)
  // ---------------------------------------------------------------------------
  var SPEAK_RULES = [
    '[말하는 방식]',
    '- 카톡 단톡방처럼 핵심만 짧게, 2~3문장 150자 안팎으로 답한다. 길게 쓰면 읽지 않는다.',
    '- 인사, 자기소개, "좋은 질문입니다", "물론입니다" 같은 말은 쓰지 않는다.',
    '- 첫 문장에 네가 하고 싶은 말의 결론을 놓는다.',
    '- 앞선 발언에서 짚을 게 있으면 한 줄만 짚고 넘어간다. 같은 말을 반복하지 않는다.',
    '- 긴 설명이 필요한 정리는 [최종안 합치기]가 맡는다. 너는 네 관점 한 가지만 굵게 말한다.',
    '- 긴 하이픈(—, –)을 쓰지 않는다. 쉼표나 문장 나누기로 바꾼다.',
    '- 마크다운 기호(**, ##, ```)와 목록 기호를 쓰지 않는다. 그냥 문장으로 쓴다.',
    '- 확인하지 않은 숫자, 회사 이름, 인용을 만들지 않는다. 모르면 모른다고 말한다.',
    '- 네 이름을 말하지 않는다. 화면에 이미 이름이 붙는다.'
  ].join('\n');

  function buildMemberSystemPrompt(member) {
    var role = ROLES[(member && member.roleId) || 'strategy'] || ROLES.strategy;
    return '너는 한국어 AI 단톡방 ' + BRAND.name + '의 참가자 "' + role.name + '"이다. 방에는 사용자와 다른 AI 참가자가 함께 있다.\n' +
      role.persona + '\n\n' + SPEAK_RULES + '\n\n' +
      '[이 방의 목적]\n사용자가 올린 주제나 초안을 여러 관점에서 짧게 주고받아, 마지막에 바로 쓸 수 있는 결과물로 좁히는 방이다.';
  }

  // ---------------------------------------------------------------------------
  // 3. 차례별 요청문
  // ---------------------------------------------------------------------------
  function roleName(member) {
    var role = ROLES[(member && member.roleId) || 'strategy'] || ROLES.strategy;
    return role.name;
  }

  function clip(text, max) {
    var t = String(text == null ? '' : text);
    if (t.length <= max) return t;
    return t.slice(0, max) + '…';
  }

  // 지금까지의 대화를 "나: …" / "전략팀장: …" 형태로 만든다.
  // 뒤에서부터 예산(maxChars)만큼만 담아, 긴 방에서도 프롬프트가 넘치지 않게 한다.
  function transcriptText(messages, opts) {
    var options = opts || {};
    var maxChars = options.maxChars || 6000;
    var list = (messages || []).filter(function (m) {
      return m && typeof m.text === 'string' && m.text.trim() && !m.pending && !m.error;
    });
    var lines = list.map(function (m) {
      var who = m.role === 'user' ? '나' : (ROLES[m.roleId] ? ROLES[m.roleId].name : '참가자');
      return who + ': ' + clip(m.text.replace(/\s+/g, ' ').trim(), options.perLine || 700);
    });
    var out = [];
    var total = 0;
    for (var i = lines.length - 1; i >= 0; i--) {
      var add = lines[i].length + 1;
      if (total + add > maxChars && out.length) break;
      out.unshift(lines[i]);
      total += add;
    }
    return out.join('\n');
  }

  // ---------------------------------------------------------------------------
  // 3-1. 답장(인용) 맥락
  //    말풍선을 길게 눌러 [답장하기]를 고르면, 그 말을 인용한 채로 보냅니다.
  //    화면에는 인용 블록으로, AI에게는 [답장 대상: 작성자 "원문"] 한 줄로 전달합니다.
  // ---------------------------------------------------------------------------
  function replyAuthorName(reply) {
    if (!reply || typeof reply !== 'object') return '';
    var who = String(reply.author || '').replace(/\s+/g, ' ').trim();
    if (who) return who.slice(0, 40);
    if (reply.role === 'ai' && ROLES[reply.roleId]) return ROLES[reply.roleId].name;
    return '나';
  }

  // 저장·동기화에서 온 인용도 믿지 않고 모양을 맞춘다. 본문이 없으면 답장이 아니다.
  function normalizeReply(reply) {
    if (!reply || typeof reply !== 'object') return null;
    var text = String(reply.text || '').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    return {
      id: String(reply.id || '').slice(0, 64),
      author: replyAuthorName(reply),
      role: reply.role === 'ai' ? 'ai' : 'user',
      roleId: ROLES[reply.roleId] ? reply.roleId : '',
      text: text.slice(0, 2000)
    };
  }

  function buildReplyLine(reply, max) {
    var r = normalizeReply(reply);
    if (!r) return '';
    return '[답장 대상: ' + r.author + ' "' + clip(r.text, max || 300) + '"]';
  }

  function buildRoundPrompt(opts) {
    var o = opts || {};
    var me = o.member || { roleId: 'strategy' };
    var role = ROLES[me.roleId] || ROLES.strategy;
    var topic = String(o.topic || '').trim();
    var transcript = transcriptText(o.messages || [], { maxChars: o.maxChars || 6000 });
    var replyLine = buildReplyLine(o.reply, 300);
    var parts = [];
    if (topic) parts.push('[사용자가 올린 주제]\n' + clip(topic, 4000));
    if (replyLine) parts.push(replyLine);
    if (transcript) parts.push('[지금까지 오간 말]\n' + transcript);
    parts.push('[지금 할 일]\n' +
      '이제 "' + role.name + '" 차례다. 같은 방의 다른 AI들이 지금 동시에 각자 답을 쓰고 있다. ' +
      (transcript
        ? '위에 오간 말에서 짚을 게 있으면 한 줄만 짚고, ' + role.name + '의 관점에서 새 내용을 2~3문장 150자 안팎으로 말한다.'
        : '아직 아무 말도 없었으니, 주제를 ' + role.name + '의 관점에서 2~3문장 150자 안팎으로 첫 발언한다.') +
      (replyLine ? ' 사용자가 위 [답장 대상] 말에 답장을 달았으니, 그 말의 내용을 이어받아 답한다.' : '') +
      (o.mentioned ? ' 사용자가 너를 이름으로 불렀으니, 다른 참가자에게 넘기지 말고 네 답을 분명히 낸다.' : '') +
      '\n설명이나 머리말 없이 말할 내용만 쓴다.');
    return parts.join('\n\n');
  }

  // ---------------------------------------------------------------------------
  // 4. 최종안 (AI 티 제거)
  // ---------------------------------------------------------------------------
  var FINAL_SYSTEM = [
    '너는 여러 AI가 단톡방에서 주고받은 내용을, 사용자가 바로 복사해 쓸 수 있는 한국어 결과물 한 장으로 정리하는 편집자다.',
    '',
    '[지켜야 할 것]',
    '- 토론에 나온 내용만 쓴다. 새로운 사실, 숫자, 회사 이름, 인용을 더하지 않는다.',
    '- 사람이 직접 쓴 글처럼 담백하게 쓴다. 번역투("~를 통해", "~에 있어서", "~되어지다", "~하는 것이 중요합니다", "~을 의미합니다")를 쓰지 않는다.',
    '- "또한, 더불어, 나아가, 결론적으로, 이처럼, 요컨대" 같은 상투 접속사와 요약식 마무리를 쓰지 않는다.',
    '- "혁신적인, 탁월한, 시너지, 최선을 다하겠습니다" 같은 미사여구를 쓰지 않는다.',
    '- 긴 하이픈(—, –)을 절대 쓰지 않는다. 쉼표나 문장 나누기로 바꾼다.',
    '- 마크다운 기호(**, ##, ```), 목록 기호, 이모지를 쓰지 않는다.',
    '- "물론입니다", "도움이 되셨길 바랍니다" 같은 챗봇 말투를 쓰지 않는다.',
    '- 한국어 조사(은/는/이/가/을/를/에/의)를 빼먹지 않는다.',
    '',
    '[형식]',
    '- 첫 문단: 결론 또는 답. 두세 문장.',
    '- 다음 문단: 근거와 이유 두세 가지. 문단으로 나눠 쓴다.',
    '- 마지막: 바로 할 일이 있으면 한두 문장. 없으면 결론 한 문장으로 끝낸다.',
    '- 전체 15문장을 넘기지 않는다. 짧게 쓸 수 있으면 짧게 쓴다.',
    '- 설명, 머리말, 따옴표, "최종안:" 같은 표시를 붙이지 않고 본문만 쓴다.'
  ].join('\n');

  function buildFinalPrompt(opts) {
    var o = opts || {};
    var transcript = transcriptText(o.messages || [], { maxChars: o.maxChars || 9000, perLine: 900 });
    var topic = String(o.topic || '').trim();
    return (topic ? '[처음 주제]\n' + clip(topic, 3000) + '\n\n' : '') +
      '[단톡방에서 오간 말]\n' + (transcript || '(없음)') + '\n\n' +
      '[지금 할 일]\n위 토론을 정리해 최종 결과물 한 장을 쓴다. 서로 다른 의견이 갈렸으면 어느 쪽을 왜 골랐는지 한 문장으로 밝힌다.';
  }

  // ---------------------------------------------------------------------------
  // 5. 글 정리 (긴 하이픈·마크다운·챗봇 말투 제거)
  // ---------------------------------------------------------------------------
  function tidy(text) {
    var t = String(text == null ? '' : text);
    t = t.replace(/```[a-zA-Z]*\n?/g, '').replace(/```/g, '');
    t = t.replace(/\*\*|__/g, '');
    t = t.replace(/^\s{0,3}#{1,6}\s*/gm, '');
    // 숫자 사이의 대시(3–5일, 10—20만 원)는 범위이므로 물결표로 바꾼다.
    t = t.replace(/(\d)[ \t]*[—–][ \t]*(?=\d)/g, '$1~');
    // 그 밖의 긴 하이픈은 쉼표로 바꾸고, 문장 끝에 남은 쉼표는 지운다.
    t = t.replace(/\s*[—–]\s*/g, ', ');
    t = t.replace(/,\s*,/g, ',').replace(/,\s*([.?!])/g, '$1').replace(/^\s*,\s*/gm, '');
    t = t.replace(/,[ \t]*$/gm, '');
    // 앞뒤에 붙은 챗봇 말투
    t = t.replace(/^\s*(물론입니다|물론이죠|좋은 질문입니다|좋은 질문이네요)[.!,]?\s*/i, '');
    t = t.replace(/\s*(도움이 되셨길 바랍니다|도움이 되었으면 합니다)[.!]?\s*$/i, '');
    t = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return t;
  }

  // ---------------------------------------------------------------------------
  // 6. 멘션 (@전략, @리스크, @전체)
  // ---------------------------------------------------------------------------
  function aliasList(role) {
    var raw = [role.name, role.tag].concat(role.aliases || []);
    var out = [];
    raw.forEach(function (a) {
      var v = String(a || '').replace(/\s+/g, '').toLowerCase();
      if (v && out.indexOf(v) === -1) out.push(v);
    });
    return out;
  }

  // @전략님, @리스크는 처럼 이름 뒤에 붙는 호칭·조사. 이것 말고 다른 글자가 붙으면(@글로벌) 다른 말로 본다.
  var MENTION_SUFFIX = /^(님|씨|아|야|은|는|이|가|을|를|도|만|의|께|에게|한테|께서|님께|님은|님이|님도)$/;
  function aliasHit(alias, token) {
    if (alias === token) return true;
    return token.indexOf(alias) === 0 && MENTION_SUFFIX.test(token.slice(alias.length));
  }

  function parseMentions(text, members) {
    var t = String(text || '');
    var list = Array.isArray(members) ? members : [];
    var found = [];
    var unknown = [];
    var all = false;
    // 멘션은 문자열 맨 앞이나 공백 바로 뒤에 온 @만 인정한다.
    // youtube.com/@example_channel 같은 URL 핸들이나 user@example.com 같은 주소 안의 @는 멘션이 아니다.
    var re = /(^|\s)@([0-9A-Za-z가-힣_]+)/g;
    var m;
    while ((m = re.exec(t)) !== null) {
      var token = String(m[2] || '').replace(/\s+/g, '').toLowerCase();
      if (!token) continue;
      if (token === '전체' || token === '모두' || token === '다들' || token === 'all' || token === 'everyone') { all = true; continue; }
      var inRoom = false;
      for (var i = 0; i < list.length; i++) {
        var role = ROLES[list[i].roleId];
        if (!role) continue;
        var aliases = aliasList(role);
        var hit = aliases.some(function (a) { return aliasHit(a, token); });
        if (!hit) continue;
        inRoom = true;
        if (found.indexOf(list[i].roleId) === -1) found.push(list[i].roleId);
      }
      if (!inRoom) {
        // 방에 없는 역할을 부른 경우: 그 역할 이름을 알려 준다.
        var known = null;
        ROLE_ORDER.some(function (id) {
          var r = ROLES[id];
          var hitAny = aliasList(r).some(function (a) { return aliasHit(a, token); });
          if (hitAny) { known = r.name; return true; }
          return false;
        });
        // 역할 이름이 아닌 낱말(@글로벌, @홍길동)은 멘션이 아니라 그냥 글로 보고 모두에게 보낸다.
        if (known && unknown.indexOf(known) === -1) unknown.push(known);
      }
    }
    if (all) found = list.map(function (x) { return x.roleId; });
    return { roleIds: found, all: all, any: found.length > 0, unknown: unknown };
  }

  // ---------------------------------------------------------------------------
  // 7. 멤버 구성
  // ---------------------------------------------------------------------------
  // 고른 엔진은 키가 없어도 그대로 둔다. 저장할 때 조용히 Gemini로 되돌리면
  // 사용자 눈에는 "AI를 바꿨는데 안 바뀐다"로 보인다. 없는 엔진 이름만 걸러 낸다.
  function normalizeMembers(list, availableProviders) {
    var avail = Array.isArray(availableProviders) && availableProviders.length ? availableProviders : ['gemini'];
    var out = [];
    var seen = {};
    (Array.isArray(list) ? list : []).forEach(function (x) {
      if (!x || !ROLES[x.roleId] || seen[x.roleId]) return;
      seen[x.roleId] = true;
      var known = KNOWN_PROVIDERS.indexOf(x.providerId) !== -1;
      var providerId = known ? x.providerId : avail[out.length % avail.length];
      out.push({
        roleId: x.roleId,
        providerId: providerId,
        model: typeof x.model === 'string' ? x.model.slice(0, 80) : ''
      });
    });
    return out.slice(0, MAX_MEMBERS);
  }

  function defaultMembers(availableProviders) {
    var avail = Array.isArray(availableProviders) && availableProviders.length ? availableProviders : ['gemini'];
    return DEFAULT_ROLE_IDS.map(function (roleId, i) {
      var pref = DEFAULT_PROVIDERS[roleId];
      return {
        roleId: roleId,
        providerId: KNOWN_PROVIDERS.indexOf(pref) !== -1 ? pref : avail[i % avail.length],
        model: ''
      };
    });
  }

  // 예전 저장분 정리용. 이제는 normalizeMembers가 고른 엔진을 지키므로 그대로 쓴다.
  function repairMembers(list, availableProviders) {
    return normalizeMembers(list, availableProviders);
  }

  var api = {
    BRAND: BRAND,
    ROLES: ROLES,
    ROLE_ORDER: ROLE_ORDER,
    DEFAULT_ROLE_IDS: DEFAULT_ROLE_IDS,
    DEFAULT_PROVIDERS: DEFAULT_PROVIDERS,
    KNOWN_PROVIDERS: KNOWN_PROVIDERS,
    MAX_MEMBERS: MAX_MEMBERS,
    SPEAK_RULES: SPEAK_RULES,
    FINAL_SYSTEM: FINAL_SYSTEM,
    buildMemberSystemPrompt: buildMemberSystemPrompt,
    buildRoundPrompt: buildRoundPrompt,
    buildFinalPrompt: buildFinalPrompt,
    buildReplyLine: buildReplyLine,
    normalizeReply: normalizeReply,
    replyAuthorName: replyAuthorName,
    transcriptText: transcriptText,
    parseMentions: parseMentions,
    normalizeMembers: normalizeMembers,
    defaultMembers: defaultMembers,
    repairMembers: repairMembers,
    roleName: roleName,
    tidy: tidy
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.GroupChat = api;
})(typeof window !== 'undefined' ? window : globalThis);
