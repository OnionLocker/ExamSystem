// Shared by Hermes and DSH. The same store/generator also serves the practice UI.
import { speedStore } from '../server/routes/speedMath.js';
import { SPEED_TYPES } from '../server/speedMath.js';

const [command, id, ...args] = process.argv.slice(2);
const option = flag => args[args.indexOf(flag) + 1];
try {
  let result;
  if (command === 'types') result = SPEED_TYPES;
  else if (command === 'create') {
    const options = JSON.parse(id || '{}');
    result = speedStore.create(options);
  } else if (command === 'list') result = speedStore.list();
  else if (command === 'report') result = speedStore.report(id);
  else if (command === 'seal' && args.includes('--comment')) result = speedStore.seal(id, option('--comment'), args.includes('--verdict') ? option('--verdict') : null);
  else throw new Error('用法：types | create \'{"focus":"mixed","count":12}\' | list | report ID | seal ID --comment FILE');
  console.log(JSON.stringify(result));
} catch (err) { console.error(JSON.stringify({ error: err.message })); process.exitCode = 1; }
