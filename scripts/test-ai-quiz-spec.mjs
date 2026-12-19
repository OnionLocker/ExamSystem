import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { isFullRatio5, isHeliumBatch } from './full-ratio-5.mjs';
import { validateLogicStyle } from './luoji-5.mjs';
import { validateSequenceReference } from './shutui-5.mjs';
import { validateMathQuestion, validateMathReference } from './shuliang-5.mjs';
import { validateYanyu5Batch, validateYanyu5Question, validateYanyu5Reference, yanyuSubtype } from './yanyu-5.mjs';
import { validateZiliao5Batch, validateZiliao5Question, validateZiliao5Reference } from './ziliao-5.mjs';
import { isBlindSolveBatch, validateBatch } from './validate-batch.mjs';
import { dailyDateOf, moduleOf, nameOf, stampDailySource } from '../src/aiPractice/practiceModules.js';
import { FENBI_MODULES } from '../src/knowledge/fenbiTree.js';

const fixture = fileURLToPath(new URL('../docs/ai-quiz-spec/examples/sample-fullratio5/', import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(fixture, name), 'utf8'));
const sample = read('manifest.json');
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${body}</svg>`;

// Even a taxonomy fallback in a failing test must never inspect the learner's database.
process.env.EXAM_DB = ':memory:';

function batch(t, edit, manifest = 'manifest.json') {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'ai-quiz-spec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(fixture, dir, { recursive: true });
  const m = read(manifest), qs = read('questions.json'), materials = read('materials.json');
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

test('monochrome SVG accepts neutral paints, alpha, inheritance and local pattern references', t => {
  passes(batch(t, ({ dir }) => {
    const paints = [
      '#000', '#fff', '#666', '#AAA8', '#f5f5f5', '#333333cc', 'rgb(128,128,128)',
      'rgba(40, 40, 40, .6)', 'rgb(50% 50% 50% / 80%)', 'hsl(0,0%,50%)', 'hsla(240deg 0% 25% / .4)',
      'black', 'white', 'gray', 'grey', 'silver', 'darkgray', 'darkgrey', 'dimgray', 'dimgrey',
      'lightgray', 'lightgrey', 'gainsboro', 'whitesmoke', 'none', 'transparent', 'currentColor', 'inherit',
    ];
    fs.writeFileSync(path.join(dir, 'images/lever.svg'), svg(`
      <defs><pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse">
        <path d="M0 4L4 0" stroke="#333"/>
      </pattern></defs>
      <rect fill="url(#hatch)" style="stroke-width:2; stroke: #999 !important; color: black"/>
      <text style="text-shadow: 0 1px 2px rgba(0,0,0,.2)">A</text>
      ${paints.map(paint => `<circle fill="${paint}"/>`).join('')}
      <text>red #dc2626</text><!-- fill="blue" -->`));
  }));
});

test('monochrome gate reports the file and offending paint across attributes, styles and unused SVGs', t => {
  const cases = [
    ['a.svg', 'fill', '#dc2626'], ['b.svg', 'stroke', '#2563eb'], ['c.svg', 'stop-color', '#f00'],
    ['d.svg', 'color', '#FaA0'], ['sequence.svg', 'flood-color', '#12345600'],
    ['lever.svg', 'lighting-color', 'rgb(128,127,128)'], ['table.svg', 'fill', 'rgba(0, 0, 255, 0)'],
    ['hint.svg', 'stroke', 'hsl(210,80%,50%)'], ['unused.svg', 'fill', 'hsla(90 1% 50% / 0)'],
    ['red.svg', 'fill', 'red'], ['steel.svg', 'stroke', 'steelblue'],
    ['modern.svg', 'fill', 'rgb(50% 50% 0% / .5)'],
    ...['hwb', 'lab', 'lch', 'oklab', 'oklch', 'color'].map(fn =>
      [fn + '.svg', 'fill', fn === 'color' ? 'color(srgb 1 0 0)' : fn + '(50% 0 0)']),
  ];
  const files = cases.map(([name, attr, value]) => [name, `<path ${attr}="${value}"/>`, value]);
  files.push(
    ['inline.svg', '<path style="stroke:#0284c7"/>', '#0284c7'],
    ['block.svg', '<style>.a{fill:blue}</style>', 'blue'],
    ['cascade.svg', '<style><![CDATA[.a { fill: white; /* curve */ STROKE: Orange !important }]]></style>', 'Orange'],
    ['entity.svg', '<path style="fill: white; stroke:&#35;f00"/>', '#f00'],
    ['pattern.svg', '<defs><pattern id="hatch"><path fill="green"/></pattern></defs>', 'green'],
    ['fallback.svg', '<path fill="url(#hatch) yellow"/>', 'yellow'],
    ['shadow.svg', '<text style="text-shadow:0 0 2px purple">A</text>', 'purple'],
    ['filter.svg', '<path filter="drop-shadow(0 0 1px teal)"/>', 'teal'],
    ['gradient.svg', '<g style="background-image:linear-gradient(#fff,#0ff)"/>', '#0ff'],
  );
  const dir = batch(t, ({ dir, qs, materials }) => {
    materials[0].images = ['images/table.svg'];
    qs[3].explanation_images = ['images/hint.svg'];
    for (const [name, body] of files) fs.writeFileSync(path.join(dir, 'images', name), svg(body));
  });
  const { rep } = validateBatch(dir);
  for (const [name, , value] of files) {
    assert.ok(rep.errors.some(e => e.msg.includes('images/' + name) && e.msg.endsWith(value)), `${name}: ${value}`);
  }
});

test('SVG rejects Unicode subscripts and superscripts in text, tails and decoded character references', t => {
  const cases = [
    ['<text>R₁</text>', '₁'],
    ['<text><tspan>A₂</tspan></text>', '₂'],
    ['<text>m²</text>', '²'],
    ['<text>10³</text>', '³'],
    ['<text>H⁺</text>', '⁺'],
    ['<text><tspan>m</tspan>²</text>', '²'],
    ['<text><tspan>10<tspan/>³</tspan></text>', '³'],
    ['<text><textPath>R&#x2080;</textPath></text>', '₀'],
    ['<text>¹⁰⁻⁼⁽⁾₉&#x209F;</text>', '¹⁰⁻⁼⁽⁾₉\u209f'],
  ];
  const dir = batch(t, ({ dir }) => {
    for (const [i, [body]] of cases.entries()) {
      fs.writeFileSync(path.join(dir, 'images', `script-${i}.svg`), svg(body));
    }
  });
  const { rep } = validateBatch(dir);
  for (const [i, [, chars]] of cases.entries()) {
    const issue = rep.errors.find(e => e.msg.includes(`script-${i}.svg`));
    assert.match(issue?.msg, /Unicode 上下标.*<tspan dy="\.\.\." font-size="\.\.\.">/);
    for (const char of chars) assert.ok(issue.msg.includes(char), char);
  }
});

test('SVG text accepts positioned tspan digits and ignores non-rendered comments and IDs', t => {
  passes(batch(t, ({ dir }) => {
    fs.writeFileSync(path.join(dir, 'images/lever.svg'), svg(
      '<!-- R₁ --><text id="R₁">R<tspan dy="4" font-size="10">1</tspan></text>' +
      '<text>①②③④ A<tspan baseline-shift="sub" font-size="75%">2</tspan></text>'));
  }));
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

function render(dir, command, model, view, prefix = '') {
  const cli = fileURLToPath(new URL('./spatial-kernel.mjs', import.meta.url));
  const input = prefix + command + '.json';
  fs.writeFileSync(path.join(dir, input), JSON.stringify(model));
  const output = path.join(dir, 'render', prefix + command);
  const result = spawnSync(process.execPath, [cli, command, '--input', input, '--out-dir', output], { cwd: dir });
  assert.equal(result.status, 0, result.stderr.toString());
  const name = view + '.exam.svg';
  fs.copyFileSync(path.join(output, name), path.join(dir, 'images', prefix + name));
  return { command, input };
}

function sectionChoices(dir, q) {
  const planes = [
    { normal: [1, 1, 1], offset: 1 }, { normal: [1, 0, 1] },
    { normal: [1, 1, 2], offset: 0.55 }, { normal: [1, 1, 1] },
  ];
  q.options = [...'ABCD'].map((key, i) => {
    const model = { solid: { type: 'cube', size: 2 }, plane: planes[i] };
    q.spatial.push(render(dir, 'section', model, 'section', key + '-'));
    return { key, images: [`images/${key}-section.exam.svg`] };
  });
}

test('spatial diagram must exactly match the replayed CLI output', t => {
  const dir = batch(t, ({ dir, qs }) => {
    const cell = { x: 0, y: 0, z: 0 };
    const models = {
      project: { blocks: [{ ...cell, partId: 'A', color: '#000000' }] },
      section: { solid: { type: 'cube', size: 2 }, plane: { normal: [1, 1, 1] } },
      assembly: { target: [cell], pieces: [{ id: 'A', voxels: [cell] }] },
      unfold: { netId: '3-3-a' },
    };
    const views = { project: 'front', section: 'section', assembly: 'target', unfold: 'net' };
    const spatial = Object.entries(models).map(([command, model]) => render(dir, command, model, views[command]));
    Object.assign(qs[2], {
      tags: ['判断推理-图形推理-空间类'], spatial,
      stem_images: ['images/section.exam.svg', 'images/front.exam.svg', 'images/net.exam.svg', 'images/target.exam.svg'],
    });
    sectionChoices(dir, qs[2]);
  });
  passes(dir);
  fs.copyFileSync(path.join(dir, 'render/project/front.color.svg'), path.join(dir, 'images/front.exam.svg'));
  fails(dir, /front\.exam\.svg 与 spatial-kernel 输出不符/);
  fs.copyFileSync(path.join(dir, 'render/project/front.exam.svg'), path.join(dir, 'images/front.exam.svg'));
  fs.appendFileSync(path.join(dir, 'images/section.exam.svg'), '<!-- edit -->');
  fails(dir, /spatial-kernel 输出不符/);
  fails(batch(t, ({ qs }) => { qs[2].tags = ['判断推理-图形推理-空间类']; }), /内核输入/);
});

// Only structural stubs. Reuse the sample's SVGs and generate real kernel outputs in the temporary batch.
function moduleBatch(t, profile, edit = () => {}) {
  return batch(t, ({ dir, m, qs, materials }) => {
    materials.length = 0;
    const figure = profile === 'tuxing-5';
    const template = qs[figure ? 2 : 3];
    const leaves = figure ? ['位置规律', '空间类', '黑白块类', '特殊规律', '空间类'] : ['物理', '化学', '生物', '物理', '地理'];
    const prefix = figure ? '判断推理-图形推理-' : '判断推理-科学推理-科学推理-';
    leaves.forEach((leaf, i) => {
      qs[i] = { ...structuredClone(template), external_id: `${m.batch_id}-Q00${i + 1}`, tags: [prefix + leaf] };
      if (!figure) delete qs[i].subject;
    });
    if (figure) {
      const options = [...'ABCD'].map(key => ({ key, text: key }));
      Object.assign(qs[1], { options, stem_images: ['images/net.exam.svg'],
        spatial: [render(dir, 'unfold', { netId: '3-3-a' }, 'net')] });
      const cell = { x: 0, y: 0, z: 0 };
      Object.assign(qs[4], { options, stem_images: ['images/target.exam.svg'],
        spatial: [render(dir, 'assembly', { target: [cell], pieces: [{ id: 'A', voxels: [cell] }] }, 'target')] });
    }
    edit({ m, qs, dir, constraints: m.generation.batch_constraints });
  }, `../${profile}.manifest.json`);
}

test('rejects .color.svg even if unused or filled with exam bytes, and requires the spatial .exam.svg suffix', t => {
  fails(batch(t, ({ dir }) => {
    fs.copyFileSync(path.join(dir, 'images/a.svg'), path.join(dir, 'images/unused.color.svg'));
  }), /unused\.color\.svg/);
  for (const name of ['net.color.svg', 'net.svg']) {
    fails(moduleBatch(t, 'tuxing-5', ({ dir, qs }) => {
      fs.renameSync(path.join(dir, 'images/net.exam.svg'), path.join(dir, 'images', name));
      qs[1].stem_images = ['images/' + name];
    }), /\.exam\.svg/);
  }
});

for (const profile of ['tuxing-5', 'kexue-5']) {
  test(`${profile} sample routes to its tab and requires five illustrated questions`, t => {
    const dir = moduleBatch(t, profile);
    passes(dir);
    const { batch_id, module } = read(`../${profile}.manifest.json`);
    assert.equal(moduleOf({ batch_id }), module);
    fails(moduleBatch(t, profile, ({ qs }) => { delete qs[3].stem_images; }), /stem_images/);
    fails(moduleBatch(t, profile, ({ qs }) => { qs.pop(); }), /恰好 5/);
  });
}

test('tuxing-5 and fullratio5 reject text-only section options, even with a valid stem', t => {
  function textSection(dir, q) {
    const model = { solid: { type: 'cylinder' }, plane: { normal: [0, 2, 1] } };
    q.tags = ['判断推理-图形推理-空间类'];
    q.spatial = [render(dir, 'section', model, 'section')];
    q.stem_images = ['images/section.exam.svg'];
    q.options = ['圆柱', '圆锥', '正方体', '长方体'].map((text, i) => ({ key: 'ABCD'[i], text }));
  }
  fails(moduleBatch(t, 'tuxing-5', ({ dir, qs }) => textSection(dir, qs[4])), /截面题.*四个选项/);
  fails(batch(t, ({ dir, qs }) => textSection(dir, qs[2])), /截面题.*四个选项/);
});

test('tuxing-5 requires four replayable section options even in a mixed spatial list', t => {
  const dir = moduleBatch(t, 'tuxing-5', ({ dir, qs }) => sectionChoices(dir, qs[4]));
  passes(dir);
  const file = path.join(dir, 'questions.json');
  const qs = JSON.parse(fs.readFileSync(file, 'utf8'));
  const option = qs[4].options[0];
  option.images = ['images/target.exam.svg'];
  fs.writeFileSync(file, JSON.stringify(qs));
  fails(dir, /target\.exam\.svg .*截面选项只接受 section/);
  fs.copyFileSync(path.join(dir, 'images/A-section.exam.svg'), path.join(dir, 'images/cut.svg'));
  option.images = ['images/cut.svg'];
  fs.writeFileSync(file, JSON.stringify(qs));
  fails(dir, /cut\.svg .*\.exam\.svg/);
  qs[4].options[0] = { key: 'A', text: '三角形' };
  fs.writeFileSync(file, JSON.stringify(qs));
  fails(dir, /四个选项/);
});

test('tuxing-5 accepts 4+1, rejects false counts, mixed tags and altered kernel diagrams', t => {
  passes(moduleBatch(t, 'tuxing-5', ({ qs, constraints }) => {
    constraints.plane_spatial_mix = { plane: 4, spatial: 1 };
    qs[4] = { ...qs[0], external_id: qs[4].external_id, tags: ['判断推理-图形推理-数量规律'] };
  }));
  fails(moduleBatch(t, 'tuxing-5', ({ constraints }) => {
    constraints.plane_spatial_mix = { plane: 4, spatial: 1 };
  }), /与 plane_spatial_mix 不符/);
  fails(moduleBatch(t, 'tuxing-5', ({ constraints }) => {
    constraints.plane_spatial_mix = { plane: 2, spatial: 3 };
  }), /plane_spatial_mix 须为/);
  fails(moduleBatch(t, 'tuxing-5', ({ qs }) => qs[0].tags.push(qs[1].tags[0])), /不能混用/);
  fails(moduleBatch(t, 'tuxing-5', ({ qs }) => { delete qs[4].spatial; }), /内核输入/);
  fails(moduleBatch(t, 'tuxing-5', ({ qs }) => { qs[1].stem_images = qs[0].stem_images; }), /spatial-kernel 输出不符/);
});

test('kexue-5 and fullratio5 accept four image-only science options and reject partial illustration', t => {
  const illustrated = read('questions.json')[2].options;
  passes(moduleBatch(t, 'kexue-5', ({ qs }) => { qs[0].options = illustrated; }));
  passes(batch(t, ({ qs }) => { qs[3].options = illustrated; }));
  const partial = [...illustrated.slice(0, 2), { key: 'C', text: '甲' }, { key: 'D', text: '乙', images: [] }];
  fails(moduleBatch(t, 'kexue-5', ({ qs }) => { qs[0].options = partial; }), /四个选项/);
  fails(batch(t, ({ qs }) => { qs[3].options = partial; }), /四个选项/);
});

test('kexue-5 validates local paths, format, monochrome and typography of option SVGs', t => {
  for (const [rel, expected] of [
    ['https://example.org/d.svg', /非法路径/], ['images/../d.svg', /非法路径/],
    ['images/missing.svg', /不存在/], ['images/d.png', /须为 .svg/],
  ]) {
    fails(moduleBatch(t, 'kexue-5', ({ dir, qs }) => {
      qs[0].options = read('questions.json')[2].options;
      qs[0].options[3].images = [rel];
      if (rel.endsWith('.png')) fs.writeFileSync(path.join(dir, rel), '');
    }), expected);
  }
  const dir = moduleBatch(t, 'kexue-5', ({ qs }) => { qs[0].options = read('questions.json')[2].options; });
  for (const [body, expected] of [
    [svg('<path stroke="red"/>'), /黑白试卷.*red/],
    [svg('<text>R₁</text>'), /上下标.*₁/],
    [svg('<script/>'), /不允许元素/],
    ['<svg>', /SVG 非法/],
  ]) {
    fs.writeFileSync(path.join(dir, 'images/d.svg'), body);
    const { rep } = validateBatch(dir);
    const issue = rep.errors.find(e => e.path.endsWith('.options[3].images') && e.msg.includes('images/d.svg'));
    assert.match(issue?.msg, expected);
  }
});

test('kexue-5 counts resolved primary tags, excludes technology and needs distinct non-physics subjects', t => {
  passes(moduleBatch(t, 'kexue-5', ({ constraints, qs }) => {
    constraints.subject_mix = { 物理: 3, 生物: 1, 化学: 1 };
    qs[0].tags = ['判断推理-科学推理-浮力'];
    qs[4].tags = ['科学推理-电学-串并联'];
  }));
  fails(moduleBatch(t, 'kexue-5', ({ qs }) => { qs[4].tags = qs[0].tags; }), /与 subject_mix 不符/);
  fails(moduleBatch(t, 'kexue-5', ({ constraints }) => {
    constraints.subject_mix = { 物理: 3, 化学: 2, 生物: 0, 地理: 0 };
  }), /subject_mix 须合计/);
  fails(moduleBatch(t, 'kexue-5', ({ qs }) => { qs[3].tags = ['判断推理-科学推理-科学推理-科技']; }), /粉笔科学推理/);
  fails(moduleBatch(t, 'kexue-5', ({ qs }) => { qs[0].subject = '地理'; }), /subject/);
  fails(moduleBatch(t, 'kexue-5', ({ qs, dir }) => {
    fs.writeFileSync(path.join(dir, 'images/raster.png'), '');
    qs[4].stem_images = ['images/raster.png'];
  }), /须为 .svg/);
});

test('single-module metadata and tab conflict are checked only on matching pipelines', t => {
  const dir = moduleBatch(t, 'kexue-5', ({ m, constraints }) => {
    Object.assign(m, { batch_id: 'ai-kexue5-20261217-tuxing-01', source: '其他', region: '广东-省直', year: 2027 });
    delete m.module;
    constraints.question_count = 4;
  });
  const { rep } = validateBatch(dir);
  for (const field of ['batch_id 短名', 'source', 'region', 'year', 'module', 'question_count']) {
    assert.ok(rep.errors.some(e => e.msg.includes(field)), field);
  }
  passes(moduleBatch(t, 'kexue-5', ({ m, qs }) => {
    m.generation = { pipeline: 'other', style_marker: 'legacy' };
    qs.pop();
    delete qs[0].stem_images;
  }));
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

// 只验证结构。逻辑题不依赖混合卷的材料、图片或正式题库。
function logicBatch(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'luoji-5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = read('../luoji-5.manifest.json');
  const leaves = ['翻译推理', '削弱题型', '原因解释', '翻译推理', '加强题型'];
  const qs = leaves.map((leaf, i) => ({
    external_id: `${m.batch_id}-Q00${i + 1}`, category: '判断推理', sub_category: '逻辑判断',
    tags: [`判断推理-逻辑判断-${leaf}`], question_type: 'single', stem: `结构测试第${i + 1}题。`,
    options: [...'ABCD'].map(key => ({ key, text: '选项' + key })), answer: 'C', explanation: '测试解析',
  }));
  edit({ m, qs, dir, constraints: m.generation.batch_constraints });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(qs));
  return dir;
}

test('luoji-5 accepts each fourth subtype, natural conditions, prose quantifiers and three speakers', t => {
  for (const leaf of ['原因解释', '论证结构', '真假推理']) {
    const report = passes(logicBatch(t, ({ qs, constraints }) => {
      qs[0].stem = '只有取得许可，才能开工。如果没有开工，就无法如期交付。由此可以推出什么？';
      qs[2].stem = {
        原因解释: '门店客流增加。销量反而减少。当地没有其他门店。商品定价未变。下列哪项最能解释这一现象？',
        论证结构: '所有展品都已登记，所有借阅件也已登记，因此借阅件都是展品。下列哪项错误相似？',
        真假推理: '甲说如果展厅开放就有人值班，乙说展厅未开，丙说今天有人值班。恰有两人说对。由此可以推出什么？',
      }[leaf];
      qs[2].tags = ['判断推理-逻辑判断-' + leaf];
      delete constraints.subtype_mix.原因解释;
      constraints.subtype_mix[leaf] = 1;
    }));
    assert.deepEqual(report.warnings, []);
  }
});

function logicStyleErrors(stem, choices = [...'ABCD']) {
  const errors = [];
  validateLogicStyle(stem, choices.map(text => ({ text })), new Set(), msg => errors.push(msg), () => {});
  return errors;
}

test('luoji-5 counts four body sentences separately from Guangdong question openings', () => {
  const body = '社区新增了两个车站。车辆班次不变。客流量有所增加。平均候车时间反而缩短。';
  for (const question of [
    '如果以下选项为真，最能解释上述现象的是（ ）。',
    '如果下列选项为真，最能削弱上述结论的是（ ）。',
    '要使该建议成立，必须补充的前提是（ ）。',
    '要使这一推断成立，可以补充的前提是（ ）。',
    '要使上述论证更有说服力，必须补充哪项？',
    '要使上述推论成立。可以补充的前提为（ ）。',
    '上述论证的主要逻辑错误在于（ ）。',
    '补充下列选项中的（ ），可以得出上述结论。',
    '如果乘客人数不变，则下列哪一项必然正确？',
    '则以下判断一定正确的是（ ）。',
    '则要推出“车站布局更合理”，需要补充的前提是（ ）。',
  ]) assert.deepEqual(logicStyleErrors(body + question), [], question);
  for (const extra of ['如果遇到暴雨，班车就停运。', '要使该线路持续运营，还需要补贴。', '站牌也换了。下列哪项为真？']) {
    assert.match(logicStyleErrors(body + extra).join('\n'), /题干正文/, extra);
  }
});

test('luoji-5 groups speaker statements and numbered predictions without exempting surrounding prose', t => {
  const dialogue = '甲说：“东门开放。”\n乙：“西门开放。”\n丙说：北门开放。\n丁说：“南门开放。”';
  const truthBatch = stem => logicBatch(t, ({ qs, constraints }) => {
    qs[2].stem = stem;
    qs[2].tags = ['判断推理-逻辑判断-真假推理'];
    delete constraints.subtype_mix.原因解释;
    constraints.subtype_mix.真假推理 = 1;
  });
  for (const stem of [
    '工作组只去一个地区。三人提出意见：甲：去东部。乙：不去北部。丙：去西部或北部。最终只采纳一人的意见，则下列哪项正确？',
    '花田只种一种花。甲：①“是兰花”；②“不是月季”。乙：①“不是兰花”；②“是月季”。丙：①“不是月季”；②“不是玫瑰”。工作人员说：“只有一人全对。”如果他说得对，则种的是（ ）。',
    '单位选送两幅作品。员工有以下猜测：（1）都能获奖。（2）只有一幅获奖。（3）第一幅未获奖。（4）第二幅获奖。只有一个猜测正确。则以下判断一定正确的是（ ）。',
    '三人提交申请。只有一人获批。预测如下：①专家一：小王未获批。②专家二：小李获批。③专家三：小陈未获批。如果只有一人预测正确，则下列哪项必然错误？',
    '公园只开一个门。①甲说：“东门开放。”②乙：“西门开放。”③丙说：北门开放。恰有一人说对。由此可以推出什么？',
    '公园只开一个门。' + dialogue + '恰有一人说对。由此可以推出什么？',
  ]) passes(truthBatch(stem));
  fails(truthBatch('公园今天开放。游客已经到达。入口尚未公布。' + dialogue + '只有一人说对。下列哪项正确？'), /题干正文/);
  fails(truthBatch('一。二。三。四。五。下列哪项正确？'), /题干正文/);
});

test('luoji-5 checks manifest, text-only content, IDs, distinct stems, options and realized primary tags', t => {
  for (const [edit, expected] of [
    [({ m }) => { m.batch_id = 'ai-luoji5-20260230-set01'; }, /日期须有效/],
    [({ m }) => { m.batch_id = 'ai-luoji5-20261218-bad--slug'; }, /batch_id 须为/],
    [({ m }) => { m.source = '其他'; }, /source/],
    [({ m }) => { m.year++; }, /year/],
    [({ m }) => { m.module = '图形题目'; }, /module/],
    [({ constraints }) => { delete constraints.subtype_mix; }, /subtype_mix 须为/],
    [({ constraints }) => { constraints.subtype_mix.翻译推理 = 1; }, /subtype_mix 须为/],
    [({ qs }) => { qs.pop(); }, /恰好 5/],
    [({ qs }) => { qs[0].category = '科学推理'; }, /category 须为 判断推理/],
    [({ qs }) => { qs[1].sub_category = '图形推理'; }, /sub_category 须为逻辑判断/],
    [({ qs }) => { qs[2].tags = ['判断推理-逻辑判断-日常结论']; }, /子题型/],
    [({ qs }) => { qs[3].tags.push('判断推理-图形推理-属性规律'); }, /粉笔逻辑判断/],
    [({ qs }) => { qs[1].tags.unshift(qs[4].tags[0]); }, /与 subtype_mix 不符/],
    [({ qs }) => { qs[0].external_id = qs[1].external_id; }, /external_id 重复/],
    [({ qs }) => { qs[1].stem = ' 结构 测试第１题！'; }, /题干重复/],
    [({ qs }) => { qs[1].options[0].text = '选 项B。'; }, /选项内容重复/],
    [({ qs }) => { qs[0].options[0].images = ['images/test.svg']; }, /逻辑判断只允许文字/],
    [({ qs }) => { qs[0].answer = 'AB'; }, /单个字母/],
    [({ qs }) => { qs[0].explanation = ''; }, /中文 explanation/],
    [({ qs }) => { qs[0].spatial = []; }, /spatial/],
    [({ dir }) => fs.writeFileSync(path.join(dir, 'materials.json'), '[{"external_id":"M","content":"额外材料"}]'), /不使用材料/],
  ]) fails(logicBatch(t, edit), expected);
});

test('luoji-5 rejects formula runs, quantified checklists, two-subject shells and inflated abstracts', t => {
  for (const stem of [
    '如果下雨，就闭馆。如果闭馆，就退款。如果退款，就发短信。',
    '只有预约才开放，只有开放才接待，只有接待才登记。',
    '如果下雨就闭馆；\n只有闭馆才退款；如果退款就发短信。',
    '①所有展品都有编号。②有的藏品是展品。③并非有的藏品有编号。哪些正确？',
    '如果甲参加就由乙值班，只有乙值班甲才能参加。',
    '甲已登记，乙未登记，可以推出什么？',
    '某研究团队对多个地区开展了' + '分层随机抽样研究'.repeat(23) + '。由此可以推出什么？',
    '第一句。第二句。第三句。第四句。第五句。',
  ]) fails(logicBatch(t, ({ qs }) => { qs[0].stem = stem; }), /STYLE_TOO_TEMPLATE/);
  passes(logicBatch(t, ({ qs }) => {
    qs[0].stem = '如果下雨就闭馆。如果闭馆就退款。今天广场有人值班。只有节假日才提供导览。';
  }));
  const rep = passes(logicBatch(t, ({ qs }) => { qs[0].stem = '日常场景'.repeat(46); }));
  assert.match(rep.warnings[0].msg, /180/);
});

test('luoji-5 detects connected, quoted and numbered runs of conditional rules', () => {
  for (const stem of [
    '①如果下雨，就闭馆。②如果闭馆，就退款。③如果退款，就发短信。',
    '(1)如果A，就B；(2)只有B，才C；(3)如果C，就D。',
    '（1）如果A，就B；（2）只有B，才C；（3）如果C，就D。',
    '“如果下雨，就闭馆。”此外，“如果闭馆，就退款。”同时，“如果退款，就发短信。”',
    '如果下雨，就闭馆。而且，只有闭馆，才退款。另外，如果退款，就发短信。',
    '如果下雨，那么就闭馆。如果闭馆，那么就退款。如果退款，那么就发短信。',
    '如果A，B就C。如果C，D就E。如果E，F就G。',
    '「①如果下雨，公园就闭馆。②如果闭馆，平台就退款。③如果退款，银行就发短信。」',
  ]) assert.match(logicStyleErrors(stem).join('\n'), /禁止连续三条/, stem);
  const interrupted = '①如果下雨，就闭馆。②如果闭馆，就退款。此外，东门正在施工。③如果退款，就发短信。';
  assert.deepEqual(logicStyleErrors(interrupted), []);
  // 2024 广东 Q51 的三个后件都在逗号后另起主语。
  const prose = '如果连续干旱，当地的水源就会枯竭。如果水源枯竭，农田的灌溉就会中断。只有水源充足，农户的收成才能得到保障。由此可以推出什么？';
  assert.deepEqual(logicStyleErrors(prose), []);
  const numbered = '①' + prose.replace('。如果', '。②如果').replace('。只有', '。③只有');
  assert.match(logicStyleErrors(numbered).join('\n'), /禁止连续三条/);
});

test('luoji-5 recognizes shuffled 2×2 negations without rejecting four different conjunctions', t => {
  const grid = texts => logicBatch(t, ({ qs }) => {
    qs[0].options.forEach((o, i) => { o.text = texts[i]; });
  });
  fails(grid(['非P且非Q', 'P 且 Q', 'P且非Q', '非P且Q']), /STYLE_TOO_TEMPLATE.*2×2/);
  fails(grid(['A. P，Q', 'B. 非P，Q', 'C. P，非Q', 'D. 非P，非Q']), /2×2/);
  fails(grid(['桥已通车且公园开放', '桥未通车且公园不开放', '桥未通车且公园开放', '桥已通车且公园不开放']), /2×2/);
  passes(grid(['展厅开放且有人值班', '展厅关闭且有人值班', '展厅开放且免票', '展厅关闭且需预约']));
  passes(grid(['增长1.5%', '增长15%', '减少1.5%', '减少15%']));
});

test('luoji-5 requires four distinct polarities after normalizing conjunctions and aspect', () => {
  const errors = choices => logicStyleErrors('下列哪项正确？', choices);
  for (const choices of [
    ['桥已通车且公园开放', '桥已通车但公园未开放', '桥未通车但公园开放', '桥未通车且公园未开放'],
    ['甲去了北京，乙去了上海', '甲去了北京，但乙没去上海', '甲没去北京，但乙去了上海', '甲没去北京，乙没去上海'],
    ['甲去了北京，乙去了上海', '甲已经去了北京，但乙没去上海', '甲没去北京，但乙曾经去了上海', '甲没去北京，乙没去上海'],
    ['甲已经开了门并且乙曾经买了票', '甲没开门而乙曾经买了票', '甲已经开了门但是乙未买票', '甲没开门同时乙未买票'],
    ['桥已通车并公园开放', '桥已通车，但公园并未开放', '桥并未通车，而公园开放', '桥并未通车，同时公园并未开放'],
    ['P，也Q', '非P，又Q', 'P，但是非Q', '非P，同时非Q'],
    ['P并Q', '非P并Q', 'P并非Q', '非P并非Q'],
  ]) assert.match(errors(choices).join('\n'), /STYLE_TOO_TEMPLATE.*2×2/, choices.join(' / '));
  assert.deepEqual(errors(['甲去了北京，乙去了上海', '甲已经去了北京，乙去了上海', '甲没去北京，乙去了上海', '甲没去北京，乙没去上海']), []);
  assert.deepEqual(errors(['甲去了北京，乙去了上海', '甲去了北京，但乙没去上海', '甲没去北京，但乙去了上海', '甲没去北京，乙没去南京']), []);
});

function testTextImport(t, profile, fill) {
  const root = fs.mkdtempSync(path.join(tmpdir(), profile + '-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manifest = read('../' + profile + '.manifest.json');
  const dir = path.join(root, manifest.batch_id);
  const run = (script, ...args) => spawnSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...args], {
    cwd: root, env: { ...process.env, EXAM_DB: path.join(root, 'test.db') }, encoding: 'utf8',
  });
  const create = run('module-5.mjs', 'scaffold', dir);
  assert.equal(create.status, 0, create.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'))), manifest);
  fails(dir, /stem 必须/);
  const file = path.join(dir, 'questions.json');
  const questions = JSON.parse(fs.readFileSync(file));
  fill(questions, dir);
  fs.writeFileSync(file, JSON.stringify(questions));
  assert.equal(run('module-5.mjs', 'scaffold', dir).status, 1);
  const check = run('validate-batch.mjs', dir);
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.ok(check.stdout.includes(manifest.batch_id));
  assert.match(check.stdout, /题目=5/);
  const result = run('import-batch.mjs', dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.ok(result.stdout.includes(manifest.generation.pipeline + ' 校验通过'));
  assert.match(result.stdout, /questions: 5/);
  const retry = run('import-batch.mjs', dir);
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /已存在/);
  return path.join(root, 'test.db');
}

test('module-5 scaffold rejects unknown batch prefixes before creating a directory', t => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'module-5-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'ai-unknown5-20261218-set01');
  const script = fileURLToPath(new URL('module-5.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, 'scaffold', dir], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /batch_id 前缀.*ai-luoji5-.*ai-shutui5-.*ai-shuliang5-/);
  assert.equal(fs.existsSync(dir), false);
});

test('luoji-5 scaffold refuses overwrite, imports five text rows once and rejects duplicate import', t => {
  testTextImport(t, 'luoji-5', questions => {
    questions.forEach((q, i) => {
      Object.assign(q, { stem: `导入测试第${i + 1}题。`, answer: 'B', explanation: '测试解析' });
      q.options.forEach(o => { o.text = '选项' + o.key; });
    });
  });
});

// 五种规律的结构样例。正式导入路径只在临时数据库中测试。
const sequenceFaces = [
  ['多级数列', '4，9，17，28，（　），59', ['39', '42', '45', '48'], 'B', '差为5、8、11、14、17，28加14得42，再加17得59。'],
  ['递推数列', '3，8，13，23，38，?', ['63', '61', '59', '57'], 'A', '前两项之和加2得后一项，23+38+2=63。'],
  ['分数数列', '2/3，3/5，4/7，5/9，（ ）', ['6/9', '6/10', '$\\frac{6}{11}$', '5/11'], 'C', '分子逐次加1，分母逐次加2，下一项为6/11。'],
  ['多重数列', '2，3，4，6，6，12，（ ），（ ）', ['8，18', '10，24', '8，24', '12，18'], 'C', '奇数项每次加2，偶数项每次翻倍，两空依次为8、24。'],
  ['机械划分', '2143，1432，4321，3214，?', ['1234', '2143', '2413', '3421'], 'B', '把首位移到末尾，3214变为2143。'],
];
const numericOptions = values => values.map((text, i) => ({ key: 'ABCD'[i], text }));

function sequenceBatch(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'shutui-5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = read('../shutui-5.manifest.json');
  const qs = sequenceFaces.map(([pattern_type, stem, values, answer, explanation], i) => ({
    external_id: m.batch_id + '-Q00' + (i + 1), category: '数量关系', sub_category: '数字推理',
    question_type: 'single', pattern_type, tags: ['数量关系-数字推理-' + pattern_type],
    stem, options: numericOptions(values), answer, explanation,
  }));
  edit({ m, qs, dir, constraints: m.generation.batch_constraints });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(qs));
  return dir;
}

test('shutui-5 accepts mixed directions, middle and double blanks, parameters and a rotated pattern mix', t => {
  assert.deepEqual(passes(sequenceBatch(t)).warnings, []);
  passes(sequenceBatch(t, ({ qs, constraints }) => {
    qs[0].stem = '14，17，31，45，59，（\u00a0 \u00a0 ）';
    qs[0].tags[0] += '-@首项作增量';
    qs[0].explanation = '首项作为公差，从17起每次加14，下一项为73。';
    qs[0].options = numericOptions(['61', '73', '75', '90']);
    delete constraints.pattern_mix.机械划分;
    constraints.pattern_mix.幂次数列 = 1;
    Object.assign(qs[4], {
      pattern_type: '幂次数列', tags: ['数量关系-数字推理-幂次数列'],
      stem: '2　5　4　3\n2　0　2　?\n4　1　16　27', options: numericOptions(['0', '2', '3', '6']),
      answer: 'C', explanation: '每列上数的中数次方等于下数，3的三次方为27。',
    });
  }));
});

test('shutui-5 requires at least one A or D and three distinct answer letters per batch', t => {
  const withAnswers = letters => sequenceBatch(t, ({ qs }) => {
    qs.forEach((q, i) => { q.answer = letters[i]; });
  });
  fails(withAnswers('BCCBC'), /至少 1 题选 A 或 D/);
  fails(withAnswers('AADDD'), /至少覆盖 3 个不同字母/);
  passes(withAnswers('BCCBA'));
  passes(withAnswers('BCCBD'));
  passes(withAnswers('AABCD'));
});

test('shutui-5 supports signed decimals, exact fraction comparisons, grids and whole-row options', t => {
  for (const [stem, values] of [
    ['21.98，18.77，17.49，14.55，（ ）', ['12.26', '13.66', '14.26', '15.66']],
    ['−3，-1，0，（ ），1', ['-1/2', '0.25', '0.333333333333333333', '1/3']],
    ['3，5，20，4，6，30，7，9，72，12，14，（ ）', ['143', '168', '177', '182']],
    ['5　5　2.5\n24　12　8\n54　18　13.5\n?　?　?', ['55，11，5.5', '40，10，2.5', '75，15，10', '60，15，12']],
    ['$$\\begin{array}{ccc}4&9&5\\\\ 6&?&8\\\\ 2&5&3\\end{array}$$', ['13', '14', '15', '16']],
    ['$$\\begin{array}{ccc}&9&\\\\ 6&?&8\\\\ &5&\\end{array}$$', ['13', '14', '15', '16']],
  ]) passes(sequenceBatch(t, ({ qs }) => Object.assign(qs[4], { stem, options: numericOptions(values) })));
});

test('shutui-5 counts blanks across a single question with three cross arrays', t => {
  const first = String.raw`$$\begin{array}{ccc}&7&\\ 4&10&8\\ &6&\end{array}$$`;
  const second = String.raw`$$\begin{array}{ccc}&8&\\ 3&19&7\\ &5&\end{array}$$`;
  const last = String.raw`$$\begin{array}{ccc}&9&\\ 5&?&8\\ &7&\end{array}$$`;
  const stem = [first, second, last].join('\n');
  const make = text => sequenceBatch(t, ({ qs }) => Object.assign(qs[4], {
    stem: text, options: numericOptions(['11', '23', '37', '103']), answer: 'B',
    explanation: '上下之积减左右之积得中心。前两组为7×6−4×8=10、8×5−3×7=19，第三组为9×7−5×8=23。',
  }));
  passes(make(stem));
  passes(make(stem.replaceAll('\n', ' \t ')));
  fails(make(stem.replace('&8&', '2&8&')), /十字/);
  fails(make(stem.replace('3&19&7', '3&&7')), /十字/);
  const small = String.raw`$$\begin{array}{cc}8&3\\ 7&5\end{array}$$`;
  fails(make([first, small, last].join('\n')), /十字/);
  fails(make(stem.replace('\n', '提示')), /数阵/);
  fails(make(stem.replace('?', '23')), /空位/);
  fails(make(stem.replace('10', '?')), /空位数/);
  fails(make(stem.replace(/\d+/g, '?')), /至少给出 3 个数/);
});

test('shutui-5 reports sequence heuristics as warnings with the question ID', t => {
  const { batch_id } = read('../shutui-5.manifest.json');
  for (const [stem, expected] of [
    ['97，17，31，45，59，?', /首项游离/],
    ['−2，3，−6，12，−24，?', /首项游离.*等比/],
    ['16.28，27.39，35.57，42.67，（ ）', /样本不足/],
  ]) {
    const { warnings } = passes(sequenceBatch(t, ({ qs }) => { qs[1].stem = stem; }));
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].path, `questions[1] (${batch_id}-Q002)`);
    assert.match(warnings[0].msg, expected);
  }
});

test('shutui-5 checks identity, dates, declared and realized mixes, taxonomy and five single-choice items', t => {
  for (const [edit, expected] of [
    [({ m }) => { m.batch_id = 'ai-shutui5-20260230-set01'; }, /日期须有效/],
    [({ m }) => { m.year++; }, /year/],
    [({ m }) => { m.module = '数字推理'; }, /module/],
    [({ m }) => { m.region = '广东-省直'; }, /region/],
    [({ m }) => { m.source = '广东省考行测-数量关系-20261218'; }, /source/],
    [({ constraints }) => { constraints.question_count = 6; }, /question_count/],
    [({ constraints }) => { delete constraints.pattern_mix; }, /pattern_mix/],
    [({ constraints }) => { constraints.pattern_mix.递推数列 = 2; }, /pattern_mix/],
    [({ constraints }) => { constraints.pattern_mix.幂次数列 = 1; }, /pattern_mix/],
    [({ qs }) => qs.pop(), /恰好 5/],
    [({ qs }) => qs.push(qs[0]), /恰好 5/],
    [({ qs }) => { qs[1].category = '判断推理'; }, /category 须为 数量关系/],
    [({ qs }) => { qs[1].sub_category = '数学运算'; }, /sub_category 须为数字推理/],
    [({ qs }) => { qs[1].question_type = 'multi'; }, /single/],
    [({ qs }) => { qs[1].external_id = 'Q2'; }, /external_id/],
    [({ qs }) => { delete qs[1].pattern_type; }, /pattern_type/],
    [({ qs }) => { qs[1].pattern_type = qs[0].pattern_type; }, /pattern_type 不得重复/],
    [({ qs }) => { qs[1].pattern_type = '多级数列'; qs[1].tags = qs[0].tags; }, /pattern_type 不得重复/],
    [({ qs }) => { qs[1].pattern_type = '幂次数列'; qs[1].tags = ['数量关系-数字推理-幂次数列']; }, /与 pattern_mix 不符/],
    [({ qs }) => { qs[1].tags = qs[0].tags; }, /pattern_type.*一致/],
    [({ qs }) => { qs[1].tags = ['言语理解与表达-语句表达-语句排序题']; }, /模块与考点不一致/],
    [({ qs }) => qs[1].tags.push('数量关系-数学运算-工程问题'), /粉笔数字推理/],
    [({ qs }) => { qs[0].tags = ['数量关系-数字推理-作商数列']; }, /规范三级/],
    [({ qs }) => { qs[1].answer = 'E'; }, /单个字母/],
    [({ qs }) => { qs[1].answer = 'AD'; }, /单个字母/],
    [({ qs }) => qs[1].options.pop(), /四个不同/],
    [({ qs }) => { qs[1].options[1].key = 'A'; }, /四个不同/],
    [({ qs }) => { qs[1].options[0].images = ['images/a.svg']; }, /只允许文字/],
    [({ qs }) => { qs[1].stem_images = null; }, /图片字段/],
    [({ qs }) => { qs[1].material_id = null; }, /material_id/],
    [({ dir }) => fs.writeFileSync(path.join(dir, 'materials.json'), '[{"external_id":"m","content":"材料"}]'), /不使用材料/],
  ]) fails(sequenceBatch(t, edit), expected);
});

test('shutui-5 rejects tells, missing or malformed blanks, invalid lengths and invalid tables', t => {
  for (const [stem, expected] of [
    ['某市开展活动，请仔细观察以下数列并推断下一项：3，8，13，23，38，（ ）', /STYLE_TOO_TEMPLATE.*题干/],
    ['3，8，13，23，38，（ ）（提示：递推）', /STYLE_TOO_TEMPLATE/],
    ['3,8,13,23,38,（ ）', /中文逗号/],
    ['3，8，13，23，38，__', /空位/],
    ['3，8，13，23，38', /空位/],
    ['3，8，13，?，?，?', /单空或双空/],
    ['3，8，?', /已知项/],
    ['1，2，3，4，5，6，7，8，9，10，11，12，?', /已知项/],
    ['［图］，［图］，［图］，?', /图占位符/],
    ['4，9，17，28，?，59', /题干重复/],
    ['1 2 3\n2 3\n4 ? 6', /等宽/],
    ['$$\\begin{array}{cc}2&3\\\\4&?\\end{array}$$', /行分隔/],
    ['$$\\begin{array}{cc}2&3\\\\\u00a04&?\\end{array}$$', /行分隔/],
  ]) fails(sequenceBatch(t, ({ qs }) => { qs[1].stem = stem; }), expected);
  fails(sequenceBatch(t, ({ qs }) => {
    qs[0].stem = '2 3 5\n4 5 ?';
    qs[4].stem = '2 4 8\n3 5 ?';
  }), /至多 1 道数阵/);
  for (const explanation of ['', 'C', '作为一个AI语言模型，我认为答案为C。', '答案是C。', '解析略', '解释'.repeat(91)]) {
    fails(sequenceBatch(t, ({ qs }) => { qs[1].explanation = explanation; }), /中文 explanation|STYLE_TOO_TEMPLATE/);
  }
});

test('shutui-5 rejects non-monotone values, numeric synonyms, prose and multi-blank mismatches', t => {
  for (const [index, choices, expected] of [
    [0, ['2', '12', '8', '18'], /单调/],
    [0, ['1/3', '1/4', '1/2', '1/5'], /单调/],
    [0, ['-1.5', '-2', '0.3', '1.5'], /单调/],
    [1, ['10', '11', '10', '12'], /选项内容重复/],
    [2, ['1/2', '0.50', '0.75', '1'], /选项内容重复/],
    [2, ['$\\frac{2}{4}$', '1', '2', '1/2'], /选项内容重复/],
    [2, ['1/2', '1/0', '3/2', '2'], /选项只写/],
    [2, ['\\frac{1}{2}', '1', '3/2', '2'], /选项只写/],
    [0, ['10', '11（正确答案）', '12', '13'], /STYLE_TOO_TEMPLATE/],
    [0, ['1，36', '2，39', '3，42', '4，45'], /空位数/],
    [3, ['1，36', '1，48', '5', '5，18'], /空位数/],
    [3, ['1，36', '1，48', '1.0，36', '5，18'], /重复/],
  ]) fails(sequenceBatch(t, ({ qs }) => { qs[index].options = numericOptions(choices); }), expected);
});

test('shutui-5 reference replay reports original ordering and validates readable parts of image rows', () => {
  const options = numericOptions(['271', '512', '400', '343']);
  const historical = validateSequenceReference({ content: '1，4，27，16，125，36，（ ）', options: JSON.stringify(options) });
  assert.deepEqual(historical.errors, []);
  assert.equal(historical.order, 'unordered');
  for (const content of ['［图］', '[图]', '']) {
    const report = validateSequenceReference({ content, stem_images: '["stem.png"]', options });
    assert.deepEqual(report.errors, []);
    assert.equal(report.partial, true);
  }
  const images = numericOptions(['1', '[图]', '［图］', '']);
  images[3].images = ['d.png'];
  const stem = '［图］，［图］，［图］，［图］，（ ）';
  assert.deepEqual(validateSequenceReference({ stem, options: images }).errors, []);
  images[2].text = '1.0';
  assert.match(validateSequenceReference({ stem, options: images }).errors.join(), /重复/);
  assert.ok(validateSequenceReference({ content: '附图说明', stem_images: ['stem.png'], options }).errors.length);
  const dual = numericOptions(['19 28', '20 27', '26 21', '32 39']);
  assert.deepEqual(validateSequenceReference({ stem: '23，24，22，25，21，26，（ ），（ ）', options: dual }).errors, []);
});

test('shutui-5 CLI scaffolds the example, validates and imports once under 数量关系 / 数字推理', t => {
  const db = testTextImport(t, 'shutui-5', questions => {
    assert.equal(questions.length, 5);
    questions.forEach((q, i) => {
      const [pattern, stem, values, answer, explanation] = sequenceFaces[i];
      assert.equal(q.pattern_type, pattern);
      Object.assign(q, { stem, answer, explanation });
      q.options.forEach((o, j) => { o.text = values[j]; });
    });
  });
  const temp = new Database(db, { readonly: true });
  const stored = temp.prepare('SELECT category, sub_category, tags FROM questions WHERE batch_id = ? ORDER BY external_id')
    .raw().all(read('../shutui-5.manifest.json').batch_id);
  temp.close();
  assert.deepEqual(stored, sequenceFaces.map(([pattern]) =>
    ['数量关系', '数字推理', JSON.stringify(['数量关系-数字推理-' + pattern])]));
});

// 显式指定真题库才回放。平时单测不依赖 data/ 或本地真题数量。
if (process.env.SHUTUI_REFERENCE_DB) {
  test('shutui-5 Guangdong replay', t => {
    const rows = spawnSync('python3', ['-c', `
import json, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True)
db.row_factory = sqlite3.Row
query = """SELECT id, year, content, options, correct_answer, stem_images, explanation
           FROM reference_questions WHERE sub_category='数字推理' AND region LIKE '%广东%'"""
print(json.dumps([dict(row) for row in db.execute(query)], ensure_ascii=False))
db.close()
`, process.env.SHUTUI_REFERENCE_DB], { encoding: 'utf8' });
    assert.equal(rows.status, 0, rows.stderr);
    const results = JSON.parse(rows.stdout).map(row => ({ id: row.id, ...validateSequenceReference(row) }));
    assert.ok(results.length > 0, '未找到广东数字推理真题');
    const rejected = results.filter(r => r.errors.length);
    const ids = predicate => results.filter(predicate).map(r => r.id).join(', ');
    t.diagnostic(`共 ${results.length} 题，误拦 ${rejected.length} 题。含图占位符 ID [${ids(r => r.partial)}]，原卷乱序 ID [${ids(r => r.order === 'unordered')}]`);
    assert.deepEqual(rejected, []);
  });
}

// 数学运算只用隔离样例。清单主题和粉笔标签分别验证，防止配比靠改名通过。
const mathManifest = read('../shuliang-5.manifest.json');
const mathFaces = [
  ['方程与比例', '和差倍比问题', '甲仓的货物箱数是乙仓的1.5倍。从甲仓调12箱到乙仓后两仓箱数相同，则两仓共有（ ）箱货物。',
    ['48', '60', '72', '120'], 'D', '原差为12×2＝24箱，乙仓原有24÷0.5＝48箱，两仓共有48×2.5＝120箱。'],
  ['工程与产线', '工程问题', '甲、乙两条产线每小时分别装12包、8包茶叶。乙线每装满5包还另装1包样品。两线同时工作5小时，连样品共装（ ）包。',
    ['100', '108', '112', '120'], 'B', '乙线另装8×5÷5＝8包样品，共装（12＋8）×5＋8＝108包。'],
  ['行程与周期', '行程问题', '甲、乙沿直路同时同向骑行，时速分别为18千米、12千米。半小时后甲原速折返，再过（ ）分钟与乙相遇。',
    ['6', '10', '15', '30'], 'A', '折返时相距3千米，相向骑行还需3÷30×60＝6分钟。'],
  ['经济利润与最值', '经济利润问题', '果园每盒荔枝成本8元，售价12元。顾客每买5盒就另赠1盒。顾客一次付费购买60盒，果园这笔生意获利（ ）。',
    ['96元', '120元', '144元', '240元'], 'C', '另赠60÷5＝12盒，利润为60×12－72×8＝144元。'],
  ['排列组合与概率', '排列组合问题', '维修班有2人持有电工证，另3人没有电工证。从中选2人外出检修，至少1人持证，共有（ ）种选法。',
    ['3', '6', '7', '10'], 'C', '任取2人有10种，扣除两人均无证的3种，剩7种。'],
];

function mathItem([topic_type, leaf, stem, values, answer, explanation], i) {
  return {
    category: '数量关系', sub_category: '数学运算', question_type: 'single', topic_type,
    tags: ['数量关系-数学运算-' + leaf], stem, options: numericOptions(values), answer, explanation,
    external_id: mathManifest.batch_id + '-Q00' + (i + 1),
  };
}

function mathBatch(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'shuliang-5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = structuredClone(mathManifest);
  const qs = mathFaces.map(mathItem);
  edit({ m, qs, dir, constraints: m.generation.batch_constraints });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(qs));
  return dir;
}

test('shuliang-5 accepts eight topics across different mixes, text, interval and descending options', t => {
  assert.deepEqual(passes(mathBatch(t)).warnings, []);
  passes(mathBatch(t, ({ qs, constraints }) => {
    const other = [
      ['几何', '几何问题', '长方形菜地长12米、宽8米，在四周外扩1米宽的小路，小路面积（ ）。',
        ['不足40平方米', '40至不足45平方米', '45至不足50平方米', '至少50平方米'], 'B', '外框面积减菜地面积为14×10－12×8＝44平方米。'],
      ['年龄日期与统筹', '星期日期问题', '一台机器每运行3天检修1天。星期一首次启用，则第二次检修在（ ）。',
        ['星期一', '星期二', '星期四', '星期日'], 'A', '第8天第二次检修，恰好过一周。'],
      ['容斥与极值', '容斥原理问题', '车队有20人，12人会驾驶叉车，15人会驾驶货车，2人两种车都不会开。两种车都会开的有（　）人。',
        ['18', '11', '9', '7'], 'C', '会开车的有18人，重复计算了12＋15－18＝9人。'],
    ];
    other.forEach((face, i) => {
      delete constraints.topic_mix[qs[i].topic_type];
      constraints.topic_mix[face[0]] = 1;
      qs[i] = mathItem(face, i);
    });
    qs[3].tags[0] += '-@赠品成本';
    qs[3].tags.push('数量关系-数学运算-和差倍比问题');
  }));
});

test('shuliang-5 enforces the exact pipeline, ID, mix, five distinct realized topics and canonical tags', t => {
  for (const [edit, expected] of [
    [({ m }) => { m.batch_id = 'ai-shutui5-20261218-set01'; }, /ai-shuliang5/],
    [({ m }) => { m.batch_id = 'ai-shuliang5-20260230-set01'; }, /日期须有效/],
    [({ m }) => { m.generation.pipeline += '-typo'; }, /style_marker/],
    [({ m }) => { m.kind = 'manual'; }, /kind/],
    [({ m }) => { m.year++; }, /year/],
    [({ m }) => { m.module = '数学运算'; }, /module/],
    [({ m }) => { m.region = '广东-省直'; }, /region/],
    [({ m }) => { m.source = '广东省考行测-数量关系-20261218'; }, /source/],
    [({ constraints }) => { constraints.question_count = 4; }, /question_count/],
    [({ constraints }) => { delete constraints.topic_mix; }, /topic_mix/],
    [({ constraints }) => { constraints.topic_mix.行程与周期 = '1'; }, /topic_mix/],
    [({ constraints }) => { delete constraints.topic_mix.工程与产线; constraints.topic_mix.工程 = 1; }, /topic_mix/],
    [({ constraints }) => { constraints.topic_mix.几何 = 1; }, /topic_mix/],
    [({ constraints }) => { delete constraints.topic_mix.工程与产线; constraints.topic_mix.几何 = 1; }, /与 topic_mix 不符/],
    [({ qs }) => qs.pop(), /恰好 5/],
    [({ qs }) => qs.push(qs[0]), /恰好 5/],
    [({ qs }) => { qs[1].category = '判断推理'; }, /category 须为 数量关系/],
    [({ qs }) => { qs[1].sub_category = '数字推理'; }, /sub_category 须为数学运算/],
    [({ qs }) => { qs[1].question_type = 'multi'; }, /single/],
    [({ qs }) => { qs[1].external_id = 'Q002'; }, /external_id/],
    [({ qs }) => { delete qs[1].topic_type; }, /topic_type/],
    [({ qs }) => { qs[1].topic_type = '其他'; }, /topic_type/],
    [({ qs }) => { qs[1].topic_type = qs[0].topic_type; qs[1].tags = qs[0].tags; }, /topic_type 不得重复/],
    [({ qs }) => { qs[1].tags = qs[0].tags; }, /topic_type.*一致/],
    [({ qs }) => { qs[1].tags.push('数量关系-数字推理-多级数列'); }, /粉笔数学运算/],
    [({ qs }) => { qs[1].tags[0] += '-虚构子类'; }, /规范三级/],
    [({ qs }) => { qs[2].stem = ' ' + qs[0].stem; }, /题干重复/],
    [({ qs }) => { qs[1].answer = 'E'; }, /单个字母/],
    [({ qs }) => { qs[1].difficulty = null; }, /difficulty/],
    [({ qs }) => qs[1].options.pop(), /四个不同/],
    [({ qs }) => qs[1].options.reverse(), /依次提供/],
    [({ qs }) => { qs[1].options[0].images = ['images/a.svg']; }, /只允许文字/],
    [({ qs }) => { qs[1].stem_images = null; }, /图片字段/],
    [({ qs }) => { qs[1].material_id = null; }, /material_id/],
    [({ qs }) => { qs[1].spatial = []; }, /spatial/],
    [({ dir }) => fs.writeFileSync(path.join(dir, 'materials.json'), '[{"external_id":"m","content":"材料"}]'), /不使用材料/],
  ]) fails(mathBatch(t, edit), expected);
});

test('shuliang-5 schema accepts all 20 Fenbi L3 leaves and rejects invented secondary tags', () => {
  const math = FENBI_MODULES.find(m => m.id === 'shuliang').children.find(g => g.name === '数学运算');
  assert.equal(math.children.length, 20);
  const item = mathItem(mathFaces[0], 0);
  const check = tag => validateMathQuestion({ ...item, tags: [...item.tags, '数量关系-数学运算-' + tag] });
  for (const { name } of math.children) {
    assert.deepEqual(check(name).errors, [], name);
    assert.deepEqual(check(name + '-@考法').errors, [], name);
  }
  assert.match(check('虚构问题').errors.join(), /规范三级/);
});

test('shuliang-5 rejects clustered official settings, all B/C and fewer than three letters', t => {
  const withAnswers = letters => mathBatch(t, ({ qs }) => {
    qs.forEach((q, i) => { q.answer = letters[i]; });
  });
  fails(withAnswers('BCCBC'), /至少 1 题选 A 或 D/);
  fails(withAnswers('AADDD'), /至少覆盖 3 个不同字母/);
  passes(withAnswers('BCCBA'));
  passes(withAnswers('BCCBD'));
  for (const starts of [['某市', '某市'], ['某区', '某街道', '某县'], ['数字政府', '数字政府']]) {
    fails(mathBatch(t, ({ qs }) => starts.forEach((s, i) => { qs[i].stem = s + qs[i].stem; })), /STYLE_TOO_TEMPLATE.*市政/);
  }
  passes(mathBatch(t, ({ qs }) => { qs[0].stem = '某市' + qs[0].stem; }));
  passes(mathBatch(t, ({ qs }) => { qs[0].stem = '某市场' + qs[0].stem; qs[3].stem = '某市场' + qs[3].stem; }));
});

test('shuliang-5 checks 120/145 boundaries, direct openings, blank quality, bare templates and explanations', t => {
  const sized = n => '甲'.repeat(n - 4) + '（ ）箱。';
  assert.deepEqual(passes(mathBatch(t, ({ qs }) => { qs[0].stem = sized(120); })).warnings, []);
  for (const n of [121, 145]) {
    assert.match(passes(mathBatch(t, ({ qs }) => { qs[0].stem = sized(n); })).warnings[0].msg, /120/);
  }
  const item = mathItem(mathFaces[0], 0);
  const errors = fields => validateMathQuestion({ ...item, ...fields }).errors.join('\n');
  for (const stem of [sized(146), '为了进一步推动乡村振兴，' + item.stem, '为落实绿色发展要求，' + item.stem,
    '在高质量发展的背景下，' + item.stem, '随着数字经济的发展，' + item.stem,
    '道路长100米，两端都种树，每隔5米种一棵树，共种（ ）棵树。',
    '浓度为20%的盐水240克，加入清水后浓度为10%，加入了（ ）克清水。',
    '240克浓度为20%的盐水，加入（ ）克水后浓度为10%。',
    '6人排成一排，其中甲乙丙3人必须相邻，共有（ ）种排法。',
    '钟敲3下用4秒，敲6下需要（ ）秒。']) assert.match(errors({ stem }), /STYLE_TOO_TEMPLATE/, stem);
  for (const blank of ['()', '（）', '( )', '？', '（？）', '___', '（ ）（ ）', '（\n）', '']) {
    assert.match(errors({ stem: item.stem.replace('（ ）', blank) }), /空位/);
  }
  for (const explanation of ['', 'A', '答案为B。', '解析略', '作为一个AI，让我们一步一步分析。', '本题考查比例关系。', '解'.repeat(181)]) {
    assert.match(errors({ explanation }), /解析/);
  }
  assert.equal(errors({ stem: '三角形花坛三边长分别为6米、8米、10米，三个顶点都要栽树，每隔2米栽一棵树，需（ ）棵树。' }), '');
});

test('shuliang-5 rejects spaces between Chinese characters and digits only on AI stems and options', () => {
  const item = mathItem(mathFaces[3], 3);
  const reason = '汉字与阿拉伯数字之间不加空格';
  for (const q of [
    { ...item, stem: item.stem.replace('成本8元', '成本 8元') },
    { ...item, stem: item.stem.replace('成本8元', '成本8 元') },
    { ...item, options: numericOptions(['96 元', '120元', '144元', '240元']) },
  ]) {
    assert.deepEqual(validateMathQuestion(q).errors, ['STYLE_TOO_TEMPLATE ' + reason]);
    const replay = validateMathReference(q);
    assert.deepEqual(replay.errors, []);
    assert.deepEqual(replay.warnings, [reason]);
  }
  assert.deepEqual(validateMathQuestion({
    ...item, stem: item.stem.replace('成本8元', '$\\text{成本 8 元}$'),
    options: numericOptions(['$\\text{96 元}$', '120元', '144元', '240元']),
  }).errors, []);
});

test('shuliang-5 rejects zero-padded integers before Chinese units in AI stems', () => {
  const item = mathItem(mathFaces[2], 2);
  const question = distance => ({ ...item, stem: '全程' + distance + '，用时2.5小时，平均每小时行驶（ ）千米。' });
  for (const distance of ['4.0千米', '14.00千米']) {
    const q = question(distance);
    assert.match(validateMathQuestion(q).errors.join(), /整数不写凑位小数/);
    const replay = validateMathReference(q);
    assert.deepEqual(replay.errors, []);
    assert.match(replay.warnings.join(), /整数不写凑位小数/);
  }
  for (const distance of ['4千米', '0.8千米', '$\\text{4.0千米}$']) {
    assert.deepEqual(validateMathQuestion(question(distance)).errors, [], distance);
  }
});

test('shuliang-5 distinguishes separation constraints from bare grouping', () => {
  const item = mathItem(mathFaces[4], 4);
  const check = condition => validateMathQuestion({
    ...item, stem: '6人排成一排，' + condition + '，共有（ ）种排法。',
  }).errors;
  for (const constraint of [
    '丙丁互不相邻', '丙丁不相邻', '丙丁不可相邻', '丙丁不要相邻', '丙丁不许相邻',
    '丙丁不站在一起', '丙丁不排在一起', '丙丁不挨在一起', '丙丁不紧挨', '丙丁不紧挨在一起',
    '丙不与丁相邻', '丙不和丁相邻', '丙丁不准相邻', '丙丁不允许相邻', '丙丁不能相邻', '丙丁不得相邻',
  ]) {
    assert.deepEqual(check(constraint), [], constraint);
    assert.deepEqual(check('甲乙必须相邻，' + constraint), [], constraint);
  }
  assert.deepEqual(check('甲乙必须站在一起，丙丁不站在一起'), []);
  for (const condition of ['必须相邻', '站在一起', '排在一起', '挨在一起', '紧挨']) {
    assert.match(check('甲乙' + condition).join(), /裸捆绑/, condition);
  }
});

test('shuliang-5 detects bare dilution across mass and volume units', () => {
  const item = mathItem(mathFaces[0], 0);
  for (const unit of ['mL', 'ml', 'L', '千克', 'kg', '克', '毫升', '升', 'g']) {
    const stem = '浓度为20%的盐水加入（ ）' + unit + '水后，浓度变为10%。';
    assert.match(validateMathQuestion({ ...item, stem }).errors.join(), /裸浓度/, unit);
  }
});

test('shuliang-5 compares exact values with and without units, checks unit placement and normalized duplicates', t => {
  const item = mathItem(mathFaces[0], 0);
  const plain = '昨日水位相对警戒线的高度为（ ）。';
  const check = (values, stem = item.stem) => validateMathQuestion({ ...item, stem, options: numericOptions(values) });
  for (const [values, stem, expected] of [
    [['1', '10', '2', '20'], item.stem, /单调/],
    [['-2.5米', '-3米', '0米', '1米'], plain, /单调/],
    [['50%', '25%', '30%', '10%'], plain, /单调/],
    [['10', '10.0', '12', '13'], item.stem, /重复/],
    [['1米', '１.００米', '3米', '4米'], plain, /重复/],
    [['星期一', '星期二', '星 期 二', '星期三'], plain, /重复/],
    [['1米', '2米', '3', '4米'], plain, /单位/],
    [['1米', '2米', '3米', '4厘米'], plain, /单位/],
    [['1箱', '2箱', '3箱', '4箱'], item.stem, /重复标注/],
    [['1', '2', '3', '4'], plain, /单位/],
    [['1', '2', '3', '4（正确答案）'], item.stem, /提示/],
    [['1', '2', '', '4'], item.stem, /非空/],
  ]) assert.match(check(values, stem).errors.join('\n'), expected);
  const exact = check(['−1.5米', '0米', '0.333333333333333333米', '$\\frac{1}{3}$米'], plain);
  assert.deepEqual(exact.errors, []);
  assert.equal(exact.order, 'ascending');
  assert.equal(check(['10%', '9%', '8%', '7%'], plain).order, 'descending');
  const times = ['1小时', '2小时', '3小时', '4小时'];
  for (const suffix of ['后到达', '才能到达']) {
    assert.deepEqual(check(times, '货车还需行驶（ ）' + suffix + '。').errors, []);
  }
  assert.match(check(times, '货车在（ ）小时后到达。').errors.join(), /重复标注/);
  fails(mathBatch(t, ({ qs }) => { qs[0].options = numericOptions(['15', '20', '25', '10']); }), /单调/);
});

test('shuliang-5 distinguishes units after the blank from time clauses and pure numbers', () => {
  const item = mathItem(mathFaces[0], 0);
  const check = (stem, unit = '') => validateMathQuestion({
    ...item, stem, options: numericOptions([80, 90, 100, 110].map(n => n + unit)),
  }).errors;
  for (const [stem, unit] of [
    ['货车将在（ ）之后出发。', '分钟'], ['货车应在（ ）之前出发。', '小时'],
    ['货车能在（ ）以内到达。', '分钟'], ['货车能在（ ）之内到达。', '分钟'],
    ['货车还需（ ）的时间。', '分钟'], ['货车还需行驶（ ）的路程。', '米'],
  ]) {
    assert.deepEqual(check(stem, unit), [], stem);
    assert.match(check(stem).join(), /标明单位/, stem);
  }
  assert.deepEqual(check('算式16×5等于（ ）。'), []);
  assert.deepEqual(check('这个三位数最大是（ ）。'), []);
  assert.deepEqual(check('该自然数最小为（ ）。'), []);
  assert.deepEqual(check('这个自然数的最小值为（ ）。'), []);
  assert.match(check('商品售价等于（ ）。').join(), /标明单位/);
  for (const cue of ['比值等于', '最大数为', '最小数是', '平均数约为', '自然数为', '整数是',
    '奇数为', '偶数为', '两位数为', '三位数为', '四位数为', '第10项为', '之和等于', '之差为',
    '之积为', '乘积是', '余数为', '整数最大值为', '比值最小值是', '自然数至少为', '余数至多为']) {
    assert.deepEqual(check('满足条件的' + cue + '（ ）。'), [], cue);
  }
});

test('shuliang-5 treats 时 introducing a clause as unitless regardless of the options', () => {
  const item = mathItem(mathFaces[3], 3);
  const check = (stem, values) => validateMathQuestion({ ...item, stem, options: numericOptions(values) }).errors;
  const prices = ['80', '90', '100', '110'];
  for (const stem of [
    '售价为（ ）时销量最高。', '定价为（ ）时收益最大。',
    '售价定为（ ）时利润最大。', '售价为（ ）时，利润最大。', '售价为（ ）时候销量最高。',
    '售价为（ ）时总利润最高。', '售价为（ ）时可获利最多。', '售价为（ ）时甲店收入最多。',
    '当售价为（ ）时销量最高。', '在售价是（ ）时销量最高。', '售价降为（ ）时销量最高。',
    '售价提为（ ）时销量最高。', '售价达到（ ）时销量最高。', '销量最高是在售价定为（ ）时。',
    '售价为（ ）时开始盈利。', '售价达到（ ）时开始降价。', '售价是（ ）时结束促销。',
  ]) {
    assert.match(check(stem, prices).join(), /标明单位/, stem);
    assert.deepEqual(check(stem, prices.map(n => n + '元')), [], stem);
  }
  for (const values of [
    ['5天', '6天', '7天', '8天'], ['1小时', '2小时', '3小时', '4小时'],
    ['10分钟', '20分钟', '30分钟', '40分钟'],
  ]) {
    for (const stem of [
      '当工期缩短为（ ）时，利润达到最大。', '工期缩短为（ ）时收益最大。',
      '工期为（ ）时成本最低。', '工期改为（ ）时收益最大。',
      '工期延长为（ ）时成本最低。', '充电时长为（ ）时效率最高。',
    ]) assert.deepEqual(check(stem, values), [], stem + values[0]);
  }
});

test('shuliang-5 requires option units for duration comparisons and compound words starting with 时', () => {
  const item = mathItem(mathFaces[1], 1);
  const check = (stem, unit = '') => validateMathQuestion({
    ...item, stem, options: numericOptions([1, 2, 3, 4].map(n => n + unit)),
  }).errors;
  const comparisons = [
    '降到', '降至', '升到', '升至', '涨到', '涨至', '提到', '提至', '减到', '减至', '增到', '增至',
    '调到', '调至', '缩到', '缩至', '缩短到', '缩短至', '延长到', '延长至', '达到', '达至',
    '等于', '高于', '低于', '大于', '小于', '多于', '少于', '不高于', '不低于', '不大于', '不小于',
    '不多于', '不少于', '超过', '不足', '满', '达',
  ];
  for (const stem of [
    ...comparisons.flatMap(cue => [`充电时长${cue}（ ）时效率最高。`, `充电时长${cue}（ ）时开始降功率。`]),
    '充电时长为（ ）时开始降功率。', '工期延长为（ ）时开始验收。', '充电时间为（ ）时效率最高。',
    '货车在（ ）时间内到达。', '客车于（ ）时段内发车。',
  ]) {
    assert.match(check(stem).join(), /标明单位/, stem);
    assert.deepEqual(check(stem, '小时'), [], stem);
  }
  for (const stem of [
    '计时器在（ ）时刻归零。', '货车在（ ）时候出发。',
    '两台机器在（ ）时长内完成任务。', '货车在（ ）时速下行驶。',
  ]) assert.match(check(stem).join(), /标明单位/, stem);
});

test('shuliang-5 only flags repeated clock hours for 时 and 小时 options', () => {
  const item = mathItem(mathFaces[2], 2);
  const check = (stem, unit = '') => validateMathQuestion({
    ...item, stem, options: numericOptions([8, 9, 10, 11].map(n => n + unit)),
  }).errors;
  for (const stem of [
    '货车在（ ）时出发。', '小高在（ ）时出发。', '上午（ ）时出发。', '每天（ ）时发车。', '发车时间为每天（ ）时。',
    '上午（ ）时甲乙相遇。', '上午（ ）时，甲车出发。', '次日（ ）时，甲车出发。',
    '发车时间为（ ）时。', '发车时刻是（ ）时。', '货车在（ ）时才到达。',
    '会议持续到（ ）时。', '会议延至（ ）时。', '货车从（ ）时起限行。',
    '货车于（ ）时30分到达。', '货车（ ）时30分到达。', '客车（ ）时整发车。', '商场（ ）时关门。',
    '货车在（ ）时到达。', '客车（ ）时30分出发。', '会议时间为（ ）时半。', '出发时间是（ ）时。',
    '营业时间为（ ）时开始。', '会议推迟至（ ）时。', '会议定于（ ）时。', '明早（ ）时集合。',
  ]) {
    for (const unit of ['', '天', '日', '分钟', '秒', '周', '月', '年']) assert.deepEqual(check(stem, unit), [], stem + unit);
    for (const unit of ['时', '小时']) assert.match(check(stem, unit).join(), /重复标注/, stem + unit);
  }
  assert.deepEqual(check('货车于（ ）时（ ）分到达。'), ['STYLE_TOO_TEMPLATE 题干须有且仅有一个全角空位（ ）']);
});

test('shuliang-5 compares signed and mixed LaTeX fractions and stops at a zero denominator', () => {
  const item = mathItem(mathFaces[0], 0);
  const check = values => validateMathQuestion({ ...item, options: numericOptions(values) });
  const exact = check(['-$\\frac{1}{2}$', '$\\tfrac{1}{2}$', '$10\\frac{10}{11}$', '11']);
  assert.deepEqual(exact.errors, []);
  assert.equal(exact.order, 'ascending');
  for (const [left, right] of [['-$\\frac{1}{2}$', '-0.5'], ['$\\tfrac{1}{2}$', '0.5'],
    ['$10\\frac{10}{11}$', '$\\frac{120}{11}$']]) {
    assert.match(check([left, right, '12', '13']).errors.join(), /重复/, left);
  }
  assert.match(check(['\\tfrac{1}{2}', '1', '2', '3']).errors.join(), /行内公式/);
  const invalid = check(['1', '$\\frac{0}{0}$', '2', '3']);
  assert.deepEqual(invalid.errors, ['STYLE_TOO_TEMPLATE 分母不能为 0']);
  assert.equal(invalid.order, undefined);
});

const fraction = (a, b) => '$\\frac{' + a + '}{' + b + '}$';
const probabilityValues = [fraction(1, 6), fraction(1, 3), fraction(1, 2), fraction(2, 3)];

function checkProbability(stem, values = probabilityValues) {
  const item = mathItem(['排列组合与概率', '概率问题', stem, values, 'A', '按等可能的结果计数。'], 4);
  return validateMathQuestion(item).errors;
}

test('shuliang-5 checks probability givens independently of the quantity requested', () => {
  const counts = ['2', '3', '4', '5'];
  const third = fraction(1, 3);
  for (const stem of [
    '从9个球中任取1个，抽中红球的概率为' + third + '，则共有（ ）个红球。',
    '每次投篮的命中率为' + third + '，要使至少命中一次的概率超过一半，至少投（ ）次。',
    '抽签选出1人，每人入选的概率为' + third + '，则共有（ ）人参加。',
    '从9个球中任取1个，抽中红球的概率为' + third + '，则红球数为（ ）。',
  ]) {
    assert.deepEqual(checkProbability(stem, counts), [], stem);
    assert.match(checkProbability(stem.replace(third, '0.3'), counts).join(), /单次概率/, stem);
  }
  assert.match(checkProbability('投篮命中率为0.3，平均每10次命中（ ）次。', counts).join(), /单次概率/);
  assert.deepEqual(checkProbability('抽签中奖概率为（ ）人中有1人中奖。', counts), []);
  assert.deepEqual(checkProbability('中奖概率为' + fraction(1, 2) + '，则奖金为（ ）。',
    ['2元', '3元', '4元', '5元']), []);
  assert.match(checkProbability('中奖概率为' + fraction(1, 2) + '，则奖金为（ ）。', counts).join(), /标明单位/);
});

test('shuliang-5 requires reduced answers for approximate and range probability questions', () => {
  for (const stem of [
    '两人同时中奖的概率最接近（ ）。', '与甲中奖的概率最接近的是（ ）。',
    '两人同时中奖的几率约等于（ ）。', '两人同时中奖的可能性在（ ）范围内。',
    '两人同时中奖的概率落在（ ）的范围内。', '当中奖概率为（ ）时，活动收支平衡。', '中奖概率为（ ）时举办活动。',
  ]) {
    assert.deepEqual(checkProbability(stem), [], stem);
    const decimals = ['0.1', '0.2', '0.3', '0.4'];
    assert.match(checkProbability(stem, decimals).join(), /概率选项/, stem);
    assert.match(validateMathReference({ stem, options: numericOptions(decimals) }).errors.join(), /概率选项/, stem);
  }
});

test('shuliang-5 requires reduced fractions for qualified probabilities, comparisons and sums', () => {
  const percentages = ['10%', '20%', '30%', '40%'];
  for (const stem of [
    '两台机器独立运转，至少一台故障的概率至少为（ ）。', '甲中奖的概率比乙高（ ）。',
    '甲乙两人各自中奖的概率之和为（ ）。', '甲乙两人各自中奖的概率之差最多为（ ）。',
    ...['至多为', '最多是', '最少为', '最大为', '最小是', '最高为', '最低为', '恰好为', '正好是',
      '不低于', '不高于', '不大于', '不小于', '不超过', '不少于', '大于', '小于', '高于', '低于',
      '超过', '约为', '达', '达到', '比乙低', '比原来多', '比上次少']
      .map(phrase => '甲中奖的概率' + phrase + '（ ）。'),
  ]) {
    assert.deepEqual(checkProbability(stem), [], stem);
    assert.match(checkProbability(stem, percentages).join(), /概率选项/, stem);
  }
  for (const unit of ['个', '次', '人', '元']) {
    const stem = '中奖概率至少为（ ）' + unit + '中有1' + unit + '中奖。';
    assert.deepEqual(checkProbability(stem, ['2', '3', '4', '5']), [], stem);
  }
});

test('shuliang-5 requires reduced fractions for probability extrema with or without 的', () => {
  for (const cue of ['最大值', '最小值', '的最大值', '的最小值', '的最大', '的最小']) {
    const stem = `甲中奖的概率${cue}为（ ）。`;
    assert.deepEqual(checkProbability(stem), [], stem);
    assert.match(checkProbability(stem, ['0.1', '0.2', '0.3', '0.4']).join(), /概率选项/, stem);
    assert.match(checkProbability(stem, ['10%', '20%', '30%', '40%']).join(), /概率选项/, stem);
  }
});

test('shuliang-5 rejects percent and per mille signs after probability blanks even with reduced fractions', () => {
  for (const unit of ['%', '％', '‰']) {
    assert.match(checkProbability('甲中奖的概率为（ ）' + unit + '。').join(), /概率/, unit);
    assert.deepEqual(checkProbability('产品的抽检比例为（ ）' + unit + '。', ['1', '2', '3', '4']), [], unit);
  }
  for (const [stem, values] of [
    ['甲中奖的概率最大值为（ ）%。', probabilityValues],
    ['甲中奖的概率的最大值为（ ）％。', probabilityValues],
    ['甲中奖的概率最小值为（ ）‰。', ['1', '2', '3', '4']],
  ]) {
    assert.match(checkProbability(stem, values).join(), /空位后不得加/, stem);
    const replay = validateMathReference({ stem, options: numericOptions(values) });
    assert.deepEqual(replay.errors, [], stem);
    assert.match(replay.warnings.join(), /空位后不得加/, stem);
  }
});

test('shuliang-5 checks pre-nominal probabilities even when the question asks for a count', () => {
  for (const given of ['每次有0.3的概率中奖', '每次有30%的几率中奖', '每次有' + fraction(2, 6) + '的可能性中奖',
    '故障有0.3的发生率', '零件有80%的合格率', '每次有0.3的命中率', '试验有30%的成功率']) {
    const stem = given + '，则连续两次成功的概率为（ ）。';
    assert.match(checkProbability(stem).join(), /单次概率/, given);
  }
  const counts = mathItem(mathFaces[0], 0);
  for (const stem of ['每次有0.3的命中率，投篮200次平均命中（ ）次。', '零件有80%的合格率，150件中平均有（ ）件合格。']) {
    assert.match(validateMathQuestion({ ...counts, stem }).errors.join(), /单次概率/, stem);
  }
  assert.deepEqual(checkProbability('每次有' + fraction(1, 2) + '的概率中奖，连续两次中奖的概率为（ ）。'), []);
});

test('shuliang-5 excludes ratios, measurements and counts from probability givens', () => {
  assert.deepEqual(checkProbability('甲中奖的概率是乙的1.5倍，甲中奖的概率为（ ）。'), []);
  assert.deepEqual(checkProbability('中奖概率为' + fraction(1, 3) + '且奖品价值1.5万元，连续两次中奖的概率为（ ）。'), []);
  for (const condition of ['奖金为1.25元', '耗时1.25小时', '耗时1.25分钟', '得1.25分', '重1.25千克',
    '重1.25吨', '长1.25米', '奖金翻至原来的1.25倍', '单价为1.25万', '长1.25千米', '长1.25公里',
    '长1.25厘米', '长1.25毫米', '重1.25克', '装入1.25升', '装入1.25毫升', '耗时1.25秒',
    '耗时1.25天', '耗时1.25日', '耗时1.25周', '耗时1.25月', '耗时1.25年',
    '面积为1.25平方米', '体积为1.25立方米', '面积为1.25公顷', '面积为1.25亩',
    '重1.25kg', '重1.25g', '装入1.25mL', '装入1.25ml', '装入1.25L', '长1.25km', '长1.25cm', '长1.25mm']) {
    const stem = '试验成功的概率在' + condition + '时达到最大，则最大成功概率为（ ）。';
    assert.deepEqual(checkProbability(stem), [], condition);
  }
  for (const unit of ['人', '名', '个', '件', '台', '辆', '棵', '次', '种', '项', '张', '页', '道', '场']) {
    const stem = '试验成功的概率为' + fraction(1, 3) + '且平均每组有1.5' + unit + '，两组均成功的概率为（ ）。';
    assert.deepEqual(checkProbability(stem), [], unit);
  }
});

test('shuliang-5 separates probability from counting and requires reduced fractions for givens and options', t => {
  const good = probabilityValues;
  const stem = '两台机器独立运转，发生故障的概率分别为' + good[1] + '和' + good[2] + '，则两台都发生故障的概率为（ ）。';
  const prob = mathItem(['排列组合与概率', '概率问题', stem, good, 'A', '独立事件的概率相乘，得' + good[0] + '。'], 4);
  passes(mathBatch(t, ({ qs }) => { qs[4] = prob; }));
  assert.deepEqual(validateMathQuestion({ ...prob, stem: '每台机器重1.5吨。' + stem }).errors, []);
  for (const [values, expected] of [
    [['10%', '20%', '30%', '40%'], /最简分数/],
    [['0.1', '0.2', '0.3', '0.4'], /最简分数/],
    [[fraction(2, 12), ...good.slice(1)], /最简分数/],
    [[...good.slice(0, 3), fraction(3, 2)], /最简分数/],
    [[fraction(1, 0), ...good.slice(1)], /分母/],
    [[good[0], good[1], good[3], good[2]], /单调/],
    [[good[0], good[1], good[2], '0.50'], /重复/],
    [['\\frac{1}{6}', ...good.slice(1)], /行内公式/],
  ]) {
    const result = validateMathQuestion({ ...prob, options: numericOptions(values) });
    assert.match(result.errors.join('\n'), expected);
  }
  for (const given of ['0.3', '30%', fraction(2, 6)]) {
    fails(mathBatch(t, ({ qs }) => { qs[4] = { ...prob, stem: stem.replace(good[1], given) }; }), /单次概率/);
  }
});

test('shuliang-5 reference replay preserves original order and still rejects malformed questions', () => {
  const content = '甲、乙两队分装货物，乙队分装了（ ）箱。';
  const options = numericOptions(['15', '20', '25', '10']);
  const result = validateMathReference({ content, options: JSON.stringify(options) });
  assert.deepEqual(result.errors, []);
  assert.equal(result.order, 'unordered');
  assert.match(validateMathReference({ content, options: '{' }).errors.join(), /JSON/);
  for (const fields of [
    { content: '甲队完成了（ ）（ ）箱。' }, { correct_answer: 'E' }, { options: options.slice(1) },
    { options: numericOptions(['1', '1.0', '2', '3']) }, { options: numericOptions(['1', '2箱', '3', '4']) },
  ]) assert.ok(validateMathReference({ content, options, ...fields }).errors.length);
});

test('shuliang-5 CLI scaffolds the manifest, imports five questions once and preserves their primary tags', t => {
  const db = testTextImport(t, 'shuliang-5', questions => {
    questions.forEach((q, i) => {
      const expected = mathItem(mathFaces[i], i);
      assert.equal(q.topic_type, expected.topic_type);
      assert.deepEqual(q.tags, expected.tags);
      Object.assign(q, { stem: expected.stem, options: expected.options, answer: expected.answer, explanation: expected.explanation });
    });
  });
  const temp = new Database(db, { readonly: true });
  const stored = temp.prepare('SELECT category, sub_category, tags FROM questions WHERE batch_id = ? ORDER BY external_id')
    .raw().all(mathManifest.batch_id);
  temp.close();
  assert.deepEqual(stored, mathFaces.map(([, leaf]) => ['数量关系', '数学运算', JSON.stringify(['数量关系-数学运算-' + leaf])]));
});

if (process.env.SHULIANG_REFERENCE_DB) {
  test('shuliang-5 Guangdong replay', t => {
    const rows = spawnSync('python3', ['-c', `
import json, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True)
db.row_factory = sqlite3.Row
query = """SELECT id, year, content, options, correct_answer, explanation
           FROM reference_questions WHERE sub_category='数学运算' AND region LIKE '%广东%'"""
print(json.dumps([dict(row) for row in db.execute(query)], ensure_ascii=False))
db.close()
`, process.env.SHULIANG_REFERENCE_DB], { encoding: 'utf8' });
    assert.equal(rows.status, 0, rows.stderr);
    const results = JSON.parse(rows.stdout).map(row => ({ id: row.id, ...validateMathReference(row) }));
    assert.ok(results.length >= 84, '广东数学运算真题样本不足 84 道');
    const rejected = results.filter(r => r.errors.length);
    const unordered = results.filter(r => r.order === 'unordered').map(r => r.id);
    const count = order => results.filter(r => r.order === order).length;
    t.diagnostic((results.length - rejected.length) + '/' + results.length + ' pass, ' + rejected.length
      + ' false positives. 升序 ' + count('ascending') + '，降序 ' + count('descending')
      + '，原卷乱序 ID [' + unordered.join(', ') + ']');
    assert.deepEqual(rejected, []);
  });
}

// 言语结构样例。细节判断按真题库独立计数，标签保留粉笔的片段阅读路径。
const yanyuManifest = read('../yanyu-5.manifest.json');
const yanyuFaces = [
  ['逻辑填空', '逻辑填空-语境分析', '从一处虫眼看出整批木料的受潮程度，老师傅善于________。填入画横线处最恰当的一项是（ ）。',
    ['见微知著', '明察秋毫', '洞若观火', '一目了然'], 'A', '由局部推知整体，见微知著比侧重观察细致的明察秋毫更贴切。'],
  ['逻辑填空', '逻辑填空-语境分析', '整理旧谱，既要________不同版本的差异，又要________曲调流变的线索。',
    ['辨别 梳理', '辨认 整顿', '判别 清点', '鉴别 整修'], 'A', '差异需要辨别，零散的线索需要梳理。'],
  ['片段阅读', '片段阅读-中心理解题', '同一首诗，幼时读到的是乡间风物，离乡后读到的却是思念。这段文字意在说明（ ）。',
    ['诗歌重在写景', '阅历影响读者对诗歌的理解', '故乡的风物最能打动人', '离乡才会读诗'], 'B', '诗句相同，生活经历改变了读诗的感受。'],
  ['细节判断', '片段阅读-细节判断题', '试验组夜间开灯，白天与对照组一样接受自然光。文段明确提到（ ）。',
    ['对照组夜间开灯', '光照促进生长', '两组白天都接受自然光', '两组的光照时长相同'], 'C', '白天光源相同，文中没有交代生长结果。'],
  ['语句表达', '语句表达-语句填空题', '清晨，渡口还没有船靠岸。________。等到缆绳系好，摊主才开始招呼客人。以下句子填入横线处最恰当的是（ ）。',
    ['岸边已经挤满了下船的乘客', '集市渐渐散去', '最后一班船离开了', '雾里传来了渐近的汽笛声'], 'D', '汽笛由远及近，承接未靠岸并引出系缆。'],
];
function yanyuItem([sub_category, tag, stem, values, answer, explanation], i) {
  return {
    external_id: yanyuManifest.batch_id + '-Q00' + (i + 1), category: '言语理解与表达', sub_category,
    question_type: 'single', tags: ['言语理解与表达-' + tag], stem, options: numericOptions(values), answer, explanation,
  };
}

function yanyuBatch(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'yanyu-5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = structuredClone(yanyuManifest);
  const qs = yanyuFaces.map(yanyuItem);
  edit({ m, qs, dir, constraints: m.generation.batch_constraints });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(m));
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(qs));
  return dir;
}

test('yanyu-5 accepts all three mixes, optional zero detail count and arbitrary slot order', t => {
  assert.deepEqual(passes(yanyuBatch(t)).warnings, []);
  for (const face of [
    ['片段阅读', '片段阅读-标题填入题', '一封家书串起三代人的迁徙经历。最适合作为标题的是（ ）。',
      ['纸短情长', '家书里的迁徙史', '书信的演变', '故乡的邮局'], 'B', '标题须兼顾家书和三代人的迁徙。'],
    ['语句表达', '语句表达-接语选择题', '村民知道哪口井最甜。水的甜味从何而来？接下来最可能介绍（ ）。',
      ['村庄的位置', '井水口感的成因', '村民的取水习惯', '水井分布'], 'B', '下文应回应末句对甜味来源的追问。'],
  ]) {
    for (const zero of [true, false]) {
      passes(yanyuBatch(t, ({ qs, constraints }) => {
        if (zero) constraints.subtype_mix.细节判断 = 0;
        else delete constraints.subtype_mix.细节判断;
        constraints.subtype_mix[face[0]]++;
        qs[3] = yanyuItem(face, 3);
        qs[0].tags[0] += '-@对应关系';
        qs.reverse().forEach((q, i) => { q.external_id = yanyuManifest.batch_id + '-Q00' + (i + 1); });
      }));
    }
  }
});

test('yanyu-5 validates the exact pipeline, metadata, declared mix and realized counts', t => {
  for (const [edit, expected] of [
    [({ m }) => { m.batch_id = 'ai-luoji5-20261218-set01'; }, /ai-yanyu5/],
    [({ m }) => { m.batch_id = 'ai-yanyu5-20260230-set01'; }, /日期须有效/],
    [({ m }) => { m.generation.pipeline += '-other'; }, /style_marker/],
    [({ m }) => { m.generation = { pipeline: 'other', style_marker: 'legacy' }; }, /不允许有 sub_category/],
    [({ m }) => { m.module = '言语理解'; }, /module/],
    [({ m }) => { m.source = '广东省考行测-言语理解与表达-20261217'; }, /source/],
    [({ m }) => { m.kind = 'manual'; }, /kind/],
    [({ m }) => { m.year++; }, /year/],
    [({ m }) => { m.region = '广东-省直'; }, /region/],
    [({ constraints }) => { constraints.question_count--; }, /question_count/],
    [({ constraints }) => { delete constraints.subtype_mix; }, /subtype_mix/],
    [({ constraints }) => { constraints.subtype_mix.细节判断 = '1'; }, /subtype_mix/],
    [({ constraints }) => { constraints.subtype_mix.中心理解 = 0; }, /subtype_mix/],
    [({ constraints }) => { constraints.subtype_mix = { 逻辑填空: 2, 片段阅读: 1, 语句表达: 2 }; }, /与 subtype_mix 不符/],
    [({ qs }) => qs.pop(), /恰好 5/],
    [({ qs }) => qs.push(qs[0]), /恰好 5/],
    [({ qs }) => { qs[0].category = '数量关系'; }, /category 须为 言语理解与表达/],
    [({ qs }) => { qs[0].sub_category = '成语填空'; }, /sub_category 须为逻辑填空/],
    [({ qs }) => { qs[2].sub_category = '细节判断'; }, /主标签一致/],
    [({ qs }) => { qs[3].tags = qs[2].tags; }, /主标签一致/],
    [({ qs }) => { qs[4].tags = ['言语理解与表达-语句表达-虚构题']; }, /规范三级/],
    [({ qs }) => { qs[0].tags.push('数量关系-数学运算-工程问题'); }, /规范三级/],
    [({ qs }) => { qs[1].external_id = 'Q002'; }, /external_id/],
    [({ qs }) => { qs[0].question_type = 'multi'; }, /single/],
    [({ qs }) => { qs[0].difficulty = null; }, /difficulty/],
    [({ qs }) => { qs[2].options[0].images = ['images/a.svg']; }, /只允许文字/],
    [({ qs }) => { qs[2].stem_images = null; }, /图片字段/],
    [({ qs }) => { qs[0].material_id = null; }, /material_id/],
    [({ qs }) => { qs[0].spatial = {}; }, /spatial/],
    [({ dir }) => fs.writeFileSync(path.join(dir, 'materials.json'), '[{"external_id":"m","content":"材料"}]'), /不使用材料/],
  ]) fails(yanyuBatch(t, edit), expected);
  for (const [from, to] of [[0, 2], [2, 0], [2, 3], [4, 2]]) {
    const qs = yanyuFaces.map(yanyuItem);
    qs[from].sub_category = qs[to].sub_category;
    assert.match(validateYanyu5Batch(qs).errors.join(), /2 题逻辑填空/);
  }
});

test('yanyu-5 tags cover the Fenbi verbal leaves, keeping detail separate from main idea', () => {
  const groups = FENBI_MODULES.find(m => m.id === 'yanyu').children;
  for (const group of groups) {
    for (const leaf of group.children) {
      const i = { 逻辑填空: 0, 片段阅读: leaf.name === '细节判断题' ? 3 : 2, 语句表达: 4 }[group.name];
      const q = leaf.name === '语句排序题' ? orderItem(4, 175) : yanyuItem(yanyuFaces[i], i);
      q.tags = [`言语理解与表达-${group.name}-${leaf.name}-@考法`];
      assert.deepEqual(validateYanyu5Question(q).errors, [], leaf.name);
    }
  }
});

test('yanyu-5 rejects duplicate stems, policy clusters, all B/C and fewer than three different letters', t => {
  const withAnswers = letters => yanyuBatch(t, ({ qs }) => qs.forEach((q, i) => { q.answer = letters[i]; }));
  fails(withAnswers('BCCBC'), /至少 1 题选 A 或 D/);
  fails(withAnswers('ADADA'), /至少覆盖 3 个不同字母/);
  passes(withAnswers('BCCBD'));
  passes(withAnswers('ABCCB'));
  fails(yanyuBatch(t, ({ qs }) => { qs[1].stem = ' ' + qs[0].stem.replace(/_+/g, '____'); }), /题干重复/);
  fails(yanyuBatch(t, ({ qs }) => { for (const q of qs.slice(0, 2)) q.stem = '高质量发展' + q.stem; }), /政策口号/);
  fails(yanyuBatch(t, ({ qs }) => {
    ['乡村振兴', '基层治理', '绿美广东'].forEach((term, i) => { qs[i].stem += term; });
  }), /政策口号/);
  passes(yanyuBatch(t, ({ qs }) => { qs[0].stem = '高质量发展' + qs[0].stem; }));
});

test('yanyu-5 requires nonempty text, a Chinese explanation, four distinct keyed choices and a valid answer', () => {
  const q = yanyuItem(yanyuFaces[2], 2);
  const check = patch => validateYanyu5Question({ ...q, ...patch }).errors.join();
  for (const stem of [' ', undefined, 42]) assert.match(check({ stem }), /中文题干/);
  for (const answer of ['E', 'a', 'AC', 'A ', null]) assert.match(check({ answer }), /标答/);
  for (const explanation of [' ', null, 'A', '答案为B。', '略']) assert.match(check({ explanation }), /explanation/);
  for (const options of [null, {}, q.options.slice(1), q.options.toReversed(),
    [null, ...q.options.slice(1)], numericOptions(['甲', '乙', ' ', '丁']),
    [{ ...q.options[0], key: 'C' }, ...q.options.slice(1)]]) {
    assert.match(check({ options }), /非空文字选项/);
  }
  assert.match(check({ options: numericOptions(['甲', ' 甲。', '乙', '丙']) }), /内容重复/);
  assert.match(check({ stem: '本题考查主旨。' + q.stem }), /套话/);
  assert.match(check({ stem: '在信息化的大背景下，' + q.stem }), /套话/);
  assert.match(check({ explanation: '作为一个 AI，' + q.explanation }), /套话/);
  assert.match(check({ options: numericOptions(['甲', '乙', '正确答案：丙', '丁']) }), /提示/);
  assert.match(check({ options: numericOptions(['甲', '乙', '干扰项设计', '丁']) }), /套话/);
});

test('yanyu-5 distinguishes numbered passages from sorting tags, permutations and prompts', () => {
  const passage = '①采样，②记录，③分析，④复核。';
  for (const i of [2, 3, 4]) {
    const q = yanyuItem(yanyuFaces[i], i);
    q.stem = passage + q.stem;
    assert.deepEqual(validateYanyu5Question(q).errors, []);
    assert.deepEqual(validateYanyu5Reference(q).errors, []);
  }
  const q = yanyuItem(yanyuFaces[4], 4);
  const malformed = { ...q, stem: passage };
  const orderTag = '言语理解与表达-语句表达-语句排序题';
  for (const tags of [[orderTag], [...q.tags, orderTag]]) {
    assert.match(validateYanyu5Question({ ...malformed, tags }).errors.join(), /完整排列/);
    assert.match(validateYanyu5Reference({ ...malformed, tags }).errors.join(), /完整排列/);
  }
  for (const prompt of ['请重新排列这些句子。', '排序正确的是（ ）。', '语序最恰当的是（ ）。', '将以上句子重新组合。']) {
    const item = { ...malformed, stem: passage + prompt };
    assert.match(validateYanyu5Question(item).errors.join(), /语句排序题主标签/);
    assert.match(validateYanyu5Reference(item).errors.join(), /完整排列/);
  }
  const reading = yanyuItem(yanyuFaces[2], 2);
  const combinations = numericOptions(['①②', '①③', '①②③', '①②③④']);
  assert.deepEqual(validateYanyu5Question({ ...reading, stem: passage + '其中哪些步骤需要记录？', options: combinations }).errors, []);
  assert.match(validateYanyu5Question({ ...reading, options: orderItem(4, 175).options }).errors.join(), /语句排序须归入/);
});

test('yanyu-5 accepts prose about answers and language models while blocking actual disclosures', () => {
  const q = yanyuItem(yanyuFaces[2], 2);
  const item = {
    ...q, stem: '许多问题没有现成的正确答案。大语言模型能替我们作判断吗？' + q.stem,
    options: numericOptions(['答案是开放而多元的', '正确答案并不唯一', '大语言模型也有局限', '检验仍需实践']),
    explanation: '文段讨论大语言模型的局限，强调没有现成的正确答案。',
  };
  assert.deepEqual(validateYanyu5Question(item).errors, []);
  assert.deepEqual(validateYanyu5Reference(item).errors, []);
  for (const leak of ['本题正确答案是 A', '该题正确选项为Ｂ', '答案：C', '此题答案是D', '正确答案是：B']) {
    assert.match(validateYanyu5Question({ ...q, stem: q.stem + leak }).errors.join(), /答案提示/, leak);
    assert.match(validateYanyu5Question({ ...q, options: numericOptions(['甲', '乙', leak, '丁']) }).errors.join(), /答案提示/, leak);
  }
  for (const meta of ['作为人工智能', '作为大语言模型', '作为一个生成式模型', '本题由AI自动生成']) {
    assert.match(validateYanyu5Question({ ...q, explanation: meta + '，' + q.explanation }).errors.join(), /套话/, meta);
  }
});

test('yanyu-5 exempts short topic dimensions from equal length only in summary questions', () => {
  const q = {
    ...yanyuItem(yanyuFaces[2], 2), stem: '农耕文化能增强文化认同。这段文字主要论述了农耕文化的（ ）。',
    options: numericOptions(['历史沿革', '主要载体', '核心特征', '价值意义']),
  };
  assert.deepEqual(validateYanyu5Question(q).errors, []);
  assert.deepEqual(validateYanyu5Reference(q).warnings, []);
  const tagged = { ...q, tags: [q.tags[0] + '-@概括论述'], stem: '作者谈的是农耕文化的哪一方面？' };
  assert.deepEqual(validateYanyu5Question(tagged).errors, []);
  const longer = prefix => q.options.map(o => ({ ...o, text: prefix + o.text }));
  assert.deepEqual(validateYanyu5Question({ ...q, options: longer('传统') }).errors, []);
  assert.match(validateYanyu5Question({ ...q, options: longer('传统的') }).errors.join(), /等长/);
  assert.match(validateYanyu5Question({ ...q, stem: yanyuFaces[2][2] }).errors.join(), /等长/);
  assert.match(validateYanyu5Question({ ...q, options: numericOptions(['只要甲就乙', '只要乙就丙', '只要丙就丁', '只要丁就甲']) }).errors.join(), /同一句式/);
});

test('yanyu-5 strips only the fill question and keeps blanks after the verb 填入', () => {
  const q = yanyuItem(yanyuFaces[0], 0);
  const body = '登记表须如实填入各项内容，不可含糊或（ ）。';
  assert.deepEqual(validateYanyu5Question({ ...q, stem: '他在表中填入的内容是（ ）。' }).errors, []);
  for (const prompt of ['', '画横线部分最恰当的一项是（ ）。', '依次填入画横线处最恰当的一项是（ ）？',
    '划横线处最恰当的是( )?', '填入最恰当的一项是：（ ）。']) {
    const stem = body + prompt;
    assert.deepEqual(validateYanyu5Question({ ...q, stem }).errors, [], prompt);
    assert.deepEqual(validateYanyu5Reference({ ...q, stem }).errors, [], prompt);
    assert.match(validateYanyu5Question({ ...q, stem: stem.replace('或（ ）', '或____（ ）') }).errors.join(), /空数/);
    if (prompt) assert.match(validateYanyu5Question({ ...q, stem: '没有空位。' + prompt }).errors.join(), /空数/);
  }
});

test('yanyu-5 enforces 1–3 individual blanks, word counts and column widths, ignoring the answer bracket', () => {
  const q = yanyuItem(yanyuFaces[0], 0);
  const check = (stem, values) => validateYanyu5Question({ ...q, stem, options: numericOptions(values) }).errors.join();
  const two = ['认真 见微知著', '仔细 一目了然', '耐心 洞若观火', '认真 明察秋毫'];
  const three = two.map((s, i) => s + ' ' + ['审视', '凝视', '端详', '打量'][i]);
  for (const stem of ['甲____乙＿＿＿＿。依次填入画横线处最恰当的是（ ）。', '甲（ ）乙（　）。', '甲________乙____。',
    '甲____乙____。下列选项中最恰当的一项是（ ）。']) {
    assert.equal(check(stem, two), '');
    assert.match(check(stem, three), /空数/);
    assert.match(check(stem, ['真 见微知著', ...two.slice(1)]), /第1空/);
    assert.match(check(stem, ['真， 见微知著', ...two.slice(1)]), /第1空/);
    assert.match(check(stem, ['认真 悉知', ...two.slice(1)]), /第2空/);
    assert.match(check(stem, ['见微知著 认真', ...two.slice(1)]), /第1空.*第2空/);
    assert.match(check(stem, ['认真、见微知著', ...two.slice(1)]), /空格分隔/);
    assert.match(check(stem, ['认真\n见微知著', ...two.slice(1)]), /空格分隔/);
    assert.match(check(stem, [two[1].replace(' ', '　'), ...two.slice(1)]), /重复/);
  }
  assert.equal(check('甲____乙____丙____。', three), '');
  assert.equal(check('甲____乙____丙____。', three.map(s => s.replaceAll(' ', '　'))), '');
  assert.match(check('甲____乙____丙____。', [three[0].replace('审视', '看'), ...three.slice(1)]), /第3空/);
  assert.match(check('甲____乙____丙____丁____。', three.map(s => s + ' 好')), /1–3 空/);
  assert.match(check('没有横线。填入画横线处最恰当的是（ ）。', ['真', '善', '美', '好']), /空数/);
});

function assertYanyuAiRule(item, message) {
  const strict = validateYanyu5Question({ ...item, reference: true, replay: true });
  assert.match(strict.errors.join(), message);
  const replay = validateYanyu5Reference(item);
  assert.deepEqual(replay.errors, []);
  assert.match(replay.warnings.join(), message);
}

test('yanyu-5 rejects majority votes in two or more fill slots regardless of the answer key', () => {
  const q = yanyuItem(yanyuFaces[1], 1);
  const three = { ...q, stem: '甲____乙____丙____。' };
  assertYanyuAiRule({ ...three, options: numericOptions(['辨别 梳理 追溯', '辨认 梳理 追溯', '辨别 整理 追溯', '辨别 梳理 追查']) }, /多数投票/);
  assertYanyuAiRule({ ...three, options: numericOptions(['辨认 整顿 追查', '辨别 梳理 追溯', '辨别 清点 追溯', '辨别 整修 追溯']) }, /多数投票/);
  // 双空均为 3∶1 时至少两项重复，原有结构错误也须保留。
  const duplicate = { ...q, options: numericOptions(['辨别 梳理', '辨别 梳理', '辨认 梳理', '辨别 整理']) };
  assert.match(validateYanyu5Question(duplicate).errors.join(), /多数投票/);
  assert.match(validateYanyu5Reference(duplicate).errors.join(), /重复/);
  for (const values of [
    ['辨别 梳理', '辨认 梳理', '辨别 整理', '辨认 整理'],
    ['辨别 梳理', '辨别 整顿', '辨别 清点', '辨认 整修'],
  ]) assert.deepEqual(validateYanyu5Question({ ...q, options: numericOptions(values) }).errors, []);
});

test('yanyu-5 checks signature AI phrases in stems and options only', () => {
  const q = yanyuItem(yanyuFaces[2], 2);
  for (const phrase of ['向来需要在', '不出在字本身，而在于', '不出在' + '甲'.repeat(16) + '本身，而在于',
    '极少源于', '实则折射出', '很大程度上源于', '替代性的认知结构', '依然在场']) {
    assertYanyuAiRule({ ...q, stem: phrase + q.stem }, /AI 高频套话/);
    assertYanyuAiRule({ ...q, options: numericOptions(['甲', '乙', '丙', phrase]) }, /AI 高频套话/);
  }
  for (const prefix of ['这源于生活。', '不出在本身，而在于', '不出在' + '甲'.repeat(17) + '本身，而在于']) {
    assert.deepEqual(validateYanyu5Question({ ...q, stem: prefix + q.stem, explanation: '很大程度上源于阅历差异。' }).errors, []);
  }
});

test('yanyu-5 checks absolute usage claims, typography and prose alignment as AI rules only', () => {
  const q = yanyuItem(yanyuFaces[0], 0);
  for (const claim of ['不能搭配', '不能用于', '不能修饰', '不能与“人”搭配', '不可用来形容']) {
    assertYanyuAiRule({ ...q, explanation: '该词' + claim + '人物。' }, /绝对化搭配/);
  }
  assert.deepEqual(validateYanyu5Question({ ...q, explanation: '二者侧重不同，在本题语境下前者更贴切。' }).errors, []);
  for (const text of ['近 3年', '3 年来', '第　3次', '3\u00a0条']) assertYanyuAiRule({ ...q, stem: text + q.stem }, /不加空格/);
  const prose = yanyuItem(yanyuFaces[2], 2);
  assertYanyuAiRule({ ...prose, options: numericOptions(['近 2年', '长久以来', '本地', '他们的感受']) }, /不加空格/);
  assertYanyuAiRule({ ...prose, explanation: '第 2句点明原因。' }, /不加空格/);
  for (const i of [2, 3, 4]) {
    assertYanyuAiRule({ ...yanyuItem(yanyuFaces[i], i), options: numericOptions(['第一种', '第二种', '第三种', '第四种']) }, /等长/);
  }
  assertYanyuAiRule({ ...prose, options: numericOptions(['只要读诗就能悟理', '只要读书就能明理', '只要有经历就能读懂诗', '只要念诗就有收获']) }, /同一句式/);
  assertYanyuAiRule({ ...q, options: numericOptions(['知道', '明察秋毫', '洞若观火', '一目了然']) }, /字数/);
});

// 按正文精确造边界。正确项 B 由②开始、①结束，题面末号不等于语序尾句。
function orderItem(count, length) {
  const labels = '①②③④⑤⑥'.slice(0, count);
  const sentences = [...labels].map((label, i) => {
    const chars = Math.floor(length / count) + (i < length % count ? 1 : 0);
    return label + '文'.repeat(chars - 1) + '。';
  });
  const middle = labels.slice(2);
  const values = [middle, [...middle].reverse().join('')].flatMap(s => ['①' + s + '②', '②' + s + '①']);
  return yanyuItem(['语句表达', '语句表达-语句排序题', sentences.join('\n'), values, 'B', '②引出话题，①承接前文。'], 4);
}

test('yanyu-5 requires a shared correct endpoint pair and rejects simultaneous head and tail majorities', () => {
  const q = orderItem(4, 175);
  assert.deepEqual(validateYanyu5Question(q).errors, []);
  const grid = numericOptions(['①②③④', '②①④③', '①②④③', '②①③④']);
  assertYanyuAiRule({ ...q, options: grid }, /首尾组合唯一/);
  const skewed = numericOptions(['②④③①', '②③④①', '②①③④', '③②④①']);
  assertYanyuAiRule({ ...q, options: skewed }, /首句和尾句/);
  const onlyHead = numericOptions(['②④③①', '②③④①', '②①③④', '③②①④']);
  assert.deepEqual(validateYanyu5Question({ ...q, options: onlyHead }).errors, []);
  assertYanyuAiRule({ ...q, options: onlyHead, answer: 'D' }, /首尾组合唯一/);
});

test('yanyu-5 counts only the numbered sentence group at all three exact floors, with prompts on either side', t => {
  for (const [n, floor] of [[4, 175], [5, 200], [6, 220]]) {
    passes(yanyuBatch(t, ({ qs }) => { qs[4] = orderItem(n, floor); }));
    for (const format of [s => s, s => '将以下句子重新排列，顺序最恰当的是（ ）。\n' + s,
      s => s + '\n将以上' + n + '个句子重新排列，最恰当的是（ ）。',
      s => s + '\n这' + '四五六'[n - 4] + '句话的正确顺序是（ ）。',
      s => s + '将以上语句重新组合，最连贯的一项是（ ）。',
      s => s + '\n把下面的句子组成语意连贯的一段话，排序最恰当的一项是（ ）。',
      s => s + '语序最恰当的一项是（ ）。',
      s => s + '排列顺序最恰当的一项是（ ）。',
      s => '将以下语句组成一段话。\n' + s + '\n哪一项衔接最自然？',
      s => s.trimEnd().replace(/。$/, '字') + '\n语序最恰当的一项是（ ）？',
      s => s.trimEnd().replace(/。$/, '字') + '把下面的句子组成一段话，排序最恰当的是哪一项？',
      s => s.trimEnd().replace(/。$/, '字') + '将以上语句重新排列，最恰当的是（ ）。']) {
      const good = orderItem(n, floor);
      assert.deepEqual(validateYanyu5Question({ ...good, stem: format(good.stem) }).errors, []);
      const short = orderItem(n, floor - 1);
      short.stem = format(short.stem.replaceAll('。', '。　 '));
      assert.match(validateYanyu5Question(short).errors.join(), new RegExp('共' + (floor - 1) + '字，句群至少 ' + floor));
      assert.deepEqual(validateYanyu5Reference(short).errors, []);
      assert.match(validateYanyu5Reference(short).warnings.join(), new RegExp('至少 ' + floor));
    }
  }
});

test('yanyu-5 verifies numbered sentences, exact permutations, matching tags and the resolved final sentence', () => {
  const q = orderItem(4, 180);
  const check = patch => validateYanyu5Question({ ...q, ...patch }).errors.join();
  for (const bad of ['①③④', '①②③③', '①②③⑤', '①②③④⑤', '1234', '①②③④。']) {
    const options = [{ key: 'A', text: bad }, ...q.options.slice(1)];
    assert.match(check({ options }), /完整排列/);
    assert.match(validateYanyu5Reference({ ...q, options }).errors.join(), /完整排列/);
  }
  assert.match(check({ options: [q.options[0], { ...q.options[0], key: 'B' }, ...q.options.slice(2)] }), /重复/);
  const scrambled = q.stem.replace(/[②③]/gu, label => label === '②' ? '③' : '②');
  assert.match(check({ stem: scrambled }), /连续编号/);
  assert.match(validateYanyu5Reference({ ...q, stem: scrambled }).errors.join(), /连续编号/);
  for (const stem of [q.stem.replace('③', '②'), q.stem.replace('①', ''), q.stem.replace('③', '⑦'), q.stem + '⑤甲⑥乙⑦丙']) {
    assert.match(check({ stem }), /连续编号/);
  }
  assert.match(check({ stem: q.stem.replace(/①[^②]+/, '①') }), /每个编号/);
  assert.match(check({ tags: ['言语理解与表达-语句表达-语句填空题'] }), /语句排序题主标签/);
  assert.match(check({ stem: q.stem.replace('①', '① 因此，') }), /因此/);
  assert.equal(check({ stem: q.stem.replace('④', '④因此，') }), '');
  assert.equal(check({ stem: q.stem.replace('①文', '①意见因此改变，') }), '');
  const last = { ...q, stem: q.stem.replace('①', '①因此，') };
  assert.deepEqual(validateYanyu5Reference(last).errors, []);
  assert.match(validateYanyu5Reference(last).warnings.join(), /因此/);
});

test('yanyu-5 reference replay preserves whitespace-only blanks and rejects structural damage', () => {
  const row = {
    sub_category: '逻辑填空', content: '手艺  熟练，  不可大意。 依次填入横线处最恰当的是：',
    options: JSON.stringify(numericOptions(['即使  也', '既然 就', '虽然 但', '只要 就'])), correct_answer: 'A',
    explanation: null,
  };
  const original = structuredClone(row);
  const result = validateYanyu5Reference(row);
  assert.deepEqual(result.errors, []);
  assert.match(result.warnings.join(), /仅有空白/);
  assert.deepEqual(row, original);
  assert.match(validateYanyu5Reference({ ...row, options: '{' }).errors.join(), /JSON/);
  const options = JSON.parse(row.options);
  for (const patch of [
    { category: '数量关系' }, { sub_category: '词语' }, { content: '' }, { content: '没有空位。' },
    { content: '仅____一空。' }, { correct_answer: 'E' }, { options: options.slice(1) },
    { options: numericOptions(['即使 也', '只要 就', '虽然 但', '只要 就']) },
    { options: numericOptions(['即使', '既然 就', '虽然 但', '只要 就']) },
  ]) assert.ok(validateYanyu5Reference({ ...row, ...patch }).errors.length, JSON.stringify(patch));
});

test('yanyu-5 CLI validates and imports five text questions once, preserving detail tags and subcategories', t => {
  const expected = yanyuFaces.map(yanyuItem);
  const db = testTextImport(t, 'yanyu-5', questions => {
    assert.equal(questions.length, 5);
    questions.forEach((q, i) => {
      assert.deepEqual(q.options, numericOptions(['', '', '', '']));
      for (const key of ['stem', 'options', 'answer', 'explanation']) q[key] = expected[i][key];
      assert.deepEqual(q, expected[i]);
    });
  });
  const temp = new Database(db, { readonly: true });
  const stored = temp.prepare('SELECT category, sub_category, tags, content, correct_answer FROM questions WHERE batch_id = ? ORDER BY external_id')
    .raw().all(yanyuManifest.batch_id);
  temp.close();
  assert.deepEqual(stored, expected.map(q => [q.category, q.sub_category, JSON.stringify(q.tags), q.stem, q.answer]));
});

if (process.env.YANYU_REFERENCE_DB) {
  test('yanyu-5 Guangdong replay', t => {
    const rows = spawnSync('python3', ['-c', `
import json, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True)
db.row_factory = sqlite3.Row
query = """SELECT id, year, sub_category, content, options, correct_answer, explanation
           FROM reference_questions WHERE category='言语理解与表达' AND region LIKE '%广东%'"""
print(json.dumps([dict(row) for row in db.execute(query)], ensure_ascii=False))
db.close()
`, process.env.YANYU_REFERENCE_DB], { encoding: 'utf8' });
    assert.equal(rows.status, 0, rows.stderr);
    const results = JSON.parse(rows.stdout).map(row => ({
      id: row.id, sub_category: row.sub_category, ...validateYanyu5Reference(row),
    }));
    const counts = Object.groupBy(results, r => r.sub_category);
    const rejected = results.filter(r => r.errors.length);
    t.diagnostic(`${results.length - rejected.length}/${results.length} pass, ${rejected.length} false positives. `
      + Object.entries(counts).map(([key, group]) => key + ' ' + group.length).join('，')
      + `。新稿格式差异 ${results.filter(r => r.warnings.length).length} 题`);
    for (const [key, min] of Object.entries({ 逻辑填空: 50, 片段阅读: 39, 细节判断: 11, 语句表达: 19 })) {
      assert.ok(counts[key]?.length >= min, `广东${key}真题样本不足 ${min} 道`);
    }
    assert.deepEqual(rejected, []);
  });
}

// 结构测试用数据，全部目录和导入库都在 tmpdir 下。
const ziliaoManifest = read('../ziliao-5.manifest.json');
const ziliaoId = ziliaoManifest.batch_id + '-M001';
const ziliaoMaterial = {
  external_id: ziliaoId, reading_profile: 'text',
  content: [
    '2025年末，G市纳入统计的公共文化场馆120个，比上年末增长20%。全年各场馆接待到馆群众240万人次，其中参加公益培训的有60万人次。参加培训的人次计入所在场馆的接待人次，同一次到馆参加多项培训只计一次。',
    '按场馆所在区域分，中心城区有场馆70个，全年接待群众150万人次。其余场馆分布在近郊和远郊，接待群众分别为55万人次和35万人次。2024年全市公共文化场馆共接待群众210万人次，其中中心城区接待群众140万人次。',
    '从开放时段看，2025年全市共有80个场馆提供夜间服务，比上年增加20个。全年夜间接待群众48万人次，较上年增加8万人次。夜间到馆服务包括阅览、自习和展览等，接待人次已计入全年接待总量。',
    '2025年，全市公共文化场馆组织流动服务活动800场，服务群众16万人次。流动服务在场馆外开展，相关人次单独统计。',
  ].join('\n\n'),
};
const ziliaoFaces = [
  ['基期量', 'ABRX类-基期量计算与比较', '2024年末，G市公共文化场馆有（ ）个。',
    ['80', '96', '100', '120'], 'C', '上年末场馆数为120÷1.2＝100个。'],
  ['增长率', 'ABRX类-增长率计算模型', '2025年，G市公共文化场馆夜间接待人次同比增长（ ）。',
    ['20%', '25%', '30%', '40%'], 'A', '上年为40万人次，增速为8÷40＝20%。'],
  ['比重', '比重类-现期、基期与隔级比重', '2025年，G市公益培训人次占到馆人次的（ ）。',
    ['15%', '20%', '25%', '30%'], 'C', '公益培训占比为60÷240＝25%。'],
  ['平均数', '平均类-一般平均值与年均增速/增量', '2025年，G市平均每场流动服务活动服务群众（ ）人次。',
    ['100', '200', '300', '400'], 'B', '每场平均服务160000÷800＝200人次。'],
  ['综合分析', '综合分析-综合分析题', '根据资料，下列说法正确的是（ ）。',
    ['2025年近郊接待人次超过中心城区一半', '2024年提供夜间服务的场馆不足50个',
      '2025年远郊接待人次占全市的两成以上', '2025年中心城区接待人次占比较上年下降'],
    'D', 'A项，55小于150的一半。B项，上年为80－20＝60个。C项，35不足240的两成。D项，150÷240低于140÷210，占比下降。'],
];
function ziliaoItem([sub_category, tag, stem, values, answer, explanation], i) {
  return {
    external_id: ziliaoManifest.batch_id + '-Q00' + (i + 1), material_id: ziliaoId,
    category: '资料分析', question_type: 'single', sub_category, tags: ['资料分析-' + tag],
    stem, options: numericOptions(values), answer, explanation,
  };
}

function ziliaoBatch(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'ziliao-5-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const m = structuredClone(ziliaoManifest);
  const qs = ziliaoFaces.map(ziliaoItem);
  const materials = [structuredClone(ziliaoMaterial)];
  edit({ dir, m, qs, materials, mat: materials[0], constraints: m.generation.batch_constraints });
  for (const [key, obj] of Object.entries({ manifest: m, questions: qs, materials })) {
    fs.writeFileSync(path.join(dir, key + '.json'), JSON.stringify(obj));
  }
  return dir;
}

test('ziliao-5 validates the new profile, source, date, counts and strict pipeline only', t => {
  assert.deepEqual(passes(ziliaoBatch(t)).warnings, []);
  for (const [edit, expected] of [
    [({ m }) => { delete m.profile; }, /profile/],
    [({ m }) => { m.profile = 'yanyu-5'; }, /profile/],
    [({ m }) => { m.generation.pipeline += '-other'; m.generation.style_marker = 'ok'; }, /pipeline/],
    [({ m }) => { m.batch_id = 'ai-ziliao5-20260230-x'; }, /日期须有效/],
    [({ m }) => { m.module = '判断推理'; }, /module/],
    [({ m }) => { m.year++; }, /year/],
    [({ m }) => { m.kind = 'manual'; }, /kind/],
    [({ m }) => { m.source += '-other'; }, /source/],
    [({ m }) => { m.region = '广东-省直'; }, /region/],
    [({ constraints }) => { constraints.question_count = '5'; }, /question_count/],
    [({ constraints }) => { delete constraints.material_count; }, /material_count/],
    [({ constraints }) => { constraints.material_count = 2; }, /material_count/],
    [({ qs }) => { qs.pop(); }, /恰好 5/],
    [({ qs }) => { qs.reverse(); }, /题序/],
    [({ qs }) => { qs[3].category = '常识判断'; }, /category/],
  ]) fails(ziliaoBatch(t, edit), expected);
});

test('ziliao-5 materials and questions can inherit or repeat the same manifest metadata', () => {
  const schema = read('../../ziliao-5.schema.json');
  const input = { manifest: ziliaoManifest, questions: ziliaoFaces.map(ziliaoItem), materials: [{ ...ziliaoMaterial }] };
  for (const [kind, item] of [['material', input.materials[0]], ['question', input.questions[0]]]) {
    const { required, properties } = schema.definitions[kind];
    for (const key of ['source', 'region', 'year']) {
      assert.ok(!required.includes(key));
      assert.equal(properties[key].$ref, '#/properties/manifest/properties/' + key);
      item[key] = key === 'year' ? 1999 : '其他';
      assert.match(validateZiliao5Batch(input).errors.join(), new RegExp(key + ' 与批次不符'));
      item[key] = ziliaoManifest[key];
    }
  }
  assert.deepEqual(validateZiliao5Batch(input).errors, []);
});

test('ziliao-5 session keeps material groups and unlinked ziliao batches in order, but shuffles ordinary drills', async t => {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: false, server: { middlewareMode: true, watch: null }, logLevel: 'silent',
    plugins: [{ name: 'test-session-order', transform(code, id) {
      if (id.endsWith('/src/aiPractice/AIQuizSession.jsx')) return code + '\nexport { orderSessionItems };';
    } }],
  });
  t.after(() => vite.close());
  const { orderSessionItems } = await vite.ssrLoadModule('/src/aiPractice/AIQuizSession.jsx');
  const drill = [1, 2, 3, 4, 5].map(id => ({ id, tags: ['资料分析-综合分析-综合分析题'] }));
  const grouped = drill.map(q => ({ ...q, material_id: q.id <= 3 ? 1 : 2 }));
  const random = t.mock.method(Math, 'random', () => 0);
  assert.deepEqual(orderSessionItems(grouped.toReversed(), 'ordinary'), grouped);
  assert.deepEqual(orderSessionItems(drill, ziliaoManifest.batch_id), drill);
  assert.deepEqual(orderSessionItems(drill, 'daily-20261218-ziliao'), drill);
  const mixed = drill.map(q => ({ ...q, tags: ['题型-' + q.id] }));
  assert.deepEqual(orderSessionItems(mixed, 'ordinary'), mixed);
  assert.equal(random.mock.callCount(), 0);
  assert.deepEqual(orderSessionItems(drill, 'ordinary').map(q => q.id), [2, 3, 4, 5, 1]);
});

test('ziliao-5 renderer tries Noto before WenQuanYi even when the installed Noto faces cannot load', () => {
  const result = spawnSync('python3', ['-B', '-c', `
import runpy, sys
from pathlib import Path
from unittest.mock import Mock, patch
sys.modules['PIL'] = Mock()
renderer = runpy.run_path(sys.argv[1])
tried = []
def load(path, size, index):
    if path not in tried:
        tried.append(path)
    if 'noto' in path:
        raise OSError('unavailable')
    return index
with patch.object(Path, 'is_file', return_value=True), patch.object(renderer['ImageFont'], 'truetype', load):
    assert renderer['font'](26) == 1
assert tried == ['/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc',
                 '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
                 '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'], tried
`, fileURLToPath(new URL('./render_ziliao_figure.py', import.meta.url))], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('ziliao-5 requires exactly one nonempty material and every question must link to its external_id', t => {
  const dir = ziliaoBatch(t);
  fs.unlinkSync(path.join(dir, 'materials.json'));
  fails(dir, /恰好 1 篇/);
  for (const [edit, expected] of [
    [({ materials }) => materials.pop(), /恰好 1 篇/],
    [({ materials, mat }) => materials.push({ ...mat, external_id: 'other' }), /恰好 1 篇/],
    [({ materials, mat }) => materials.push(mat), /external_id 重复/],
    [({ mat }) => { mat.external_id = ' '; }, /材料 external_id/],
    [({ mat }) => { mat.content = '  \n　'; }, /非空 content/],
    [({ mat }) => { mat.content = 42; }, /非空 content/],
    [({ mat }) => { mat.source = 'other'; }, /source/],
    [({ mat }) => { mat.reading_profile = 'other'; }, /reading_profile/],
    [({ mat }) => { mat.content += '\n行业 | 户数\n--- | ---\n甲 | 1'; }, /Markdown/],
    [({ mat }) => { mat.content += '![图](table.png)'; }, /Markdown/],
    [({ mat }) => { mat.content = '文'.repeat(319); }, /320–800/],
    [({ mat }) => { mat.content = '文'.repeat(801); }, /320–800/],
    [({ qs }) => { delete qs[0].material_id; }, /material_id/],
    [({ qs }) => { qs[1].material_id = ''; }, /material_id/],
    [({ qs }) => { qs[2].material_id = 1; }, /material_id/],
    [({ qs }) => { qs[4].material_id = 'missing'; }, /material_id/],
  ]) fails(ziliaoBatch(t, edit), expected);
  for (const length of [320, 800]) passes(ziliaoBatch(t, ({ mat }) => { mat.content = '文'.repeat(length) + '\n '; }));
  fails(batch(t, ({ materials }) => { materials[0].content = ''; materials[0].images = ['images/lever.svg']; }), /content/);
});

// 四张不同灰度的 1×1 PNG，检查同图改名冒充不同选项。
const pngChoices = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGMIAAAAUgBR9yHZtwAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNYAAAAogCh3I2xzAAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAsTj2FAAAAABJRU5ErkJggg==',
].map(image => Buffer.from(image, 'base64'));
const pngFixture = pngChoices[0];
function addTablePng(dir, mat) {
  fs.mkdirSync(path.join(dir, 'images'));
  fs.writeFileSync(path.join(dir, 'images', 'table.png'), pngFixture);
  mat.images = ['images/table.png'];
}
function tableFixture({ dir, mat }) {
  addTablePng(dir, mat);
  delete mat.content;
  mat.reading_profile = 'table_only';
}

test('ziliao-5 accepts image-only and illustrated materials, enforcing profile bounds and local PNGs', t => {
  const table = edit => ziliaoBatch(t, data => { tableFixture(data); edit(data); });
  for (const [profile, max] of [['table_only', 60], ['chart', 300], ['mixed', 500]]) {
    const set = n => table(({ mat }) => { mat.reading_profile = profile; mat.content = '文'.repeat(n); });
    passes(set(max));
    fails(set(max + 1), /正文去空白/);
    fails(ziliaoBatch(t, ({ mat }) => { mat.reading_profile = profile; mat.content = '说明'; }), /材料 PNG/);
  }
  passes(ziliaoBatch(t, tableFixture));
  for (const bad of ['images/missing.png', 'images/table.svg', 'images/sub/table.png', 'images/../table.png',
    '/tmp/table.png', 'https://example.com/table.png', 'images/table.png?query', 1]) {
    fails(table(({ mat }) => mat.images.push(bad)), /PNG|路径/);
  }
  fails(table(({ mat }) => { mat.images = 'images/table.png'; }), /数组/);
  fails(table(({ dir }) => fs.writeFileSync(path.join(dir, 'images/table.png'), 'fake')), /文件头/);
  fails(table(({ dir, mat }) => {
    fs.writeFileSync(path.join(dir, 'other.png'), pngFixture);
    fs.symlinkSync('../other.png', path.join(dir, 'images/link.png'));
    mat.images = ['images/link.png'];
  }), /链接/);
  fails(table(({ dir }) => {
    fs.renameSync(path.join(dir, 'images'), path.join(dir, 'actual'));
    fs.symlinkSync('actual', path.join(dir, 'images'));
  }), /链接/);
  fails(table(({ qs }) => { qs[1].explanation_images = ['images/not-here.png']; }), /PNG/);
  fails(table(({ qs }) => { qs[2].stem_images = ['images/table.jpg']; }), /PNG/);
});

test('ziliao-5 accepts four illustrated choices and rejects duplicated, missing and mixed choices', t => {
  const illustrated = edit => ziliaoBatch(t, data => {
    tableFixture(data);
    const q = data.qs[0];
    q.options = [...'ABCD'].map((key, i) => {
      const rel = 'images/' + key + '.png';
      fs.writeFileSync(path.join(data.dir, rel), pngChoices[i]);
      return { key, images: [rel] };
    });
    edit(q.options, data.dir);
  });
  passes(illustrated(() => {}));
  fails(illustrated((opts, dir) => fs.writeFileSync(path.join(dir, opts[1].images[0]), pngChoices[0])), /图片内容重复/);
  fails(illustrated(opts => { opts[0].images = opts[1].images; }), /重复/);
  fails(illustrated(opts => { opts[1].images = ['images/absent.png']; }), /缺失/);
  fails(illustrated(opts => { opts[3] = { key: 'D', text: '甲' }; }), /四项统一用图/);
});

test('ziliao-5 pairs subcategories with canonical tags and rejects bad single-choice structure', t => {
  passes(ziliaoBatch(t, ({ qs }) => { qs[0].tags[0] += '-@同比'; qs[1].sub_category = 'ABRX类'; }));
  const q = ziliaoItem(ziliaoFaces[0], 0);
  const check = patch => validateZiliao5Question({ ...q, ...patch }).errors.join();
  for (const [patch, pattern] of [
    [{ tags: [] }, /三级标签/], [{ tags: ['资料分析-综合分析-综合判断'] }, /三级标签/],
    [{ tags: ['资料分析-速算技巧-加法与减法'] }, /三级标签/],
    [{ tags: [...q.tags, '资料分析-增长率-同比增长率'] }, /三级标签/],
    [{ sub_category: '平均数' }, /sub_category/], [{ sub_category: null }, /sub_category/],
    [{ question_type: 'multi' }, /single/], [{ stem: ' ' }, /中文题干/],
    [{ answer: 'E' }, /单个字母/], [{ answer: 'BC' }, /单个字母/],
    [{ correct_answer: 'A' }, /correct_answer/], [{ explanation: ' ' }, /explanation/],
    [{ explanation: '答案为C。' }, /explanation/], [{ difficulty: 2.5 }, /difficulty/],
    [{ options: q.options.toReversed() }, /四个非空/], [{ options: q.options.slice(1) }, /四个非空/],
    [{ options: numericOptions(['1', '2', '３', '3。']) }, /重复/],
    [{ options: numericOptions(['1', '2', '3', '　']) }, /四个非空/],
    [{ options: [null, ...q.options.slice(1)] }, /四个非空/],
  ]) assert.match(check(patch), pattern);
});

test('ziliao-5 requires one movable, genuinely four-statement deduction with per-letter evidence', t => {
  passes(ziliaoBatch(t, ({ qs }) => {
    qs.unshift(qs.pop());
    qs.forEach((q, i) => { q.external_id = ziliaoManifest.batch_id + '-Q00' + (i + 1); });
    qs[0].tags[0] += '-@选正';
  }));
  fails(ziliaoBatch(t, ({ qs }) => { qs[4] = ziliaoItem(ziliaoFaces[1], 4); }), /至少 1 道综合/);
  fails(ziliaoBatch(t, ({ qs }) => { qs[0] = ziliaoItem(ziliaoFaces[4], 0); }), /题干和四项重复/);
  const q = ziliaoItem(ziliaoFaces[4], 4);
  const check = patch => validateZiliao5Question({ ...q, ...patch }).errors.join();
  assert.equal(check({ stem: '根据材料，以下说法有误的是（ ）。' }), '');
  assert.match(check({ stem: '服务总量为（ ）人次。' }), /正误/);
  assert.match(check({ stem: '以下说法最准确的是（ ）。' }), /最准确/);
  assert.match(check({ tags: ['资料分析-比较类-双线法与增量比较'], sub_category: '比较类' }), /综合判断/);
  assert.match(check({ explanation: 'A项对，B项错，C项错，D项错。' }), /逐项/);
  assert.match(check({ explanation: q.explanation.split('D项')[0] }), /逐项/);
  for (const choice of ['甲', '1', '25%', '增长5%', '不到60%', '以上都正确', '陈述一', '①②③',
    '仅有①和②符合题意', '说法一符合题意', '增长了约10个百分点', '提升了不到1个百分点', '减少了100亿元',
    '不高于10万元', '在30万亿元以上', '东部地区＞西部地区＞中部地区', '甲地区<乙地区<丙地区']) {
    assert.match(check({ options: [{ key: 'A', text: choice }, ...q.options.slice(1)] }), /独立陈述/);
  }
  assert.match(check({ options: [{ key: 'A', text: q.options[1].text + '。' }, ...q.options.slice(1)] }), /重复/);
});

test('ziliao-5 accepts qualitative deductions, comparisons and milestones without a verb list', () => {
  const q = ziliaoItem(ziliaoFaces[4], 4);
  const options = numericOptions(['注重产教融合、校企合作', '清洁能源装机容量不到总量的一半',
    '广东新出生人口超百万', '铁路客运量与周转量的变化趋势基本一致']);
  assert.deepEqual(validateZiliao5Question({ ...q, options }).errors, []);
  options[0].text = '我国充电设施总量首次突破两千万个';
  options[1].images = ['images/fraction.png'];
  assert.deepEqual(validateZiliao5Question({ ...q, options }).errors, []);
  options[1].text = options[0].text;
  assert.match(validateZiliao5Question({ ...q, options }).errors.join(), /重复/);
});

test('ziliao-5 answer spread is checked across five linked questions', t => {
  const set = letters => ziliaoBatch(t, ({ qs }) => qs.forEach((q, i) => { q.answer = letters[i]; }));
  passes(set('BACBB'));
  passes(set('DCBCB'));
  fails(set('BCBCC'), /A 或 D/);
  fails(set('ADADA'), /3 个不同/);
  const input = { manifest: ziliaoManifest, questions: ziliaoFaces.map(ziliaoItem), materials: [ziliaoMaterial] };
  assert.deepEqual(validateZiliao5Batch(input).errors, []);
  assert.match(validateZiliao5Batch({ ...input, manifest: { ...ziliaoManifest, profile: 'other' } }).errors.join(), /profile/);
  assert.match(validateZiliao5Batch({ ...input, manifest: {} }).errors.join(), /pipeline/);
  assert.match(validateZiliao5Batch({ ...input, materials: [] }).errors.join(), /恰好 1 篇/);
});

function checkZiliaoNumbers(values, stem = ziliaoFaces[2][2]) {
  const q = ziliaoItem(ziliaoFaces[2], 2);
  return validateZiliao5Question({ ...q, stem, options: numericOptions(values) }).errors.join();
}

test('ziliao-5 keeps numeric, interval, change, year and text formats separate', () => {
  const check = checkZiliaoNumbers;
  for (const values of [
    ['10%', '15%', '20%', '25%'], ['8.0', '7.5', '7.0', '6.5'], ['-5%', '-2%', '0%', '2%'],
    ['不到60%', '在60%-70%之间', '在70%-80%之间', '超过80%'],
    ['超过900亿元', '在850亿元到900亿元之间', '在800亿元到850亿元之间', '不到800亿元'],
    ['减少了约10个百分点', '增加了约10个百分点', '减少了约1个百分点', '增加了约1个百分点'],
    ['上升了不到1个百分点', '上升了1个百分点以上', '下降了不到1个百分点', '下降了1个百分点以上'],
    ['甲>丁>丙', '丙>甲>丁', '丁>甲>丙', '丙>丁>甲'], ['甲市', '乙市', '丙市', '丁市'],
  ]) assert.equal(check(values), '', values.join('/'));
  for (const [values, pattern] of [
    [['10%', '20%', '30', '40%'], /单位/],
    [['1亿元', '2万元', '3亿元', '4亿元'], /单位/],
    [['1个百分点', '2个百分点', '3%', '4个百分点'], /单位/],
    [['1.2', '2.00', '3.1', '4.2'], /小数位/],
    [['8', '10', '9', '12'], /升序/],
    [['1,000万元', '2,500万元', '3,000元', '4,100万元'], /单位/],
    [['8', '9', '9.0', '12'], /重复/],
    [['不足5%', '5%到10%', '9%到15%', '超过15%'], /交叠/],
    [['不到10%', '10%-20%', '20%-30亿元', '超过30%'], /单位/],
    [['增加2个百分点', '减少2个百分点', '增加5个百分点', '减少4个百分点'], /成对/],
    [['A.甲', '乙', '丙', '丁'], /标注字母/],
  ]) assert.match(check(values), pattern, values.join('/'));
  assert.match(check(['1万元', '2万元', '3万元', '4万元'], '收入为（ ）万元。'), /已有单位/);
});

test('ziliao-5 orders one-direction changes and requires two distinct matching magnitudes for mixed directions', () => {
  const check = checkZiliaoNumbers;
  for (const values of [
    ['增长了10%', '增长了15%', '增长了20%', '增长了25%'],
    ['减少了100亿元', '减少了200亿元', '减少了300亿元', '减少了400亿元'],
    ['降低5%', '下降4%', '减少3%', '下降2%'],
    ['增长10%', '上升20%', '下降20%', '减少10%'],
    ['增加不到1个百分点', '提高1个百分点以上', '减少1个百分点及以上', '下降低于1个百分点'],
  ]) assert.equal(check(values), '', values.join('/'));
  assert.match(check(['增长10%', '增长20%', '增长15%', '增长25%']), /升序/);
  assert.match(check(['减少100亿元', '减少200万元', '减少300亿元', '减少400亿元']), /单位/);
  assert.match(check(['增长10%', '提高10%', '下降10%', '降低10%']), /成对/);
  assert.match(check(['增加1%', '上升2%', '减少1%', '降低1%']), /成对/);
  assert.match(check(['增加1%', '上升2%', '增长3%', '降低1%']), /成对/);
});

test('ziliao-5 parses Chinese open bounds without losing unit and overlap checks', () => {
  for (const [low, high] of [
    ['在10%以下', '在30%以上'], ['10%及以下', '30%及以上'], ['10%以内', '超30%'],
    ['不高于10%', '高于30%'], ['不多于10%', '多于30%'],
  ]) {
    const values = [low, '在10%到20%之间', '20%—30%', high];
    assert.equal(checkZiliaoNumbers(values), '', values.join('/'));
    assert.equal(checkZiliaoNumbers(values.toReversed()), '', values.join('/'));
    assert.match(checkZiliaoNumbers([low, '9%到20%', '20%到30%', high]), /交叠/);
  }
  assert.match(checkZiliaoNumbers(['10%以内', '10%到20%', '20%到30%', '超30亿元']), /单位/);
});

test('ziliao-5 distinguishes calendar periods from exclusive numeric bands', () => {
  for (const values of [
    ['2018—2020年', '2019—2021年', '2020—2022年', '2021—2023年'],
    ['2018年到2020年', '2019年至2021年', '2020年—2022年', '2021年~2023年'],
    ['12月', '1月', '2月', '3月'], ['10月', '11月', '12月', '1月'],
  ]) {
    assert.equal(checkZiliaoNumbers(values), '', values.join('/'));
    assert.equal(checkZiliaoNumbers(values.toReversed()), '', values.join('/'));
  }
  assert.match(checkZiliaoNumbers(['2020—2018年', '2019—2021年', '2020—2022年', '2021—2023年']), /上下界/);
  assert.match(checkZiliaoNumbers(['1月', '3月', '2月', '4月']), /升序/);
  assert.match(checkZiliaoNumbers(['1—3年', '2—4年', '3—5年', '4—6年']), /交叠/);
});

test('ziliao-5 recognizes area and volume units and rejects units repeated after the blank', () => {
  const numbers = ['1', '2', '3', '4'];
  for (const unit of ['m²', 'm³', 'km²', '万亿元', '起', '千瓦时', '万千瓦时', '公顷', '座', '辆']) {
    const choices = numbers.map(n => n + unit);
    assert.equal(checkZiliaoNumbers(choices), '', unit);
    assert.match(checkZiliaoNumbers(choices, '上年总量为（ ）' + unit + '。'), /已有单位/, unit);
  }
  assert.equal(checkZiliaoNumbers(['1m2', '2m²', '3m²', '4m2']), '');
  assert.match(checkZiliaoNumbers(['1m²', '2m³', '3m²', '4m²']), /单位/);
  assert.match(checkZiliaoNumbers(['1m³', '3m³', '2m³', '4m³']), /升序/);
});

test('ziliao-5 AI-only rules cannot be disabled by draft flags and replay still rejects structural errors', t => {
  const q = ziliaoItem(ziliaoFaces[2], 2);
  for (const [patch, expected] of [
    [{ stem: '该市进出口额约为（ ）亿元？', options: numericOptions(['10', '20', '30', '40']) }, /填空句/],
    [{ stem: '该市出口额占比为(　)?  ' }, /填空句/],
    [{ stem: '注：进出口额由出口额和进口额两部分构成。\n\n' + q.stem }, /进出口额/],
    [{ stem: '近 3年，' + q.stem }, /不加空格/],
    [{ options: numericOptions(['1　万人', '2万人', '3万人', '4万人']) }, /不加空格/],
    [{ explanation: '第\u00a02段给出分母。' }, /不加空格/],
    [{ explanation: '本题考察比重。' }, /教材腔/],
    [{ stem: '考点：现期比重。' + q.stem }, /考点/],
    [{ options: numericOptions(['1%', '3%', '2%', '4%']) }, /升序/],
    [{ options: numericOptions(['1%', '2%', '3%', '4个百分点']) }, /单位/],
  ]) {
    const item = { ...q, ...patch, isReplay: true, replay: true, reference: true };
    assert.match(validateZiliao5Question(item).errors.join(), expected);
    const replay = validateZiliao5Reference(item);
    assert.deepEqual(replay.errors, []);
    assert.match(replay.warnings.join(), expected);
  }
  for (const prefix of ['本题考查', '考点：比重', '以下数据均为模拟数据', '近 3年']) {
    fails(ziliaoBatch(t, ({ mat, m }) => { m.isReplay = true; mat.content = prefix + mat.content; }), /STYLE_TOO_TEMPLATE/);
  }
  const row = { content: ziliaoMaterial.content + '\n\n' + q.stem, correct_answer: 'A', options: JSON.stringify(q.options) };
  assert.deepEqual(validateZiliao5Reference(row), { errors: [], warnings: [] });
  for (const patch of [{ options: '{' }, { options: q.options.slice(1) }, { options: numericOptions(['1', '2', '3', '3']) },
    { content: ' ' }, { correct_answer: 'AC' }, { category: '判断推理' }, { question_type: 'multi' }]) {
    assert.ok(validateZiliao5Reference({ ...row, ...patch }).errors.length);
  }
  const images = [...'ABCD'].map(key => ({ key, text: '', images: ['/q-images/' + key + '.png'] }));
  assert.deepEqual(validateZiliao5Reference({ ...row, options: images }).errors, []);
  images[1].images = images[0].images;
  assert.match(validateZiliao5Reference({ ...row, options: images }).errors.join(), /重复/);
});

test('ziliao-5 rejects bare trade identities in notes and preserves scope notes and direct questions', t => {
  const withNote = note => ziliaoBatch(t, ({ mat }) => { mat.content += '\n' + note; });
  for (const note of ['注：进出口额由出口额和进口额两部分构成', '注：进出口总额为出口额与进口额之和。',
    '注：进出口额＝进口额＋出口额。', '注: 进出口 = 出口 + 进口']) {
    fails(withNote(note), /STYLE_TOO_TEMPLATE .*进出口额/);
  }
  passes(withNote('注：进出口额由出口额和进口额两部分构成，均不含转口贸易。'));
  passes(withNote('注：进出口额按人民币计价。'));
  const q = ziliaoItem(ziliaoFaces[0], 0);
  for (const stem of ['该市进出口额约为（ ）亿元。', '该市进出口额（亿元）约为多少？']) {
    assert.deepEqual(validateZiliao5Question({ ...q, stem }).errors, []);
  }
  const content = '表中（ ）表示未公布。\n\n该市进出口额约为多少亿元？';
  assert.deepEqual(validateZiliao5Reference({ ...q, stem: content }), { errors: [], warnings: [] });
});

test('ziliao-5 CLI scaffolds three files, imports one joined material and rejects retries', t => {
  const expected = ziliaoFaces.map(ziliaoItem);
  const db = testTextImport(t, 'ziliao-5', (questions, dir) => {
    const file = path.join(dir, 'materials.json');
    assert.deepEqual(JSON.parse(fs.readFileSync(file)), [{ external_id: ziliaoId, reading_profile: 'text', content: '', images: [] }]);
    fs.writeFileSync(file, JSON.stringify([ziliaoMaterial]));
    questions.forEach((q, i) => {
      assert.equal(q.material_id, ziliaoId);
      assert.deepEqual(q.tags, expected[i].tags);
      Object.assign(q, expected[i]);
    });
  });
  const temp = new Database(db, { readonly: true });
  try {
    const material = temp.prepare('SELECT * FROM materials WHERE batch_id=?').all(ziliaoManifest.batch_id);
    assert.equal(material.length, 1);
    assert.equal(material[0].content, ziliaoMaterial.content);
    const rows = temp.prepare('SELECT material_id, content, correct_answer, sub_category, tags FROM questions WHERE batch_id=? ORDER BY id')
      .raw().all(ziliaoManifest.batch_id);
    assert.deepEqual(rows, expected.map(q => [material[0].id, q.stem, q.answer, q.sub_category, JSON.stringify(q.tags)]));
  } finally { temp.close(); }
});

if (process.env.ZILIAO_REFERENCE_DB) {
  test('ziliao-5 Guangdong replay', t => {
    const rows = spawnSync('python3', ['-c', `
import json, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + '?mode=ro', uri=True)
db.row_factory = sqlite3.Row
db.execute('PRAGMA query_only=ON')
query = """SELECT * FROM reference_questions WHERE category='资料分析' AND region LIKE '%广东%' ORDER BY id"""
print(json.dumps([dict(row) for row in db.execute(query)], ensure_ascii=False))
db.close()
`, process.env.ZILIAO_REFERENCE_DB], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
    assert.equal(rows.status, 0, rows.stderr);
    const references = JSON.parse(rows.stdout);
    const results = references.map(row => ({
      id: row.id, external_id: row.external_id, year: row.year, ...validateZiliao5Reference(row),
    }));
    const real = results.filter(r => r.year >= 2024 && r.year <= 2027 && r.external_id.startsWith('zhenti-'));
    for (const [group, data] of [['all Guangdong', results], ['2024–2027 zhenti', real]]) {
      const rejected = data.filter(r => r.errors.length);
      t.diagnostic(group + ' ' + (data.length - rejected.length) + '/' + data.length + ' pass, '
        + rejected.length + ' false positives, ' + data.filter(r => r.warnings.length).length + ' with style warnings');
      assert.deepEqual(rejected, []);
    }
    assert.ok(results.length >= 103);
    assert.deepEqual(results.filter(r => r.warnings.some(w => /填空句|注释不重复“进出口额/.test(w))), []);
    for (const year of [2024, 2025, 2026, 2027]) {
      const numbers = new Set(real.filter(r => r.year === year).map(r => Number(r.external_id.split('-Q').at(-1))));
      for (let n = 71; n <= 90; n++) assert.ok(numbers.has(n), year + ' Q' + n);
    }
    // 原库“综合分析”还包括排序、读图和组合题。按原卷题号固定四陈述样本，不用待测的正则选样。
    const statements = { 2024: [73, 75, 80, 85, 90], 2025: [75, 76, 77, 80, 85, 90],
      2026: [75, 85, 90], 2027: [75, 80, 85, 90] };
    const deductions = references.filter(r => r.external_id.startsWith('zhenti-')
      && statements[r.year]?.includes(Number(r.external_id.split('-Q').at(-1))));
    assert.equal(new Set(deductions.map(r => r.year + r.external_id.slice(-3))).size, 18);
    const failures = [];
    for (const r of deductions) {
      // 原库缺三级标签与解析。只补齐格式，保留原设问、选项（含附图）与标答。
      const { errors } = validateZiliao5Question({
        category: r.category, sub_category: r.sub_category, question_type: r.question_type,
        tags: ['资料分析-综合分析-综合分析题'], stem: r.content.split(/\n\s*\n/).at(-1),
        options: JSON.parse(r.options), answer: r.correct_answer,
        explanation: r.explanation || 'A项，核对材料。B项，核对材料。C项，核对材料。D项，核对材料。',
      });
      if (errors.length) failures.push({ id: r.external_id, errors });
    }
    t.diagnostic('2024–2027 zhenti 综合分析 (validateZiliao5Question) '
      + (deductions.length - failures.length) + '/' + deductions.length + ' pass');
    assert.deepEqual(failures, []);
  });
}

function temporaryImporter(t) {
  // 导入脚本按自身位置定位 public/。把入口放在临时项目内，模块和数据库分别指向源码和临时库。
  const root = fs.mkdtempSync(path.join(tmpdir(), 'batch-import-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  const cli = path.join(scripts, 'import-batch.mjs');
  fs.copyFileSync(new URL('import-batch.mjs', import.meta.url), cli);
  for (const name of ['../src', '../server', 'validate-batch.mjs', 'full-ratio-5.mjs', 'yanyu-5.mjs', 'ziliao-5.mjs']) {
    fs.symlinkSync(fileURLToPath(new URL(name, import.meta.url)), path.join(scripts, name));
  }
  const db = path.join(root, 'test.db');
  const run = dir => spawnSync(process.execPath, [cli, dir], { cwd: root, env: { ...process.env, EXAM_DB: db }, encoding: 'utf8' });
  return { root, db, run };
}

test('ziliao-5 image-only CLI import rewrites PNG URLs and stores empty prose in a temporary project', t => {
  const dir = ziliaoBatch(t, tableFixture);
  const { root, db, run: importBatch } = temporaryImporter(t);
  const run = importBatch(dir);
  assert.equal(run.status, 0, run.stderr + run.stdout);
  const url = '/q-images/' + ziliaoManifest.batch_id + '/table.png';
  assert.deepEqual(fs.readFileSync(path.join(root, 'public', url)), pngFixture);
  const temp = new Database(db, { readonly: true });
  try {
    const rows = temp.prepare('SELECT m.content, m.images FROM questions q JOIN materials m ON m.id=q.material_id WHERE m.external_id=?')
      .raw().all(ziliaoId);
    assert.deepEqual(rows, Array(5).fill(['', JSON.stringify([url])]));
  } finally { temp.close(); }
});

test('Helium 20261219 sets pass validation without warnings when available locally', t => {
  const sizes = { luoji: 15, shuliang: 15, yanyu: 15, ziliao: 20 };
  const dir = name => fileURLToPath(new URL(`../batches/ai-helium-${name}-20261219-set01/`, import.meta.url));
  if (!Object.keys(sizes).some(name => fs.existsSync(dir(name)))) return t.skip('No local Helium sets');
  for (const [name, count] of Object.entries(sizes)) {
    const { rep, manifest, questions } = validateBatch(dir(name));
    assert.deepEqual(rep.errors, []);
    assert.deepEqual(rep.warnings, []);
    assert.ok(isHeliumBatch(manifest));
    assert.ok(isBlindSolveBatch(manifest));
    assert.equal(questions.length, count);
  }
});

test('Helium requires a known module, calendar date, slug and a compatible pipeline', () => {
  const m = { kind: 'ai-generated', batch_id: 'ai-helium-yanyu-20240229-set-01' };
  assert.ok(isHeliumBatch(m));
  assert.equal(isBlindSolveBatch({ ...m, kind: 'collected' }), false);
  for (const suffix of ['unknown-20261219-test', 'tuxing-20261219-test', 'luoji-123-test',
    'yanyu-20260229-test', 'shuliang-20261301-test', 'luoji-00000101-test', 'ziliao-20261219-']) {
    assert.equal(isBlindSolveBatch({ ...m, batch_id: 'ai-helium-' + suffix }), false, suffix);
  }
  for (const pipeline of ['figure_quiz', 'quiz_lite', 'dsh-ziliao', 'ziliao_assembly']) {
    assert.equal(isBlindSolveBatch({ ...m, generation: { pipeline } }), false, pipeline);
  }
});

test('Helium requires the pipeline module to match the batch ID', () => {
  for (const [mod, other] of [['yanyu', 'luoji'], ['ketui', 'tutui'], ['tutui', 'ketui']]) {
    const m = { kind: 'ai-generated', batch_id: `ai-helium-${mod}-20261219-test` };
    for (const pipeline of [undefined, null, 'ai-quiz-spec-fullratio5', `ai-quiz-spec-${mod}5`, `ai-helium-${mod}-15`]) {
      assert.ok(isHeliumBatch({ ...m, generation: { pipeline } }), pipeline);
    }
    for (const pipeline of [`ai-quiz-spec-${other}5`, `ai-helium-${other}-15`, 'figure_quiz', 'quiz_lite']) {
      assert.equal(isHeliumBatch({ ...m, generation: { pipeline } }), false, pipeline);
    }
  }
});

test('Helium verbal subcategories reject unknown groups even for detail questions', () => {
  assert.equal(yanyuSubtype('片段阅读', '细节判断题'), '细节判断');
  assert.equal(yanyuSubtype('方法卡', '中心理解题'), null);
  assert.equal(yanyuSubtype('方法卡', '细节判断题'), null);
});

test('Helium takes precedence over five-question pipelines and keeps generic validation', t => {
  const id = 'ai-helium-luoji-20261219-test';
  assert.ok(isFullRatio5(sample));
  assert.equal(isFullRatio5({ ...sample, batch_id: id }), false);
  assert.ok(isHeliumBatch({ ...sample, batch_id: id }));
  fails(logicBatch(t, ({ m }) => {
    m.batch_id = id;
    m.generation = { pipeline: 'figure_quiz' };
  }), /style_marker/);
  const expand = ({ m, qs, constraints }) => {
    constraints.question_count = 15;
    for (let i = 5; i < 15; i++) qs.push({ ...qs[i % 5], external_id: 'extra-' + i });
    m.batch_id = id;
  };
  passes(logicBatch(t, expand));
  fails(logicBatch(t, data => { expand(data); data.m.batch_id = 'ai-luoji5-20261218-test'; }), /恰好 5/);
  fails(yanyuBatch(t, ({ m }) => { m.batch_id = 'ai-helium-yanyu-20261219-test'; }), /不允许有 sub_category/);
  fails(ziliaoBatch(t, ({ m, qs, mat }) => {
    m.batch_id = 'ai-helium-ziliao-20261219-test';
    for (const q of qs) delete q.sub_category;
    mat.images = ['images/missing.png'];
  }), /图片文件不存在/);
});

function heliumImageBatch(t, mod, edit = () => {}) {
  return batch(t, ({ m, qs, materials, dir }) => {
    const science = mod === 'ketui';
    m.batch_id = `ai-helium-${mod}-20261219-test`;
    m.module = science ? '科学推理' : '图形题目';
    m.source = `广东省考行测-${m.module}-20261219`;
    m.generation = { pipeline: `ai-helium-${mod}-2` };
    materials.length = 0;
    const first = qs[science ? 3 : 2];
    const second = { ...first, category: '判断推理', options: qs[2].options,
      tags: [science ? '科学推理-力学-受力平衡' : '判断推理-图形推理-空间类'] };
    qs.splice(0, qs.length, first, second);
    qs.forEach((q, i) => { q.external_id = `${m.batch_id}-Q00${i + 1}`; });
    edit({ m, qs, dir });
  });
}

for (const mod of ['ketui', 'tutui']) {
  test(`Helium ${mod} validates labels and images, imports SVGs with null or absent figure`, t => {
    const dir = heliumImageBatch(t, mod, ({ qs }) => { qs[1].figure = null; });
    const { rep, manifest, questions } = validateBatch(dir);
    assert.deepEqual(rep.errors, []);
    assert.deepEqual(rep.warnings, []);
    const { root, db, run } = temporaryImporter(t);
    const result = run(dir);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.match(result.stdout, /Helium.*跳过 generation_gate\.py/);
    const temp = new Database(db, { readonly: true });
    try {
      const rows = temp.prepare('SELECT * FROM questions WHERE batch_id=? ORDER BY id').all(manifest.batch_id);
      assert.equal(rows.length, 2);
      const url = rel => `/q-images/${manifest.batch_id}/${path.basename(rel)}`;
      rows.forEach((row, i) => {
        const q = questions[i];
        assert.equal(row.category, q.category);
        assert.equal(row.sub_category, q.sub_category);
        assert.deepEqual(JSON.parse(row.tags), mod === 'ketui' ? ['判断推理-科学推理-科学推理-物理'] : q.tags);
        assert.deepEqual(JSON.parse(row.stem_images), q.stem_images.map(url));
        assert.deepEqual(JSON.parse(row.options).map(o => o.images), q.options.map(o => (o.images || []).map(url)));
        for (const rel of [...q.stem_images, ...q.options.flatMap(o => o.images || [])]) {
          assert.deepEqual(fs.readFileSync(path.join(root, 'public', url(rel))), fs.readFileSync(path.join(dir, rel)));
        }
      });
    } finally { temp.close(); }
  });

  test(`Helium ${mod} rejects missing or unsafe image paths and unrelated subcategories or tags`, t => {
    const invalid = edit => heliumImageBatch(t, mod, ({ qs }) => edit(qs[1]));
    fails(invalid(q => { q.stem_images = ['images/missing.svg']; }), /图片文件不存在/);
    fails(invalid(q => { q.options[0].images = ['images/../a.svg']; }), /非法路径/);
    fails(invalid(q => { delete q.sub_category; }), /sub_category/);
    fails(invalid(q => { q.tags = ['判断推理-逻辑判断-翻译推理']; }), /科学推理|图形推理/);
  });
}

test('CLI requires a real gate receipt for ordinary AI and figure_quiz even with a Helium ID', t => {
  const { root, run } = temporaryImporter(t);
  fs.symlinkSync(new URL('generation_gate.py', import.meta.url), path.join(root, 'scripts/generation_gate.py'));
  for (const [batch_id, pipeline] of [
    ['ai-ordinary-20261219-test', undefined],
    ['ai-figure-20261219-test', 'figure_quiz'],
    ['ai-helium-tuxing-20261219-test', 'figure_quiz'],
    ['ai-helium-luoji-20261219-test', 'figure_quiz'],
    ['ai-helium-luoji-20261219-test', 'quiz_lite'],
    ['ai-helium-yanyu-20261219-test', 'ai-helium-luoji-15'],
    ['ai-helium-ketui-20261219-test', 'figure_quiz'],
    ['ai-helium-ketui-20261219-test', 'quiz_lite'],
    ['ai-helium-tutui-20261219-test', 'figure_quiz'],
    ['ai-helium-tutui-20261219-test', 'quiz_lite'],
  ]) {
    const dir = logicBatch(t, ({ m, qs }) => {
      m.batch_id = batch_id;
      m.generation = { pipeline, style_marker: 'legacy' };
      qs.length = 1;
    });
    const result = run(dir);
    assert.equal(result.status, 1, batch_id + ' ' + result.stdout);
    assert.match(result.stderr, /generation gate failed: 缺少 \.gate\.json/);
    assert.doesNotMatch(result.stdout, /跳过 generation_gate|复制图片/);
  }
});

test('CLI rejects undeclared figure records and non-figure gate results before Helium import', t => {
  const { root, run } = temporaryImporter(t);
  // 模拟普通闸门通过，但没有返回图推专用复核结论。
  fs.writeFileSync(path.join(root, 'scripts/generation_gate.py'), 'print(\'{"ok": true}\')', { flag: 'wx' });
  for (const mod of ['ketui', 'tutui']) {
    const result = run(heliumImageBatch(t, mod, ({ qs }) => { qs[1].figure = {}; }));
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /图推入库必须声明/);
    assert.doesNotMatch(result.stdout, /跳过 generation_gate|复制图片/);
  }
  for (const signal of ['reviewed_id', 'figure_audit', 'figure_quiz']) {
    const dir = logicBatch(t, ({ m, qs, dir }) => {
      m.batch_id = 'ai-helium-luoji-20261219-test';
      m.generation = { style_marker: 'legacy' };
      if (signal === 'reviewed_id') qs[0].figure = { reviewed_id: 'review-1' };
      if (signal === 'figure_audit') fs.writeFileSync(path.join(dir, '.gate.json'), '{"figure_audit":{}}');
      if (signal === 'figure_quiz') m.generation.pipeline = 'figure_quiz';
    });
    const result = run(dir);
    assert.equal(result.status, 1, signal + ' ' + result.stdout);
    assert.match(result.stderr, signal === 'figure_quiz' ? /图推批次必须通过图推专用复核/ : /图推入库必须声明/);
    assert.doesNotMatch(result.stdout, /跳过 generation_gate|复制图片/);
  }
});

test('CLI leaves collected verbal and data analysis subcategories unset', t => {
  const { db, run } = temporaryImporter(t);
  const id = 'collected-20261219-test';
  const dir = ziliaoBatch(t, ({ m, qs }) => {
    m.batch_id = id;
    m.kind = 'collected';
    delete m.profile;
    delete m.generation;
    qs.length = 1;
    qs.push(yanyuItem(yanyuFaces[0], 0));
    for (const q of qs) delete q.sub_category;
  });
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.doesNotMatch(result.stderr, /推导 sub_category/);
  const temp = new Database(db, { readonly: true });
  try {
    const rows = temp.prepare('SELECT category, sub_category FROM questions WHERE batch_id=? ORDER BY id').raw().all(id);
    assert.deepEqual(rows, [['资料分析', null], ['言语理解与表达', null]]);
  } finally { temp.close(); }
});

test('Helium CLI skips the gate, imports PNGs, derives subcategories on write and rejects ID collisions', t => {
  const { root, db, run } = temporaryImporter(t);
  const id = 'ai-helium-ziliao-20261219-test';
  const extra = [
    ['增长量', 'ABRX类-增长量计算与现期推算'], ['盐水类', '盐水类-十字交叉法与混合增长率'],
    ['比较类', '比较类-双线法与增量比较'],
    ['简单计算与查找', '基础知识-统计术语与常考概念'], ['特殊考点', '特殊考点-拉动增长、贡献率与容斥'],
  ];
  const dir = ziliaoBatch(t, ({ m, qs, dir, mat }) => {
    m.batch_id = id;
    m.generation = {};
    addTablePng(dir, mat);
    for (const [, tag] of extra) {
      qs.push({ ...qs[0], external_id: 'extra-' + qs.length, tags: ['资料分析-' + tag] });
    }
    qs.push(...yanyuFaces.map(yanyuItem));
    for (const q of qs) delete q.sub_category;
    qs.push(mathItem(mathFaces[0], 0));
    qs.push({ ...qs[0], external_id: 'fallback', tags: [], knowledge_point: qs[0].tags[0] });
  });
  const input = fs.readFileSync(path.join(dir, 'questions.json'), 'utf8');
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /Helium.*独立盲解终审.*跳过 generation_gate\.py/);
  assert.match(result.stderr, /fallback.*无法.*sub_category/);
  assert.equal(fs.readFileSync(path.join(dir, 'questions.json'), 'utf8'), input);
  const url = '/q-images/' + id + '/table.png';
  assert.deepEqual(fs.readFileSync(path.join(root, 'public', url)), pngFixture);
  const temp = new Database(db, { readonly: true });
  try {
    const images = temp.prepare('SELECT images FROM materials WHERE batch_id=?').pluck().get(id);
    assert.deepEqual(JSON.parse(images), [url]);
    const rows = temp.prepare('SELECT * FROM questions WHERE batch_id=? ORDER BY id').all(id);
    const expected = [...ziliaoFaces, ...extra, ...yanyuFaces].map(([sub]) => sub);
    assert.deepEqual(rows.map(row => row.sub_category), [...expected, '数学运算', null]);
    assert.deepEqual(rows.map(row => [row.content, JSON.parse(row.options).map(o => o.text), row.correct_answer, row.explanation]),
      JSON.parse(input).map(q => [q.stem, q.options.map(o => o.text), q.answer, q.explanation]));
  } finally { temp.close(); }

  for (const conflict of ['batch', 'question', 'material']) {
    const retry = run(ziliaoBatch(t, ({ m, qs, mat }) => {
      m.batch_id = conflict === 'batch' ? id : id + '-other';
      if (conflict !== 'material') mat.external_id = 'new-material';
      for (const q of qs) {
        if (conflict !== 'question') q.external_id += '-new';
        q.material_id = mat.external_id;
        delete q.sub_category;
      }
    }));
    assert.equal(retry.status, 1, conflict);
    assert.match(retry.stderr, /Helium.*已存在/);
    assert.doesNotMatch(retry.stdout, /复制图片/);
  }
});
