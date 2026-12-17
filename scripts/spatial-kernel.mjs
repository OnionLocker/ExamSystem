import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { projectModel, renderSvg } from '../src/spatialLab/kernel/index.js';

const usage = 'node scripts/spatial-kernel.mjs project [--input model.json] [--out-dir output] [--connected]';

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      input: { type: 'string' },
      'out-dir': { type: 'string' },
      connected: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  if (positionals.length !== 1 || positionals[0] !== 'project') throw new Error(usage);

  let input = '';
  if (values.input && values.input !== '-') input = await readFile(values.input, 'utf8');
  else {
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
  }
  const model = JSON.parse(input);
  const views = projectModel(model, { connected: values.connected });
  const svg = {};
  for (const [name, grid] of Object.entries(views)) {
    svg[name] = { color: renderSvg(grid, 'color'), exam: renderSvg(grid, 'exam') };
  }
  const dir = values['out-dir'];
  if (dir) {
    await mkdir(dir, { recursive: true });
    for (const [name, files] of Object.entries(svg)) {
      for (const [mode, body] of Object.entries(files)) {
        await writeFile(join(dir, `${name}.${mode}.svg`), body);
      }
    }
    await writeFile(join(dir, 'projections.json'), JSON.stringify({ model, views }, null, 2) + '\n');
  } else {
    console.log(JSON.stringify({ model, views, svg }));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
