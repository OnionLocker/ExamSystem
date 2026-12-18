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
