import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateBatch } from './validate-batch.mjs';
import { dailyDateOf, moduleOf, nameOf, stampDailySource } from '../src/aiPractice/practiceModules.js';

const fixture = fileURLToPath(new URL('../docs/ai-quiz-spec/examples/sample-fullratio5/', import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(fixture, name), 'utf8'));
const sample = read('manifest.json');
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;

// Even a taxonomy fallback in a failing test must never inspect the learner's database.
process.env.EXAM_DB = ':memory:';

function batch(t, edit) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'fullratio5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(fixture, dir, { recursive: true });
  const m = read('manifest.json'), qs = read('questions.json'), materials = read('materials.json');
  edit({ dir, m, qs, materials });
  for (const [name, obj] of Object.entries({ manifest: m, questions: qs, materials })) {
    fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(obj));
  }
  return dir;
}

function passes(dir) {
  const { rep } = validateBatch(dir);
  assert.deepEqual(rep.errors, []);
  return rep;
}

function fails(dir, expected) {
  const { rep } = validateBatch(dir);
  assert.equal(rep.ok, false);
  assert.match(rep.errors.map(e => e.msg).join('\n'), expected);
}

test('documented sample passes without style marker, reference IDs or receipt', () => {
  assert.deepEqual(passes(fixture).warnings, []);
});

test('manifest fixes the date, source, kind, module, count and slot order', t => {
  const dir = batch(t, ({ m }) => {
    m.batch_id = 'ai-fullratio5-20260230-x-01';
    m.module = '图形题目';
    m.kind = 'manual';
    m.generation.batch_constraints = { question_count: 4, full_ratio_slots: [1, 2, 4, 3, 5] };
  });
  const { rep } = validateBatch(dir);
  for (const key of ['batch_id', 'module', 'kind', 'question_count', 'full_ratio_slots']) {
    assert.ok(rep.errors.some(e => e.msg.includes(key)), key);
  }
  fails(batch(t, ({ m }) => { m.source = '其他'; }), /source/);
});

test('optional module, empty contexts, inline material, combined sheet and technology', t => {
  passes(batch(t, ({ m, qs, materials }) => {
    delete m.module;
    m.generation.generation_contexts = [];
    delete qs[0].sub_category;
    qs[2].options = [...'ABCD'].map(key => ({ key, text: key }));
    qs[3].subject = '科技';
    qs[3].tags = ['判断推理-科学推理-科学推理-科技'];
    qs[4].stem = materials.pop().content + qs[4].stem;
    delete qs[4].material_id;
  }));
});

for (const [name, edit, expected] of [
  ['missing question', qs => qs.pop(), /恰好 5/],
  ['out of order', qs => qs.reverse(), /第 1 题 category/],
  ['unrelated verbal focus', qs => { qs[0].tags = ['言语理解与表达-语句表达-语句排序题']; }, /言语主标签/],
  ['verbal with formula', qs => { qs[0].stem = '$x+1$'; }, /纯文字/],
  ['wrong math slot', qs => { qs[1].sub_category = '数字推理'; }, /数学运算/],
  ['wrong figure slot', qs => { qs[2].sub_category = '逻辑判断'; }, /图形推理/],
  ['invalid subject', qs => { qs[3].subject = '天文'; }, /subject/],
  ['wrong material slot', qs => { qs[0].material_id = qs[4].material_id; }, /第 5 题可引用/],
  ['unexpected image', qs => { qs[1].options[1].images = ['images/a.svg']; }, /只允许文字/],
  ['figure with no stem', qs => { delete qs[2].stem_images; }, /stem_images/],
  ['science with no diagram', qs => { delete qs[3].stem_images; }, /stem_images/],
  ['only three illustrated choices', qs => { qs[2].options[1] = { key: 'B', text: 'B' }; }, /四个选项/],
  ['wrong ID', qs => { qs[4].external_id += 'x'; }, /external_id/],
  ['judge', qs => { qs[3].question_type = 'judge'; }, /single/],
  ['fifth option', qs => qs[0].options.push({ key: 'E', text: 'E' }), /四个不同/],
  ['duplicate key', qs => { qs[1].options[3].key = 'C'; }, /四个不同/],
  ['duplicate content', qs => { qs[1].options[2].text = ' 6'; }, /选项内容重复/],
  ['two keys', qs => { qs[0].answer = 'AC'; }, /单个字母/],
  ['no Chinese explanation', qs => { qs[0].explanation = 'C'; }, /中文/],
]) {
  test(name, t => fails(batch(t, ({ qs }) => edit(qs)), expected));
}

test('all SVG entry points reject scripts, handlers, external URLs, DTDs and malformed XML', t => {
  const dir = batch(t, ({ dir, materials, qs }) => {
    const attacks = {
      'a.svg': svg('<script/>'),
      'b.svg': svg('<g onLoad = "x()"/>'),
      'c.svg': svg('<image href="https://example.org/x"/>'),
      'd.svg': svg('<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="java&#115;cript:x"/>'),
      'sequence.svg': '<!DOCTYPE svg>' + svg(''),
      'lever.svg': '<svg>',
      'table.svg': svg('<foreignObject/>'),
      'hint.svg': svg('<rect fill="url(https://example.org/x)"/>'),
    };
    for (const [name, content] of Object.entries(attacks)) fs.writeFileSync(path.join(dir, 'images', name), content);
    materials[0].images = ['images/table.svg'];
    qs[3].explanation_images = ['images/hint.svg'];
  });
  const { rep } = validateBatch(dir);
  assert.equal(rep.errors.filter(e => e.msg.includes('SVG 非法')).length, 8);
});

test('SVG size warnings and hard limit, missing file and raster-only science', t => {
  const dir = batch(t, ({ dir }) => {
    fs.writeFileSync(path.join(dir, 'images/lever.svg'), svg(' '.repeat(512001)));
  });
  assert.match(passes(dir).warnings[0].msg, /500KB/);
  fs.writeFileSync(path.join(dir, 'images/lever.svg'), svg(' '.repeat(2097152)));
  fails(dir, /2MB/);
  fs.unlinkSync(path.join(dir, 'images/lever.svg'));
  fails(dir, /不存在/);
  fails(batch(t, ({ dir, qs }) => {
    fs.writeFileSync(path.join(dir, 'images/lever.png'), '');
    qs[3].stem_images = ['images/lever.png'];
  }), /须为 .svg/);
});

test('spatial diagram must exactly match the replayed CLI output', t => {
  const dir = batch(t, ({ dir, qs }) => {
    const cell = { x: 0, y: 0, z: 0 };
    const models = {
      project: { blocks: [{ ...cell, partId: 'A', color: '#000000' }] },
      section: { solid: { type: 'cube', size: 2 }, plane: { normal: [1, 1, 1] } },
      assembly: { target: [cell], pieces: [{ id: 'A', voxels: [cell] }] },
      unfold: { netId: '3-3-a' },
    };
    const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
    const spatial = Object.entries(models).map(([command, model]) => {
      const input = command + '.json';
      fs.writeFileSync(path.join(dir, input), JSON.stringify(model));
      const result = spawnSync(process.execPath, [cli, command, '--input', input, '--out-dir', 'images'], { cwd: dir });
      assert.equal(result.status, 0, result.stderr.toString());
      return { command, input };
    });
    Object.assign(qs[2], {
      tags: ['判断推理-图形推理-空间类'], spatial,
      stem_images: ['images/section.exam.svg', 'images/front.color.svg', 'images/net.exam.svg', 'images/target.exam.svg'],
      options: qs[1].options,
    });
  });
  passes(dir);
  fs.appendFileSync(path.join(dir, 'images/section.exam.svg'), '<!-- edit -->');
  fails(dir, /spatial-kernel 输出不符/);
  fails(batch(t, ({ qs }) => { qs[2].tags = ['判断推理-图形推理-空间类']; }), /内核输入/);
});

test('ordinary AI text batches retain their own constraints and source stamping', t => {
  const legacy = ({ m, qs, materials }) => {
    Object.assign(m, { batch_id: 'daily-20261217-shuliang-x', module: '数量关系', generation: { style_marker: 'legacy' } });
    qs.splice(0, qs.length, qs[1]);
    materials.length = 0;
    delete qs[0].explanation;
    delete qs[0].question_type;
    assert.equal(stampDailySource(m, qs, materials), '广东省考行测-数量关系-20261217');
    assert.equal(qs[0].source, m.source);
  };
  passes(batch(t, legacy));
  fails(batch(t, args => { legacy(args); delete args.m.generation.style_marker; }), /style_marker/);
});

test('mixed sets remain identifiable on both home tabs even with a figure-like slug', () => {
  const row = { batch_id: 'ai-fullratio5-20261217-tuxing-02', category: '资料分析', module: '资料分析', source: sample.source };
  assert.equal(moduleOf(row), '混合');
  assert.equal(moduleOf({ ...row, question_type: 'single', category: '科学推理' }), '科学推理');
  assert.equal(dailyDateOf(row), '2026-12-17');
  assert.equal(nameOf(row), sample.source + ' · tuxing-02');
  assert.equal(stampDailySource(row, [], []), '');
  assert.equal(moduleOf({ batch_id: 'daily-20261217-tuxing-x' }), '图形题目');
});
