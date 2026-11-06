// 考点预热：政治/常识题组命中了哪些文件、会议、事件。
// 只读：题干/选项做关键词匹配 → 返回可点开的档案页；不涉及掌握度，也不改题库。
import fs from 'fs';
import path from 'path';

const MANIFEST = path.join(process.cwd(), 'hermes-skills', 'gd-gongkao-coach', 'references', 'politics-dossiers.json');
const POLITICS_PREFIXES = ['政治理论', '常识判断'];

let cache;
const itemCache = () => {
  if (cache !== undefined) return cache;
  try {
    const data = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    cache = Array.isArray(data?.items) ? data.items : [];
  } catch {
    cache = [];
  }
  return cache;
};

const firstTag = (raw) => {
  try {
    const tags = JSON.parse(raw || '[]');
    return String((Array.isArray(tags) ? tags : [tags]).find((tag) => String(tag || '').trim()) || '');
  } catch {
    return '';
  }
};

export const isPoliticsBatch = (rows) => rows.some((row) => {
  const tag = firstTag(row.tags);
  return POLITICS_PREFIXES.some((prefix) => tag.startsWith(prefix));
});

// 纯函数，便于测试：rows 至少含 { stem, options }
export function matchDossiers(rows, items = itemCache()) {
  const texts = rows.map((row) => `${row.stem || ''} ${typeof row.options === 'string' ? row.options : JSON.stringify(row.options || {})}`);
  const hits = [];
  for (const item of items) {
    const keywords = Array.isArray(item.keywords) ? item.keywords : [];
    if (!keywords.length) continue;
    let count = 0;
    for (const text of texts) if (keywords.some((word) => text.includes(word))) count += 1;
    if (count) hits.push({ ...item, count });
  }
  return hits.sort((a, b) => (b.count - a.count) || ((b.recency || 0) - (a.recency || 0)));
}

// 题组 → 命中档案；非政治/常识题组或没有题干列时返回空数组
export function batchDossiers(db, batchId, items = itemCache()) {
  let rows;
  try {
    rows = db.prepare('SELECT tags, content AS stem, options FROM questions WHERE batch_id = ? ORDER BY id').all(batchId);
  } catch {
    return [];
  }
  if (!rows.length || !isPoliticsBatch(rows)) return [];
  return matchDossiers(rows, items);
}
