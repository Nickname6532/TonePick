#!/usr/bin/env node
/* 추천 로직(frontend/js/recommend.js) 단위 테스트. 외부 의존성 없음: node scripts/test_recommend.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Rec = require('../frontend/js/recommend.js');

let passed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name + '\n' + e.stack); process.exitCode = 1; }
}

const strat = { id: 's', brand: 'Fender', model: 'Strat', dataStatus: 'official', bodyShape: 'Stratocaster', pickupConfig: 'SSS', toneFeel: '브라이트/클린', colorFamily: 'Blue/Green', priceKrw: 1500000, likes: 1 };
const lp = { id: 'l', brand: 'Gibson', model: 'LP', dataStatus: 'official', bodyShape: 'Les Paul', pickupConfig: 'HH', toneFeel: '따뜻함/서스테인', colorFamily: 'Sunburst', priceKrw: 3000000, likes: 5 };

console.log('recommend.js');

test('질문은 6~10개이고 모든 질문에 선택지가 있다', () => {
  assert.ok(Rec.QUESTIONS.length >= 6 && Rec.QUESTIONS.length <= 10);
  Rec.QUESTIONS.forEach((q) => { assert.ok(q.title && q.options.length >= 2); });
  const ids = Rec.QUESTIONS.map((q) => q.id);
  ['experience', 'style', 'sound', 'pickup', 'color', 'budget'].forEach((id) => assert.ok(ids.includes(id), id));
});

test('픽업 표기를 정규화한다', () => {
  assert.strictEqual(Rec.canonPickup('P-90'), 'P90');
  assert.strictEqual(Rec.canonPickup('P90 x2'), 'P90');
  assert.strictEqual(Rec.canonPickup('HH (FilterTron)'), 'HH');
  assert.strictEqual(Rec.canonPickup('Acoustic'), '');
  assert.strictEqual(Rec.canonPickup('정보 없음'), '');
});

test('취향이 일치하는 기타가 더 높은 점수를 받는다', () => {
  const a = { body: 'Stratocaster', sound: '브라이트/클린', pickup: 'SSS', color: 'Blue/Green' };
  assert.ok(Rec.scoreGuitar(strat, a).score > Rec.scoreGuitar(lp, a).score);
  assert.ok(Rec.scoreGuitar(strat, a).reasons.includes('바디 쉐입'));
});

test('점수는 0~99 범위이고 상관없음만 고르면 중립이다', () => {
  const r = Rec.scoreGuitar(strat, { body: Rec.ANY, sound: Rec.ANY, pickup: Rec.ANY, color: Rec.ANY });
  assert.strictEqual(r.score, 50);
  const full = Rec.scoreGuitar(strat, { body: 'Stratocaster', sound: '브라이트/클린', pickup: 'SSS', color: 'Blue/Green', budget: 'b100_200', style: 'funk' });
  assert.ok(full.score >= 90 && full.score <= 99, String(full.score));
});

test('예산은 원화 가격이 있는 모델에만 적용되고 환산하지 않는다', () => {
  const usdOnly = Object.assign({}, strat, { priceKrw: 0, priceUsd: 1999 });
  const withBudget = Rec.scoreGuitar(usdOnly, { budget: 'lt50' });
  assert.strictEqual(withBudget.possible, 0);
  assert.ok(!withBudget.cautions.length);
  const over = Rec.scoreGuitar(lp, { budget: 'lt50' });
  assert.ok(over.cautions.includes('예산 초과'));
  assert.ok(Rec.scoreGuitar(strat, { budget: 'b100_200' }).reasons.includes('예산 범위'));
});

test('카탈로그 색인·어쿠스틱·부품교체 모델은 추천 대상에서 제외된다', () => {
  assert.ok(!Rec.isEligible({ dataStatus: 'catalog', bodyShape: 'Stratocaster' }));
  assert.ok(!Rec.isEligible({ dataStatus: 'official', bodyShape: 'Dreadnought', pickupConfig: 'Acoustic' }));
  assert.ok(!Rec.isEligible(Object.assign({}, strat, { partsReplaced: true })));
  assert.ok(Rec.isEligible(strat));
});

test('recommend 는 결정적이며 브랜드당 최대 2개로 다양성을 지킨다', () => {
  const pool = [1, 2, 3, 4].map((i) => Object.assign({}, strat, { id: 'f' + i, brand: 'Fender', likes: 10 - i }))
    .concat([Object.assign({}, lp, { id: 'g1' })]);
  const a = { body: 'Stratocaster', sound: '브라이트/클린', pickup: 'SSS' };
  const r1 = Rec.recommend(pool, a, { limit: 3 });
  const r2 = Rec.recommend(pool.slice().reverse(), a, { limit: 3 });
  assert.deepStrictEqual(r1.map((x) => x.guitar.id), r2.map((x) => x.guitar.id));
  assert.strictEqual(r1.filter((x) => x.guitar.brand === 'Fender').length, 2);
  assert.strictEqual(r1.length, 3);
});

test('레거시 pref 변환이 기존 탐색 정렬 필드를 채운다', () => {
  const p = Rec.toLegacyPref({ experience: 'pro', body: 'SG', sound: Rec.ANY, pickup: 'HH', color: Rec.ANY });
  assert.strictEqual(p.purpose, 'upgrade');
  assert.strictEqual(p.bodyShape, 'SG');
  assert.strictEqual(p.tone, '');
  assert.ok(p.quiz);
});

test('실제 카탈로그(guitars.json)에서 3개 추천을 반환하고 선택지가 데이터 어휘와 일치한다', () => {
  const file = path.join(__dirname, '..', 'backend', 'data', 'guitars.json');
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(raw) ? raw : raw.guitars;
  const a = { experience: 'beginner', style: 'rock', sound: '올라운드/밸런스', pickup: 'HSS', body: 'Stratocaster', color: 'Black', size: 'standard', budget: 'b100_200' };
  const r = Rec.recommend(list, a, { limit: 3 });
  assert.strictEqual(r.length, 3);
  r.forEach((x) => assert.ok(x.score >= 0 && x.score <= 99));
  const tones = new Set(list.map((g) => g.toneFeel));
  Rec.QUESTIONS.find((q) => q.id === 'sound').options.forEach((o) => assert.ok(tones.has(o.value), o.value));
});

console.log(passed + ' passed' + (process.exitCode ? ', some FAILED' : ''));
