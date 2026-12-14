import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_WORDS,
  estimateCompletion,
  matchesSpelling,
  parseWordImport,
  pickRandomWord,
  wrongWordKey
} from "./logic.mjs";

test("random selection excludes mastered, skipped, and current words", () => {
  const words = [{ id: "one" }, { id: "two" }, { id: "three" }];
  assert.deepEqual(
    pickRandomWord(words, ["one"], ["two"], "", () => 0),
    { id: "three" }
  );
  assert.equal(pickRandomWord(words, ["one", "two"], ["three"]), null);
});

test("a study round cannot select a word twice after it is skipped", () => {
  const words = [{ id: "one" }, { id: "two" }, { id: "three" }];
  const skipped = [];
  let current = "";
  const selected = [];
  while (true) {
    const word = pickRandomWord(words, [], skipped, current, () => 0);
    if (!word) break;
    selected.push(word.id);
    skipped.push(word.id);
    current = word.id;
  }
  assert.equal(new Set(selected).size, words.length);
});

test("spelling comparison ignores letter case and surrounding whitespace", () => {
  assert.equal(matchesSpelling("  Abandon ", "abandon"), true);
  assert.equal(matchesSpelling("abandons", "abandon"), false);
});

test("CSV import reads headers and quoted fields and drops duplicate words", () => {
  const words = parseWordImport(
    'word,meaning,phonetic,example\napple,"苹果, 水果",/ˈæpəl/,"I ate an apple."\nAPPLE,苹果',
    "words.csv"
  );
  assert.deepEqual(words, [{
    id: "apple",
    word: "apple",
    meaning: "苹果, 水果",
    phonetic: "/ˈæpəl/",
    example: "I ate an apple."
  }]);
});

test("plain text and JSON imports create stable word IDs", () => {
  assert.deepEqual(
    parseWordImport("Hello\nworld", "words.txt").map(({ id }) => id),
    ["hello", "world"]
  );
  assert.equal(parseWordImport('[{"word":"Apple","meaning":"苹果"}]', "words.json")[0].id, "apple");
});

test("formatted textbook TXT handles wrapped glosses, POS labels, and repeated senses", () => {
  const words = parseWordImport(
    "\uFEFFabate v．减轻，减退；\r\n废除\r\naccessory n．附件 a．附\r\n属的\r\nclip v．夹住 n．回形针\r\nclip v．修剪\r\nBCG 卡介苗\r\ndynamical=dynamic\r\nclamo(u)r v．n．吵闹，叫喊",
    "博士英语B上.txt"
  );
  assert.deepEqual(words.map(({ word }) => word), ["abate", "accessory", "clip", "BCG", "dynamical", "clamo(u)r"]);
  assert.equal(words[0].meaning, "减轻，减退；废除");
  assert.equal(words[1].meaning, "附件；附属的");
  assert.equal(words[2].meaning, "夹住；回形针；修剪");
  assert.equal(words[3].meaning, "卡介苗");
  assert.equal(words[4].meaning, "dynamic");
  assert.equal(words[5].meaning, "吵闹，叫喊");
});

test("wrong-word entries remain unique when separate books contain the same word", () => {
  assert.notEqual(wrongWordKey("book-a", "apple"), wrongWordKey("book-b", "apple"));
  assert.equal(wrongWordKey("book-a", "apple"), wrongWordKey("book-a", "apple"));
});

test("estimated finish uses historical pace when available and goal otherwise", () => {
  assert.deepEqual(
    estimateCompletion(45, 20, { "2026-12-10": 10, "2026-12-11": 20 }, "2026-12-12"),
    { days: 3, source: "history" }
  );
  assert.deepEqual(
    estimateCompletion(41, 20, {}, "2026-12-12"),
    { days: 3, source: "goal" }
  );
  assert.deepEqual(estimateCompletion(0, 20, {}, "2026-12-12"), { days: 0, source: "complete" });
});

test("starter vocabulary has unique stable IDs", () => {
  const ids = DEFAULT_WORDS.map(({ id }) => id);
  assert.equal(ids.length, new Set(ids).size);
});
