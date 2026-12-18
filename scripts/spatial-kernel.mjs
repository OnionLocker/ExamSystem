import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  projectModel, renderSvg, sectionModel, renderSectionSvg,
  assembleModel, assemblyViews, renderAssemblySvg, unfoldModel, renderUnfoldSvg,
} from '../src/spatialLab/kernel/index.js';

const usage = `node scripts/spatial-kernel.mjs project [--input model.json] [--out-dir output] [--connected]
node scripts/spatial-kernel.mjs section [--input solid.json] [--out-dir output]
node scripts/spatial-kernel.mjs assembly [--input puzzle.json] [--out-dir output] [--yaw=-36] [--pitch=26]
  assembly: yaw 从 +Z 转向 +X，pitch 向上为正（-90 至 90），单位为度。仅影响 exam 图。
node scripts/spatial-kernel.mjs unfold [--input spec.json] [--out-dir output]
  unfold: {"mode":"classify","cells":[...]} 仅校验并识别格形，不绘图。`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      input: { type: 'string' },
      'out-dir': { type: 'string' },
      connected: { type: 'boolean' },
      yaw: { type: 'string' },
      pitch: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  const [command] = positionals;
  if (positionals.length !== 1 || !['project', 'section', 'assembly', 'unfold'].includes(command)) throw new Error(usage);
  const view = {};
  for (const name of ['yaw', 'pitch']) {
    if (values[name] === undefined) continue;
    if (command !== 'assembly') throw new Error(`--${name} 仅适用于 assembly`);
    if (!values[name].trim()) throw new Error(`--${name} 需要角度`);
    view[name] = Number(values[name]);
  }

  let input = '';
  if (values.input && values.input !== '-') input = await readFile(values.input, 'utf8');
  else {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
  }
  const model = JSON.parse(input);
  const dir = values['out-dir'];
  if (command !== 'project' && values.connected) throw new Error('--connected 仅适用于 project');
  if (command === 'section') {
    const section = sectionModel(model);
    const svg = { color: renderSectionSvg(section), exam: renderSectionSvg(section, 'exam') };
    if (!dir) return console.log(JSON.stringify({ ...section, svg }));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'section.json'), JSON.stringify(section, null, 2) + '\n');
    for (const [mode, body] of Object.entries(svg)) {
      await writeFile(join(dir, `section.${mode}.svg`), body);
    }
    return;
  }

  let result;
  const svg = {};
  if (command === 'unfold') {
    result = unfoldModel(model);
    if (result.mode !== 'classify') {
      for (const mode of ['color', 'exam']) {
        for (const [name, body] of Object.entries(renderUnfoldSvg(result, mode))) {
          svg[name] ??= {};
          svg[name][mode] = body;
        }
      }
    }
  } else {
    const assembly = command === 'assembly';
    result = assembly ? assembleModel(model) : { model, views: projectModel(model, { connected: values.connected }) };
    const views = assembly ? assemblyViews(result) : result.views;
    for (const [name, grid] of Object.entries(views)) {
      svg[name] = assembly
        ? { color: renderAssemblySvg(grid), exam: renderAssemblySvg(grid, 'exam', view) }
        : { color: renderSvg(grid), exam: renderSvg(grid, 'exam') };
    }
  }
  if (dir) {
    await mkdir(dir, { recursive: true });
    for (const [name, files] of Object.entries(svg)) {
      for (const [mode, body] of Object.entries(files)) {
        await writeFile(join(dir, `${encodeURIComponent(name)}.${mode}.svg`), body);
      }
    }
    const file = command === 'project' ? 'projections' : command;
    await writeFile(join(dir, file + '.json'), JSON.stringify(result, null, 2) + '\n');
  } else {
    console.log(JSON.stringify(Object.keys(svg).length ? { ...result, svg } : result));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
