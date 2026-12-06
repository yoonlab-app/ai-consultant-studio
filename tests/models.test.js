// AI 모델 프리셋이 실제 공식 문서에 있는 이름인지 확인하는 단위 테스트
// 실행: node --test tests/models.test.js
//
// 확인한 공식 문서 (2026-12-06):
//  · Gemini: https://aistudio.google.com/docs/models
//    (Gemini 4: gemini-4-carbon / gemini-4-hydrogen / gemini-4-neon,
//     Gemini 3.8: gemini-3.8-flash, 3.5: gemini-3.5-flash-lite,
//     gemini-2.5-* 는 deprecated, gemini-2.0-* 는 shutdown)
//  · OpenAI: https://developers.openai.com/api/docs/models/all
//    (GPT-6.2 Astra · GPT-6.2 Sol · GPT-6.1 Terra · GPT-6 Luna)
//  · Claude: https://platform.claude.com/docs/en/models/overview
//    (claude-fable-5-2 · claude-opus-5-5 · claude-sonnet-5-5 · claude-haiku-5-5)
//  · xAI: https://docs.x.ai/developers/models/grok-4.7 (grok-4.6/4.7)
//  · DeepSeek: https://api-docs.deepseek.com/quick_start/pricing/ (deepseek-flash · deepseek-v4-pro)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

// AI_PROVIDERS 정의에서 프로바이더 블록만 뽑는다.
function providerBlock(providerId) {
  const re = new RegExp('\\n        ' + providerId + ": \\{[\\s\\S]*?\\n        \\}");
  const m = HTML.match(re);
  assert.ok(m, providerId + ' 정의를 찾지 못했습니다');
  return m[0];
}

function providerModels(providerId) {
  const m = providerBlock(providerId).match(/models:\s*\[([^\]]*)\]/);
  assert.ok(m, providerId + ' models 배열이 없습니다');
  return m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
}

function field(providerId, name) {
  const m = providerBlock(providerId).match(new RegExp(name + ":\\s*['\"]([^'\"]+)['\"]"));
  return m ? m[1] : '';
}

const EXPECTED = {
  gemini: ['gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-4-carbon', 'gemini-4-neon'],
  openai: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
  anthropic: ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-haiku-5-5'],
  xai: ['grok-4.7', 'grok-4.6', 'grok-4.5'],
  deepseek: ['deepseek-flash', 'deepseek-v4-pro'],
  perplexity: ['perplexity/sonar'],
  openrouter: ['anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5', 'openai/gpt-6.2-sol', 'google/gemini-4-carbon', 'x-ai/grok-4.7'],
  // Ollama 로컬 모델은 사용자가 직접 받은 태그라 이름이 자유롭습니다.
  custom: ['gemma4:e4b', 'gemma4:12b', 'gpt-oss:20b', 'qwen3:14b', 'llama3.2']
};

Object.keys(EXPECTED).forEach(id => {
  test(id + ' 프리셋은 공식 문서에 있는 모델만 쓴다', () => {
    assert.deepEqual(providerModels(id), EXPECTED[id]);
    assert.ok(providerModels(id).includes(field(id, 'defaultModel')), id + ' 기본 모델이 프리셋에 없습니다');
  });
});

test('Gemini 기본·대체 모델이 프리셋 안에 있다', () => {
  assert.equal(field('gemini', 'defaultModel'), 'gemini-3.8-flash');
  assert.equal(field('gemini', 'fallbackModel'), 'gemini-3.5-flash-lite');
});

test('종료·폐기된 Gemini 2.x 모델을 쓰지 않는다', () => {
  providerModels('gemini').forEach(m => {
    assert.ok(!/^gemini-2\./.test(m), '폐기된 모델: ' + m);
  });
});
