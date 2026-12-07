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
  // 3-2. 같은 엔진 묶음(배치) 호출
  //    같은 엔진(모델까지 같음)을 쓰는 멤버가 2명 이상이면 API를 멤버 수만큼 쏘지 않고
  //    한 번만 불러, 한 응답에서 각자의 답을 나눠 받습니다.
  //    응답은 JSON을 우선 쓰고, JSON이 깨지면 [역할] 구분 태그로 한 번 더 읽습니다.
  // ---------------------------------------------------------------------------
  var BATCH_MIN_MEMBERS = 2;          // 이 수 이상이면 묶음 호출
  var SINGLE_MAX_TOKENS = 700;        // 개별 호출에서 문장이 중간에 잘리지 않을 크기
  var BATCH_TOKENS_PER_MEMBER = 450;  // 묶음 호출은 멤버 수 * 450 이상
  var BATCH_BUBBLE_DELAY_MS = 180;    // 묶음 답을 말풍선에 띄우는 시차(150~250ms)

  // 같은 엔진으로 묶는 기준: 엔진 + 모델(모델을 비워 두면 엔진 기본 모델)
  function engineKey(member) {
    var providerId = String((member && member.providerId) || 'gemini').trim().toLowerCase();
    var model = String((member && member.model) || '').trim().toLowerCase();
    return providerId + '|' + model;
  }

  function roundMaxTokens(count) {
    return count >= BATCH_MIN_MEMBERS
      ? Math.max(1000, count * BATCH_TOKENS_PER_MEMBER)
      : SINGLE_MAX_TOKENS;
  }

  // 이번 차례에 누가 어떤 엔진으로 묶여 나가는지 계획합니다.
  // mode: 'batch'(한 번에) / 'single'(기존처럼 혼자 호출)
  function planRoundGroups(members) {
    var list = Array.isArray(members) ? members : [];
    var groups = [];
    var byKey = {};
    list.forEach(function (member) {
      if (!member || !ROLES[member.roleId]) return;
      var key = engineKey(member);
      var group = byKey[key];
      if (!group) {
        group = {
          key: key,
          providerId: String(member.providerId || 'gemini').trim().toLowerCase(),
          model: String(member.model || '').trim(),
          members: []
        };
        byKey[key] = group;
        groups.push(group);
      }
      group.members.push(member);
    });
    groups.forEach(function (group) {
      group.mode = group.members.length >= BATCH_MIN_MEMBERS ? 'batch' : 'single';
      group.maxTokens = roundMaxTokens(group.members.length);
    });
    return groups;
  }

  function batchSystemPrompt(members) {
    var list = (Array.isArray(members) ? members : []).map(function (m) {
      return ROLES[m && m.roleId];
    }).filter(Boolean);
    var lines = [
      '너는 한국어 AI 단톡방 ' + BRAND.name + '에서 서로 다른 참가자 ' + list.length + '명의 답을 한 번에 쓰는 담당자다.',
      '방에는 사용자와 다른 AI 참가자가 함께 있다. 참가자마다 맡은 관점이 다르니, 한 사람처럼 같은 말을 반복하지 말고 각자의 관점에서 서로 다른 답을 쓴다.',
      ''
    ];
    list.forEach(function (role, i) {
      lines.push('[' + (i + 1) + '] ' + role.name + ' (' + role.id + ')');
      lines.push(role.persona);
      lines.push('');
    });
    lines.push(SPEAK_RULES);
    lines.push('');
    lines.push('[출력 형식]');
    lines.push('- 아래 JSON 하나만 쓴다. 설명, 인사, 코드블록 표시(```)를 붙이지 않는다.');
    lines.push('- 참가자 ' + list.length + '명을 모두 넣는다. 어떤 참가자의 답도 빼거나 대신 말하지 않는다.');
    lines.push('- text 안에는 말할 내용만 쓴다. 줄바꿈이 필요하면 \\n을 쓴다.');
    lines.push('{"replies":[' + list.map(function (role) {
      return '{"role":"' + role.id + '","text":"' + role.name + '의 답"}';
    }).join(',') + ']}');
    return lines.join('\n');
  }

  // 묶음 요청문. 차례별 요청문과 같은 재료(주제·답장·대화)를 쓰되,
  // "한 사람 몫"이 아니라 "이번 차례 참가자 전원 몫"을 JSON으로 받습니다.
  function buildBatchPrompt(opts) {
    var o = opts || {};
    var list = (Array.isArray(o.members) ? o.members : []).map(function (m) {
      return ROLES[m && m.roleId];
    }).filter(Boolean);
    var topic = String(o.topic || '').trim();
    var transcript = transcriptText(o.messages || [], { maxChars: o.maxChars || 6000 });
    var replyLine = buildReplyLine(o.reply, 300);
    var parts = [];
    if (topic) parts.push('[사용자가 올린 주제]\n' + clip(topic, 4000));
    if (replyLine) parts.push(replyLine);
    if (transcript) parts.push('[지금까지 오간 말]\n' + transcript);
    parts.push('[지금 할 일]\n' +
      '이번 차례는 ' + list.map(function (role) { return '"' + role.name + '"(' + role.id + ')'; }).join(', ') + ' ' + list.length + '명이다. ' +
      '같은 방의 다른 AI들도 지금 각자 답을 쓰고 있다. ' +
      (transcript
        ? '위에 오간 말에서 짚을 게 있으면 각자 한 줄만 짚고, '
        : '아직 아무 말도 없었으니, ') +
      '각자의 관점에서 새 내용을 2~3문장 150자 안팎으로 쓴다. 서로 같은 말을 베끼지 않는다.' +
      (replyLine ? ' 사용자가 위 [답장 대상] 말에 답장을 달았으니, 그 말의 내용을 이어받아 답한다.' : '') +
      '\n답은 [출력 형식]의 JSON 하나로만 쓴다. ' + list.length + '명을 빠짐없이 넣고, 설명이나 머리말은 붙이지 않는다.');
    return parts.join('\n\n');
  }

  // ---- 응답 읽기 -------------------------------------------------------------
  function roleAliasIndex() {
    var map = {};
    ROLE_ORDER.forEach(function (id) {
      var role = ROLES[id];
      [id, role.name, role.tag].concat(role.aliases || []).forEach(function (alias) {
        var k = String(alias || '').replace(/\s+/g, '').toLowerCase();
        if (k && !map[k]) map[k] = id;
      });
    });
    return map;
  }
  var ROLE_ALIAS_INDEX = roleAliasIndex();

  // "role: risk", "[전략팀장]", "리스크 검토님" 같은 표기를 역할 id로 바꿉니다.
  function resolveRoleId(hint) {
    var k = String(hint == null ? '' : hint)
      .replace(/^\s*(?:role|roleid|역할)\s*[:=]\s*/i, '')
      .replace(/^[\s\[\(\{\d\.\)\-*_`#'"]+/, '')
      .replace(/[\s\]\)\}\.\-*_`#'":：,]+$/, '')
      .replace(/\s+/g, '')
      .replace(/님$/, '')
      .toLowerCase();
    return ROLE_ALIAS_INDEX[k] || '';
  }

  function cleanReplyText(value) {
    var t = String(value == null ? '' : value).replace(/\r\n/g, '\n').trim();
    t = t.replace(/^["'“”‘’]+/, '').replace(/["'“”‘’]+$/, '').trim();
    return t;
  }

  function stripCodeFence(raw) {
    return String(raw == null ? '' : raw)
      .replace(/```[a-zA-Z]*\s*/g, '')
      .replace(/```/g, '');
  }

  function extractJsonBlob(raw) {
    var t = stripCodeFence(raw);
    // 배열([...])과 객체({...}) 중 먼저 시작하는 쪽을 잡는다. 배열을 객체로 잘라 읽지 않기 위해서다.
    var arrStart = t.indexOf('[');
    var objStart = t.indexOf('{');
    var start = arrStart;
    var end = t.lastIndexOf(']');
    if (objStart !== -1 && (arrStart === -1 || objStart < arrStart)) {
      start = objStart;
      end = t.lastIndexOf('}');
    }
    if (start === -1 || end <= start) return null;
    var blob = t.slice(start, end + 1);
    try { return JSON.parse(blob); } catch (e) {}
    // 스마트 따옴표, 뒤에 남은 쉼표 같은 흔한 흠집을 고쳐 한 번 더.
    var fixed = blob.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([\]}])/g, '$1');
    try { return JSON.parse(fixed); } catch (e) { return null; }
  }

  function collectJsonEntries(data) {
    if (!data || typeof data !== 'object') return [];
    if (Array.isArray(data)) {
      return data.filter(function (x) { return x && typeof x === 'object'; }).map(function (x) {
        return {
          role: x.role || x.roleId || x.id || x.member || x.name || x.speaker || '',
          text: x.text || x.content || x.answer || x.message || x.reply || ''
        };
      });
    }
    var nested = data.replies || data.answers || data.responses || data.messages;
    if (nested && typeof nested === 'object') return collectJsonEntries(nested);
    // 참가자 한 명만 담은 객체({"roleId":"pm","text":"..."})도 답 하나로 읽는다.
    if (data.role || data.roleId || data.speaker) {
      return [{
        role: data.role || data.roleId || data.speaker,
        text: data.text || data.content || data.answer || data.message || data.reply || ''
      }];
    }
    return Object.keys(data).map(function (key) {
      var value = data[key];
      if (typeof value === 'string') return { role: key, text: value };
      if (Array.isArray(value)) return { role: key, text: value.filter(function (v) { return typeof v === 'string'; }).join('\n') };
      if (value && typeof value === 'object') {
        return { role: key, text: value.text || value.content || value.answer || value.message || '' };
      }
      return { role: key, text: '' };
    });
  }

  // JSON이 출력 제한으로 잘렸을 때, 완성된 {"role":..,"text":..} 짝만 건져 냅니다.
  function salvageJsonPairs(raw) {
    var t = stripCodeFence(raw);
    var re = /"role"\s*:\s*"([^"]{1,30})"\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    var out = [];
    var m;
    while ((m = re.exec(t)) !== null) {
      out.push({
        role: m[1],
        text: m[2].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\t/g, ' ')
      });
    }
    return out;
  }

  // [전략팀장] ... / [role: risk] ... / ### 실행 PM / 실행 PM: ... 같은 구분 태그
  function parseTagLine(line) {
    var t = String(line || '')
      .replace(/^\s*#{1,6}\s*/, '')
      .replace(/\*\*/g, '')
      .replace(/^\s*\d+[\.\)]\s*/, '')
      .trim();
    if (!t) return null;
    var patterns = [
      /^[\[\(]\s*(?:role\s*[:=]\s*)?([^\]\)]{1,20})\s*[\]\)]\s*[:：\-]?\s*(.*)$/,
      /^(?:role|roleid|역할)\s*[:=]\s*([0-9A-Za-z가-힣_]{1,20})\s*(?:[:：]\s*(.*))?$/i,
      /^([0-9A-Za-z가-힣 _]{1,20}?)\s*[:：]\s*(.*)$/
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = t.match(patterns[i]);
      if (!m) continue;
      var roleId = resolveRoleId(m[1]);
      if (roleId) return { roleId: roleId, rest: cleanReplyText(m[2]) };
    }
    var only = resolveRoleId(t);
    if (only) return { roleId: only, rest: '' };
    return null;
  }

  function tagSections(raw) {
    var lines = stripCodeFence(raw).split(/\r?\n/);
    var sections = [];
    var current = null;
    lines.forEach(function (line) {
      var head = parseTagLine(line);
      if (head) {
        current = { role: head.roleId, lines: head.rest ? [head.rest] : [] };
        sections.push(current);
        return;
      }
      if (current) current.lines.push(line);
    });
    return sections.map(function (section) {
      return { role: section.role, text: cleanReplyText(section.lines.join('\n')) };
    }).filter(function (entry) { return entry.text; });
  }

  // 묶음 응답 → { replies: [{roleId, text}], texts, missing, format }
  // members 순서대로 replies를 채우고, 답이 없거나 빈 멤버는 missing에 남깁니다(부른 쪽이 개별 호출로 메움).
  function parseBatchReplies(raw, members) {
    var list = (Array.isArray(members) ? members : []).filter(function (m) {
      return m && ROLES[m.roleId];
    });
    var texts = {};
    var parsed = extractJsonBlob(raw);
    var entries = parsed ? collectJsonEntries(parsed) : [];
    var format = entries.length ? 'json' : 'none';
    if (!entries.length) entries = salvageJsonPairs(raw);
    if (entries.length) {
      if (format === 'none') format = 'json';
    } else {
      entries = tagSections(raw);
      format = entries.length ? 'tag' : 'none';
    }
    entries.forEach(function (entry) {
      var roleId = resolveRoleId(entry.role) || (ROLES[entry.role] ? entry.role : '');
      if (!roleId) return;
      var text = cleanReplyText(entry.text);
      if (!text || texts[roleId]) return;
      texts[roleId] = text;
    });
    var replies = [];
    var missing = [];
    list.forEach(function (member) {
      if (texts[member.roleId]) replies.push({ roleId: member.roleId, text: texts[member.roleId] });
      else missing.push(member.roleId);
    });
    return { replies: replies, texts: texts, missing: missing, format: format };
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
  // 5-1. 기준표(판정) 모드
  //    단톡방 대화가 끝나면 안건의 값어치와 구멍을 한 장으로 찍습니다.
  //    화면은 parseBenchmark() 결과로 카드를 그리고, 복사는 benchText()를 씁니다.
  //    - 견적·외주 안건이면 "적정 공수 / 적정 견적"
  //    - 기획·글·콘텐츠 안건이면 "예상 제작 시간 / 기대 가치·효율"
  // ---------------------------------------------------------------------------
  var BENCH_SCORE_MIN = 0;
  var BENCH_SCORE_MAX = 100;
  var BENCH_MAX_TOKENS = 1400;   // JSON 한 장(총평+지표2+리스크3+액션)이 잘리지 않을 크기
  var BENCH_MAX_RISKS = 3;

  var BENCH_KINDS = {
    quote: { effortLabel: '적정 공수', valueLabel: '적정 견적' },
    content: { effortLabel: '예상 제작 시간', valueLabel: '기대 가치·효율' }
  };

  var BENCH_SYSTEM = [
    '너는 한국어 AI 단톡방 ' + BRAND.name + '의 기준 판정관이다.',
    '여러 AI가 주고받은 말을 읽고, 그 안건이 얼마짜리이고 어디가 구멍인지를 냉정하게 숫자로 찍어 준다.',
    '',
    '[지켜야 할 것]',
    '- 아첨하지 않는다. 칭찬부터 시작하지 않고, 애매하면 낮은 점수를 준다.',
    '- 확인하지 않은 회사 이름, 출처, 통계를 만들지 않는다.',
    '- 공수와 금액은 반드시 범위로 쓴다(예: 3~5일, 150~250만 원). 한 점으로 단정하지 않는다.',
    '- 한국어로 담백하게 쓴다. 보고서 말투, 번역투, "~하는 것이 중요합니다" 같은 문장을 쓰지 않는다.',
    '- 긴 하이픈, 마크다운 기호(**, ##, ```), 이모지를 쓰지 않는다.',
    '- 아래 형식의 JSON 하나만 쓴다. 설명, 인사, 코드블록 표시를 붙이지 않는다.',
    '',
    '[출력 형식]',
    '{"score":72,"verdict":"한 줄 총평","kind":"quote","effort_label":"적정 공수","effort_value":"개발 3~5일","value_label":"적정 견적","value_value":"150~250만 원","risks":["리스크 1","리스크 2","리스크 3"],"action":"지금 당장 고칠 것 1개"}',
    '',
    '[값 규칙]',
    '- score: 0에서 100 사이 정수. 지금 이 안건을 그대로 밀어도 되는지의 점수다. 60 아래는 다시 짜야 한다는 뜻이다.',
    '- verdict: 40자 안의 한 줄. 점수를 준 이유를 담백하게 쓴다.',
    '- kind: 외주, 개발, 제작처럼 돈을 주고 맡기는 안건이면 "quote". 기획, 글, 콘텐츠, 전략처럼 값어치를 보는 안건이면 "content".',
    '- kind가 quote면 effort_label은 "적정 공수", value_label은 "적정 견적"으로 쓴다.',
    '- kind가 content면 effort_label은 "예상 제작 시간", value_label은 "기대 가치·효율"으로 쓴다.',
    '- effort_value와 value_value는 20자 안으로 짧게 쓴다.',
    '- risks: 정확히 3개, 각 30자 안. 돈이 새는 곳, 일정이 밀리는 곳, 그대로 내보냈을 때 생길 일을 하나씩 쓴다.',
    '- action: 1개, 40자 안. 오늘 바로 할 수 있는 것으로 쓴다.'
  ].join('\n');

  // 판정에 넘길 재료. 대화 전문과 이번 차례 답변을 함께 넣습니다.
  function buildBenchPrompt(opts) {
    var o = opts || {};
    var topic = String(o.topic || '').trim();
    var transcript = transcriptText(o.messages || [], { maxChars: o.maxChars || 9000, perLine: 900 });
    var parts = [];
    if (topic) parts.push('[사용자가 올린 문제]\n' + clip(topic, 3000));
    if (transcript) parts.push('[방에서 오간 말]\n' + transcript);
    parts.push('[지금 할 일]\n' +
      '위 안건을 기준표로 찍는다. AI들이 서로 다른 말을 했으면, 점수와 리스크에 그 차이가 드러나게 쓴다. ' +
      '말에 없던 회사 이름이나 통계는 만들지 않고, 공수와 금액은 범위로만 쓴다. ' +
      '답은 [출력 형식]의 JSON 하나로만 쓰고, 설명이나 머리말은 붙이지 않는다.');
    return parts.join('\n\n');
  }

  // 카드에 쓰는 짧은 글자로 다듬습니다(한 줄, 마크다운·긴 하이픈 제거).
  function benchClean(value, max) {
    var t = String(value == null ? '' : value);
    t = t.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    t = t.replace(/^["'“”‘’]+/, '').replace(/["'“”‘’]+$/, '').trim();
    t = t.replace(/^[\-*\u2022#>]+\s*/, '').replace(/^\d+[\.\)]\s*/, '').trim();
    t = tidy(t);
    t = t.replace(/\s+/g, ' ').trim();
    if (max && t.length > max) t = t.slice(0, max).trim() + '…';
    return t;
  }

  function benchScore(value) {
    if (value == null || value === '') return null;
    var m = String(value).match(/(-?\d{1,3})/);
    if (!m) return null;
    var n = Math.round(Number(m[1]));
    if (!isFinite(n)) return null;
    if (n < BENCH_SCORE_MIN) n = BENCH_SCORE_MIN;
    if (n > BENCH_SCORE_MAX) n = BENCH_SCORE_MAX;
    return n;
  }

  // {label, value} 짝({"effort":{"label":..,"value":..}} 또는 "effort_value":"..")을 읽습니다.
  function readBenchPair(obj, objKeys, valueKeys, labelKeys, fallbackLabel) {
    var src = obj || {};
    var label = '';
    var value = '';
    for (var i = 0; i < objKeys.length; i++) {
      var v = src[objKeys[i]];
      if (v == null) continue;
      if (typeof v === 'object') {
        label = String(v.label || v.name || v.key || '').trim();
        value = String(v.value || v.text || v.amount || v.estimate || '').trim();
        if (value) break;
      } else if (typeof v === 'string' && v.trim() && !value) {
        value = v.trim();
      } else if (typeof v === 'number' && !value) {
        value = String(v);
      }
    }
    if (!value) {
      for (var j = 0; j < valueKeys.length; j++) {
        var s = src[valueKeys[j]];
        if (s != null && typeof s !== 'object' && String(s).trim()) { value = String(s).trim(); break; }
      }
    }
    if (!label) {
      for (var k = 0; k < labelKeys.length; k++) {
        var l = src[labelKeys[k]];
        if (l != null && typeof l !== 'object' && String(l).trim()) { label = String(l).trim(); break; }
      }
    }
    return { label: benchClean(label, 20) || fallbackLabel, value: benchClean(value, 40) };
  }

  function benchRisks(value) {
    if (value == null) return [];
    var list;
    if (Array.isArray(value)) list = value;
    else if (typeof value === 'object') list = Object.keys(value).map(function (k) { return value[k]; });
    else list = String(value).split(/\n|;/);
    var out = [];
    list.forEach(function (x) {
      var raw = (x && typeof x === 'object') ? (x.text || x.risk || x.value || x.title || '') : x;
      var t = benchClean(raw, 60);
      if (!t || out.indexOf(t) !== -1) return;
      out.push(t);
    });
    return out.slice(0, BENCH_MAX_RISKS);
  }

  function benchValueFrom(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      var v = obj[keys[i]];
      if (v == null) continue;
      if (typeof v === 'object') {
        var inner = v.text || v.value || v.line; 
        if (inner != null && String(inner).trim()) return String(inner);
        continue;
      }
      if (String(v).trim()) return String(v);
    }
    return '';
  }

  function benchKindOf(src) {
    var raw = String((src && (src.kind || src.type || src.mode)) || '').toLowerCase();
    if (/content|기획|콘텐츠|글|카피|전략|제작시간/.test(raw)) return 'content';
    return 'quote';
  }

  // 모델이 JSON을 안 지키고 문장으로 답했을 때, 점수·총평·액션만이라도 건져 냅니다.
  function salvageBenchmark(text) {
    var t = stripCodeFence(text);
    var score = null;
    var m = t.match(/(?:종합\s*점수|점수|score)\s*[:：]?\s*(\d{1,3})/i) || t.match(/(\d{1,3})\s*(?:점|\/\s*100)/);
    if (m) score = benchScore(m[1]);
    var verdict = '';
    var action = '';
    var risks = [];
    t.split(/\r?\n/).forEach(function (line) {
      var s = String(line).trim();
      if (!s) return;
      var v = s.match(/^(?:총평|한 줄 총평|verdict)\s*[:：]\s*(.+)$/i);
      if (v && !verdict) verdict = benchClean(v[1], 70);
      var a = s.match(/^(?:1순위\s*액션|액션|action)\s*[:：]\s*(.+)$/i);
      if (a && !action) action = benchClean(a[1], 60);
      if (/^(?:\d+[\.\)]|[-*\u2022])\s+/.test(s) && risks.length < BENCH_MAX_RISKS) {
        var item = benchClean(s, 60);
        if (item) risks.push(item);
      }
    });
    return { score: score, verdict: verdict, risks: risks, action: action, kind: 'quote' };
  }

  // 기준표 응답 → 카드·복사에 쓸 값.
  // { score, verdict, kind, effortLabel, effortValue, valueLabel, valueValue, risks, action, format }
  function parseBenchmark(raw) {
    var text = String(raw == null ? '' : raw);
    var data = extractJsonBlob(text);
    var src = null;
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      src = (data.benchmark && typeof data.benchmark === 'object') ? data.benchmark
        : (data.card && typeof data.card === 'object') ? data.card
        : (data.result && typeof data.result === 'object') ? data.result
        : data;
    }
    var salvaged = src ? null : salvageBenchmark(text);
    var base = src || salvaged || {};
    var kind = benchKindOf(base);
    var labels = BENCH_KINDS[kind] || BENCH_KINDS.quote;
    var score = benchScore(base.score != null ? base.score
      : (base.total != null ? base.total : (base['점수'] != null ? base['점수'] : null)));
    var verdict = benchClean(benchValueFrom(base, ['verdict', 'summary', '한 줄 총평', '총평', 'comment', 'line']), 70);
    var effort = readBenchPair(base, ['effort', 'work', '공수'], ['effort_value', 'effortValue', 'estimate_effort', 'man_days'], ['effort_label', 'effortLabel'], labels.effortLabel);
    var price = readBenchPair(base, ['price', 'estimate', 'quote', '견적'], ['value_value', 'valueValue', 'price_value', 'priceValue', 'amount'], ['value_label', 'valueLabel', 'price_label', 'priceLabel'], labels.valueLabel);
    var risks = benchRisks(base.risks != null ? base.risks : (base.risk != null ? base.risk : base['리스크']));
    var action = benchClean(benchValueFrom(base, ['action', 'first_action', 'next', '1순위 액션', '액션']), 60);
    if (score == null && !verdict && !risks.length && !action && !effort.value && !price.value) return null;
    return {
      score: score,
      verdict: verdict,
      kind: kind,
      effortLabel: effort.label,
      effortValue: effort.value,
      valueLabel: price.label,
      valueValue: price.value,
      risks: risks,
      action: action,
      format: src ? 'json' : 'text'
    };
  }

  // 점수대별 한마디. 카드 오른쪽 배지에 씁니다.
  function benchGrade(score) {
    var s = Number(score);
    if (score == null || !isFinite(s)) return { label: '', tone: 'none' };
    if (s >= 85) return { label: '탄탄함', tone: 'good' };
    if (s >= 70) return { label: '쓸 만함', tone: 'ok' };
    if (s >= 50) return { label: '보완 필요', tone: 'warn' };
    return { label: '다시 짜야 함', tone: 'bad' };
  }

  // 말풍선 메뉴의 전체 복사에 들어갈 정리본(마크다운 없이).
  function benchText(bench) {
    var b = bench || {};
    var kind = BENCH_KINDS[b.kind] ? b.kind : 'quote';
    var labels = BENCH_KINDS[kind];
    var lines = ['📊 ' + BRAND.name + ' 기준표'];
    if (b.score != null && isFinite(Number(b.score))) lines.push('종합 점수 ' + Math.round(Number(b.score)) + '점 / 100');
    if (b.verdict) lines.push('총평: ' + b.verdict);
    var eLabel = b.effortLabel || labels.effortLabel;
    var vLabel = b.valueLabel || labels.valueLabel;
    if (b.effortValue) lines.push(eLabel + ': ' + b.effortValue);
    if (b.valueValue) lines.push(vLabel + ': ' + b.valueValue);
    var risks = Array.isArray(b.risks) ? b.risks : [];
    if (risks.length) {
      lines.push('');
      lines.push('치명적 리스크 ' + risks.length + '가지');
      risks.forEach(function (r, i) { lines.push((i + 1) + '. ' + r); });
    }
    if (b.action) {
      lines.push('');
      lines.push('1순위 액션: ' + b.action);
    }
    return tidy(lines.join('\n'));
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
    BATCH_MIN_MEMBERS: BATCH_MIN_MEMBERS,
    SINGLE_MAX_TOKENS: SINGLE_MAX_TOKENS,
    BATCH_TOKENS_PER_MEMBER: BATCH_TOKENS_PER_MEMBER,
    BATCH_BUBBLE_DELAY_MS: BATCH_BUBBLE_DELAY_MS,
    engineKey: engineKey,
    roundMaxTokens: roundMaxTokens,
    planRoundGroups: planRoundGroups,
    buildBatchSystemPrompt: batchSystemPrompt,
    buildBatchPrompt: buildBatchPrompt,
    parseBatchReplies: parseBatchReplies,
    resolveRoleId: resolveRoleId,
    buildMemberSystemPrompt: buildMemberSystemPrompt,
    buildRoundPrompt: buildRoundPrompt,
    buildFinalPrompt: buildFinalPrompt,
    BENCH_SYSTEM: BENCH_SYSTEM,
    BENCH_MAX_TOKENS: BENCH_MAX_TOKENS,
    BENCH_KINDS: BENCH_KINDS,
    buildBenchPrompt: buildBenchPrompt,
    parseBenchmark: parseBenchmark,
    benchGrade: benchGrade,
    benchText: benchText,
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
