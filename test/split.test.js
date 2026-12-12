import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fusions, hasVowel, forSpeech, wordKind } from '../public/js/split.js';
import { WORDS } from '../public/js/words.js';

test('делит слово на слияния и отдельные буквы', () => {
  assert.deepEqual(fusions('кошка'), ['ко', 'ш', 'ка']);
  assert.deepEqual(fusions('машина'), ['ма', 'ши', 'на']);
  assert.deepEqual(fusions('кот'), ['ко', 'т']);
  assert.deepEqual(fusions('звезда'), ['з', 'ве', 'з', 'да']);
  assert.deepEqual(fusions('поезд'), ['по', 'е', 'з', 'д']);
  assert.deepEqual(fusions('уши'), ['у', 'ши']);
  assert.deepEqual(fusions('ёж'), ['ё', 'ж']);
  assert.deepEqual(fusions('чайник'), ['ча', 'й', 'ни', 'к']);
});

test('мягкий знак остаётся со своей согласной', () => {
  assert.deepEqual(fusions('морковь'), ['мо', 'р', 'ко', 'вь']);
  assert.deepEqual(fusions('компьютер'), ['ко', 'м', 'пью', 'те', 'р']);
});

test('любое слово из словаря делится без потерь', () => {
  for (const word of WORDS) {
    const parts = fusions(word.text);
    assert.equal(parts.join(''), word.text);
    for (const part of parts) {
      assert.ok(part.length <= 3, `«${word.text}»: слишком длинная часть «${part}»`);
      if (part.length > 1 && !/^[^аеёиоуыэюя][ьъ]$/.test(part)) {
        assert.ok(hasVowel(part), `«${word.text}»: часть «${part}» без гласной`);
      }
    }
  }
});

test('определяет строение слова', () => {
  for (const word of ['мама', 'уши', 'собака', 'мороженое']) assert.equal(wordKind(word), 'open', word);
  for (const word of ['кот', 'ёж', 'паук', 'лошадь', 'самолёт']) assert.equal(wordKind(word), 'closed', word);
  for (const word of ['кошка', 'слон', 'торт', 'поезд', 'морковь', 'книга']) assert.equal(wordKind(word), 'cluster', word);
});

test('слоги для озвучки: ударение на гласную, особые написания для трудных слогов', () => {
  assert.equal(forSpeech('со'), 'со\u0301');
  assert.equal(forSpeech('по'), 'по\u0301');
  assert.equal(forSpeech('кош'), 'ко\u0301ш');
  assert.equal(forSpeech('пью'), 'пью\u0301');
  assert.equal(forSpeech('у'), 'у\u0301');
  assert.equal(forSpeech('ё'), 'ё');
  assert.equal(forSpeech('ш'), 'ш');
  assert.equal(forSpeech('ко'), 'к\u00F3');
  assert.equal(forSpeech('до'), 'доо');
  assert.equal(forSpeech('мя'), 'мьа\u0301');
  assert.equal(forSpeech('бе'), 'бьэ\u0301');
  assert.equal(forSpeech('зе'), 'зее');
});
