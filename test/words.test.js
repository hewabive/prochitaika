import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WORDS, MAX_LENGTH, pickWords } from '../public/js/words.js';

const VOWELS = /[аеёиоуыэюя]/g;
const KINDS = ['open', 'closed', 'cluster'];
const LENGTHS = Array.from({ length: MAX_LENGTH }, (_, i) => i + 1);

const texts = (filter) => pickWords({ lengths: LENGTHS, kinds: KINDS, skip: [], ...filter }).map((word) => word.text);

test('в каждом слоге ровно одна гласная', () => {
  for (const word of WORDS) {
    for (const syllable of word.syllables) {
      const vowels = syllable.match(VOWELS) ?? [];
      assert.equal(vowels.length, 1, `«${word.syllables.join('-')}», слог «${syllable}»`);
    }
  }
});

test('у каждого слова есть картинка и только русские буквы', () => {
  for (const word of WORDS) {
    assert.match(word.text, /^[а-яё]+$/, `«${word.text}»`);
    assert.ok(word.emoji, `нет картинки у «${word.text}»`);
  }
});

test('у разных слов разные картинки', () => {
  const seen = new Map();
  for (const word of WORDS) {
    assert.ok(!seen.has(word.emoji), `${word.emoji} у слов «${seen.get(word.emoji)}» и «${word.text}»`);
    seen.set(word.emoji, word.text);
  }
});

test('слова не повторяются', () => {
  const seen = new Set();
  for (const word of WORDS) {
    assert.ok(!seen.has(word.text), `слово «${word.text}» встречается дважды`);
    seen.add(word.text);
  }
});

test('настройки отбирают слова по длине, строению и буквам', () => {
  assert.equal(texts({}).length, WORDS.length);
  assert.ok(texts({ lengths: [1] }).includes('кот'));
  assert.ok(!texts({ lengths: [1] }).includes('мама'));
  assert.ok(texts({ lengths: [MAX_LENGTH] }).includes('мороженое'), 'пять слогов попадают в «4+»');
  assert.ok(texts({ kinds: ['open'] }).includes('собака'));
  assert.ok(!texts({ kinds: ['open', 'closed'] }).includes('кошка'));
  assert.ok(texts({ skip: ['р', 'ш'] }).every((text) => !/[рш]/.test(text)));
  assert.deepEqual(texts({ lengths: [] }), []);
});

test('каждого вида слов хватает хотя бы на десяток', () => {
  for (const kind of KINDS) assert.ok(texts({ kinds: [kind] }).length >= 10, kind);
});
