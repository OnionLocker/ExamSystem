export const sections = { plane: '平面图推', space: '空间推理', science: '科学原型' };
// 组内优先不同做法和载体。上一次选过的同解法尽量延后，练习时保持题序可复查。
export function makeDeck(items) {
  const deck = [];
  for (const [scope, name] of Object.entries(sections)) {
    const pool = items.filter(q => q.scope === scope);
    const lastSeen = new Map();
    let number = 0;
    for (let n = Math.ceil(pool.length / 6); n > 0; n--) {
      const size = Math.ceil(pool.length / n);
      const group = [];
      const remaining = new Map();
      pool.forEach(q => remaining.set(q.method, (remaining.get(q.method) || 0) + 1));
      const cost = q => {
        const hits = key => group.filter(other => other[key] === q[key]).length;
        const reserve = !hits('method') && remaining.get(q.method) >= n ? -50 : 0;
        return reserve + hits('method') * 100 + hits('family') * 6 + hits('carrier') * 3 + hits('layout')
          + hits('answer') * 3
          + (lastSeen.has(q.method) ? 10 / (number + 1 - lastSeen.get(q.method)) : 0);
      };
      while (group.length < size) {
        const pick = pool.reduce((best, q) => cost(q) < cost(best) ? q : best);
        group.push(pick);
        pool.splice(pool.indexOf(pick), 1);
      }
      number++;
      group.forEach(q => lastSeen.set(q.method, number));
      deck.push({ name, scope, number, group });
    }
  }
  return deck;
}
