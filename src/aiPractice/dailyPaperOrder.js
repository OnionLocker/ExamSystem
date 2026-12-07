import layouts from './gd2026PaperLayout.json' with { type: 'json' };

export function paperFamily(question) {
  const tag = question.tags?.[0] || '';
  const parts = tag.split('-');
  if (question.category === '政治理论') return question.question_type || 'single';
  if (question.category === '常识判断') return parts[1] || '';
  if (question.category === '言语理解与表达' && parts[1] === '逻辑填空') return '逻辑填空';
  return parts[2] || '';
}

// Recognize complete papers by quotas; targeted drills keep their incoming order.
export function orderLikeGd2026(items) {
  // 外采原卷按原题号恢复顺序，不套用日练模板。
  if (items.length && items.every(q => String(q.batch_id || '').startsWith('collected-original-')
    && /-Q\d+$/.test(q.external_id || ''))) {
    return [...items].sort((a, b) => a.batch_id.localeCompare(b.batch_id)
      || Number(a.external_id.match(/-Q(\d+)$/)[1]) - Number(b.external_id.match(/-Q(\d+)$/)[1]));
  }
  if (items.length !== 15) return items;
  const categories = new Set(items.map(q => q.category));
  const key = categories.size === 1 ? items[0].category
    : [...categories].every(c => ['政治理论', '常识判断'].includes(c)) ? '政治理论与常识' : '';
  let pattern = layouts[key];
  if (!pattern) return items;
  // Repacked papers can repeat or omit common-knowledge families; keep every question in paper order.
  if (key === '政治理论与常识' && items.every(q =>
    String(q.external_id || '').startsWith('gd-zhengli-set-') && pattern.includes(paperFamily(q)))) {
    return [...items].sort((a, b) =>
      pattern.indexOf(paperFamily(a)) - pattern.indexOf(paperFamily(b)) || a.id - b.id);
  }
  if (key === '判断推理'
    && items.filter(q => paperFamily(q) === '翻译推理').length === 1
    && items.filter(q => paperFamily(q) === '加强题型').length === 4) {
    // 2026-11-09 及以前的日练把第二个翻译位换成削弱；这类旧卷按旧模板还原，
    // 新模板（翻译2、加强3）直接按 pattern 排。
    const first = pattern.indexOf('翻译推理');
    pattern = pattern.map((family, i) => (family === '翻译推理' && i !== first ? '加强题型' : family));
  }
  if (key === '言语理解与表达' && !items.some(q => paperFamily(q) === '词句理解题')) {
    // The daily rotation fills the word-and-sentence slot with a second ordering, detail or main-idea item.
    const extra = [...new Set(items.map(paperFamily))].find(family =>
      items.filter(q => paperFamily(q) === family).length > pattern.filter(f => f === family).length);
    if (extra) pattern = pattern.map(family => (family === '词句理解题' ? extra : family));
  }
  const buckets = new Map();
  for (const q of [...items].sort((a, b) => a.id - b.id)) {
    const family = paperFamily(q);
    if (!buckets.has(family)) buckets.set(family, []);
    buckets.get(family).push(q);
  }
  const result = [];
  for (const family of pattern) {
    const q = buckets.get(family)?.shift();
    if (!q) return items;
    result.push(q);
  }
  return result;
}
