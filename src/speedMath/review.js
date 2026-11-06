export function speedMarkdownForBrowser(markdown, id, token) {
  return String(markdown || '').replace(/\]\(([^)\n]+\/([a-f0-9-]{36})-(q\d+)\.jpg)\)/g,
    (match, _file, imageId, qid) => imageId === id ? `](/api/speed-math/sessions/${id}/images/${qid}?token=${encodeURIComponent(token)})` : match);
}

export function speedReviewPrompt(review, root) {
  return [
    `[SPEED_MATH_REVIEW id=${review.id}]`,
    `这是我的速算练习 #${review.id}《${review.title}》，请复盘。`,
    `先运行 python3 ${root}/scripts/learner_snapshot.py --compact，再打开 ${root}/hermes-skills/speed-math/SKILL.md。`,
    `运行 node ${root}/scripts/speed-math.mjs report ${review.id}，按返回的 report_path 读取本场判分和草稿图片；不凭答案猜草稿。`,
    '逐题写“作答结果、草稿诊断、考场算法、下次动作”，区分方法错误、中间计算错误、步骤遗漏、精度不足。没有逐题用时，不得编造。',
    `点评全文保存到 ${root}/data/practice-reviews/speed-math/${review.id}-comment.md，再运行 node ${root}/scripts/speed-math.mjs seal ${review.id} --comment ${root}/data/practice-reviews/speed-math/${review.id}-comment.md。`,
    '纯算式仅作为计算技能证据，不调用 kaodian_profile 认证资料分析考点掌握。需要验收时按skill生成新题，不重做旧算式。',
    '[/SPEED_MATH_REVIEW]',
  ].join('\n');
}
