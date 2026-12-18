import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validateLogicStyle } from './luoji-5.mjs';
import { validateBatch } from './validate-batch.mjs';
import { dailyDateOf, moduleOf, nameOf, stampDailySource } from '../src/aiPractice/practiceModules.js';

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

test('luoji-5 scaffold refuses overwrite, imports five text rows once and rejects duplicate import', t => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'luoji-5-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const manifest = read('../luoji-5.manifest.json');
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
  questions.forEach((q, i) => {
    Object.assign(q, { stem: `导入测试第${i + 1}题。`, answer: 'B', explanation: '测试解析' });
    q.options.forEach(o => { o.text = '选项' + o.key; });
  });
  fs.writeFileSync(file, JSON.stringify(questions));
  assert.equal(run('module-5.mjs', 'scaffold', dir).status, 1);
  const result = run('import-batch.mjs', dir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /ai-quiz-spec-luoji5 校验通过/);
  assert.match(result.stdout, /questions: 5/);
  const retry = run('import-batch.mjs', dir);
  assert.equal(retry.status, 1);
  assert.match(retry.stderr, /已存在/);
});
