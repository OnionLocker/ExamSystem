import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import { IDIOM_GROUPS, GROUP_WORDS, CURATED_WORDS } from '../src/studyBoost/idiomGroups.js';
import { emptyLearning, learningState, recordAnswer, groupQuestion, groupProgress, mergeLegacyStats } from '../src/studyBoost/idiomLearning.js';
import { validatePack, validateEntry } from '../src/studyBoost/vocabSchema.js';
const foundation = JSON.parse(readFileSync(new URL('../src/studyBoost/vocab-packs/word-foundation.json', import.meta.url)));
assert(validatePack(foundation).ok);
assert(!validatePack({ ...foundation, groups: [{ ...foundation.groups[0], members: ['不存在', '诉说'] }] }).ok);
assert(!validatePack({ ...foundation, groups: [{ ...foundation.groups[0], quiz: { stem: '没有空格', answer: '诉说' } }] }).ok);
assert(!validatePack({ ...foundation, groups: [{ ...foundation.groups[0], quiz: { stem: '这里____那里____', answer: foundation.groups[0].members[0], reason: '双空不能用单选作答。' } }] }).ok);
assert.equal(foundation.entries.length, 220);
assert.equal(foundation.groups.length, 76);
assert.equal(foundation.entries.filter(e => e.id.startsWith('words-expansion-20260928:')).length, 132);
assert(!foundation.groups.some(g => g.id === 'vocab-expand-visit'));
assert(validateEntry({ id: 'bad', word: '测试', explanation: '测试', wordType: '__proto__' }).length);
assert(validateEntry({ id: 'bad', word: '测试', explanation: '测试', publicSources: [{ title: 'bad', url: 'javascript:alert(1)' }] }).length);
assert(validateEntry({ id: 'bad', word: '测试', explanation: '测试', quizKinds: ['unknown'] }).length);

const words = new Map(GROUP_WORDS.map(w => [w.word, w]));
const lookup = word => words.get(word);
assert.equal(new Set(IDIOM_GROUPS.map(g => g.id)).size, IDIOM_GROUPS.length);
for (const group of IDIOM_GROUPS) {
  const variants = [group.quiz, ...(group.quizzes || [])];
  assert(variants.length >= 2, `${group.id}: missing review variant`);
  assert.equal(new Set(variants.map(q => q.stem)).size, variants.length);
  const ids = new Set();
  for (let i = 0; i < variants.length; i++) {
    const v = variants[i];
    const q = groupQuestion(group, lookup, () => (i + .1) / variants.length);
    ids.add(q.id);
    assert.equal(q.stem, v.stem);
    assert.equal(q.answer, v.answer);
    assert(q.stem.includes('____') && !q.stem.includes(q.answer), `${group.id}: leaked answer`);
    assert(q.options.length >= 2 && q.options.length <= 4);
    assert.equal(new Set(q.options.map(o => o.text)).size, q.options.length);
    assert.equal(q.options.filter(o => o.correct).length, 1);
    assert.equal(q.target.word, q.answer);
    assert.notEqual(groupQuestion(group, lookup, () => 0, q.id).id, q.id);
  }
  assert.equal(ids.size, variants.length);
  const q = groupQuestion(group, lookup, () => 0);
  assert.equal(q.options.length, (group.quiz.options || group.members).length, group.id);
  assert.equal(new Set(q.options.map(o => o.text)).size, q.options.length, group.id);
  assert.equal(q.options.filter(o => o.correct).length, 1, group.id);
  assert.equal(q.target.word, q.answer);
  assert(q.stem.includes('____') && !q.stem.includes(q.answer), group.id);
  for (const member of group.members) assert(member.every(Boolean));
  const initial = emptyLearning();
  const wrong = q.options.find(o => !o.correct).text;
  const missed = recordAnswer(initial, q, wrong, '2026-09-24T10:00:00Z');
  const corrected = recordAnswer(missed, q, q.answer, '2026-09-24T10:01:00Z');
  assert.equal(corrected.answers[q.id].right, 1);
  assert.equal(corrected.answers[q.id].wrong, 1);
  assert.equal(corrected.answers[q.id].lastCorrect, true);
  assert.deepEqual(initial.answers, {});
}
const q = groupQuestion(IDIOM_GROUPS[0], lookup, () => 0);
assert.notDeepEqual(q.options.map(o => o.text), IDIOM_GROUPS[0].members.map(m => m[0]));
const aliases = [{ id: 'new', word: '有的放矢', legacyIds: ['new', 7, 'old'] }];
assert.deepEqual(learningState(null, [7], aliases).learned, ['有的放矢']);
const saved = { new: { right: 1, wrong: 0, streak: 1 }, 7: { right: 2, wrong: 1, streak: 2 }, unrelated: { right: 4 } };
const merged = mergeLegacyStats(saved, aliases);
assert.deepEqual(merged.new, { right: 3, wrong: 1, streak: 0 });
assert(!merged[7]);
assert.deepEqual(merged.unrelated, saved.unrelated);
assert.deepEqual(mergeLegacyStats(merged, aliases), merged); // no double-counting on reload
assert.deepEqual(saved[7], { right: 2, wrong: 1, streak: 2 });
const evidence = JSON.parse(readFileSync(new URL('../src/studyBoost/idiomEvidence.json', import.meta.url)));
assert.deepEqual(evidence.gdCoverage.missing, []);
assert.equal(evidence.gdCoverage.included, evidence.gdCoverage.candidates);
const curated = new Set(CURATED_WORDS.map(w => w.word));
for (const [word, records] of Object.entries(evidence.words)) {
  if (records.some(r => r.region === '广东')) assert(curated.has(word), `Guangdong word not curated: ${word}`);
}
assert(evidence.words['失之毫厘，谬以千里'].some(r => r.year === 2025));
assert(!evidence.words['失之毫厘']?.some(r => r.year === 2025 && r.region === '广东'));
const historic = { answers: { 'group:steps': { right: 3, wrong: 1 }, 'group:steps:1': { right: 1, wrong: 2, groupId: 'steps' }, 'group:other': { right: 10, wrong: 0 } } };
assert.deepEqual(groupProgress(historic, 'steps'), { right: 4, wrong: 3 });
for (const records of Object.values(evidence.words)) {
  assert.equal(new Set(records.map(r => `${r.paper}:${r.number}`)).size, records.length);
  assert(records.every(r => r.paper && Number.isInteger(r.number) && Number.isInteger(r.year)));
}
const server = await createServer({ configFile: false, server: { middlewareMode: true } });
try {
  const { ALL_WORDS, lookupWord, buildQuestion, buildQuestionOfKind, QUESTION_KINDS, PACK_DIAGNOSTICS, searchWords, normalizeWordSearch, shuffle } = await server.ssrLoadModule('/src/studyBoost/vocabQuiz.js');
  assert.deepEqual(PACK_DIAGNOSTICS.errors, []);
  assert.equal(new Set(ALL_WORDS.map(w => w.word)).size, ALL_WORDS.length);
  assert.equal(new Set(ALL_WORDS.map(w => w.id)).size, ALL_WORDS.length);
  const handout = JSON.parse(readFileSync(new URL('../src/studyBoost/idiomHandout.json', import.meta.url)));
  assert.equal(handout.entries.length, 749);
  assert.equal(new Set(handout.entries.map(w => w.word)).size, 749);
  assert.deepEqual(Array.from(new Set(handout.entries.map(w => w.page))), Array.from({ length: 22 }, (_, i) => i + 1));
  for (const entry of handout.entries) {
    assert(entry.word.length >= 4 && entry.explanation.trim() && !/[⊥∪◇�]/.test(entry.explanation));
    assert(entry.sourceCount > 0);
    assert.equal(lookupWord(entry.word)?.handoutPage, entry.page, `${entry.word}: missing PDF entry`);
  }
  for (const word of ['天有不测风云', '远水解不了近渴', '知人知面不知心', '高屋建瓴']) assert(lookupWord(word), word);
  const finalCurated = new Map(CURATED_WORDS.map(word => [word.word, word]));
  for (const word of finalCurated.values()) assert.equal(lookupWord(word.word).explanation, word.explanation, 'preserve curated definitions');
  assert(searchWords('高屋建瓴').some(w => w.word === '高屋建瓴'));
  assert.deepEqual(searchWords(' 高屋见甄 '), searchWords('高屋建瓴'));
  assert.equal(normalizeWordSearch('__proto__'), '__proto__');
  assert.equal(lookupWord('高屋见甄'), null, 'typo is not a vocabulary entry');
  const baseWords = JSON.parse(readFileSync(new URL('../src/studyBoost/words_data_clean.json', import.meta.url)));
  for (const entry of foundation.entries) {
    const previous = baseWords.find(w => w.word === entry.word && w.usable !== false);
    if (previous) assert.equal(lookupWord(entry.word).id, previous.id, `${entry.word}: preserve existing history identity`);
  }
  assert.equal(lookupWord('有的放矢').wordType, 'idiom');
  for (const entry of foundation.entries) {
    const loaded = lookupWord(entry.word);
    assert.equal(loaded.wordType, entry.wordType);
    assert.equal(loaded.explanation, entry.explanation);
    assert(loaded.collocations.length && loaded.exampleSource === '原创例句');
    assert.deepEqual(loaded.quizKinds, ['meaning', 'reverse']);
    assert.equal(buildQuestionOfKind(loaded, QUESTION_KINDS.find(k => k.id === 'example'), ALL_WORDS), null, 'do not automatically turn overlapping synonyms into context options');
  }
  assert.equal(lookupWord('规律性').wordType, 'word', 'real words are not limited to two characters');
  assert.equal(lookupWord('提高效率').wordType, 'collocation', 'four characters do not imply an idiom');
  assert(lookupWord('诉说').references.some(r => r.region === '广东' && r.year === 2024 && r.number === 16));
  assert(lookupWord('规律性').references.some(r => r.region === '广东' && r.year === 2025 && r.number === 16));
  assert.equal(lookupWord('提高效率').references.length, 0, 'editorial collocations do not acquire fabricated exam sources');
  const original = IDIOM_GROUPS.map(g => g.id);
  const shuffled = shuffle(original, () => 0);
  assert.equal(new Set(shuffled).size, original.length);
  assert.notDeepEqual(shuffled, original);
  assert.deepEqual(original, IDIOM_GROUPS.map(g => g.id), 'shuffle does not mutate the pool');
  assert.notDeepEqual(shuffled, shuffle(original, () => .999));
  assert.deepEqual(shuffle([]), []);
  assert.deepEqual(shuffle(['only']), ['only']);
  for (const word of ALL_WORDS.filter(w => w.curated)) {
    assert(buildQuestion(word, ['reverse'], ALL_WORDS, () => .37), `${word.word}: single-word practice unavailable`);
  }
  for (const group of IDIOM_GROUPS) {
    for (let i = 0; i <= group.quizzes.length; i++) {
      const question = groupQuestion(group, lookupWord, () => (i + .1) / (group.quizzes.length + 1));
      assert(question.options.every(o => o.word.explanation), `${group.id}: missing distractor explanation`);
    }
  }
  for (const word of ALL_WORDS) for (const kind of QUESTION_KINDS) {
    const question = buildQuestionOfKind(word, kind, ALL_WORDS, () => 0.37);
    if (!question) continue;
    assert.equal(question.options.filter(o => o.correct).length, 1);
    assert.equal(new Set(question.options.map(o => o.text)).size, 4);
    if (['example', 'cloze'].includes(kind.id)) assert(question.prompt.includes('____'), `${word.word}: no blank`);
  }
  console.log(`${IDIOM_GROUPS.length} groups / ${curated.size} curated / ${ALL_WORDS.length} total words: questions, shuffling, history migration and sources passed.`);
} finally { await server.close(); }
