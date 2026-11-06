import { memo, useMemo } from 'react';
import katex from 'katex';

const KATEX = {
  throwOnError: false,
  strict: false,
  macros: { '\\frac': '\\dfrac' },
  minRuleThickness: 0.07,
};

const CHUNK = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\*\*([\s\S]+?)\*\*/g;

// \\\\frac / \\\\% 都是出题 JSON 里多重转义的反斜杠。KaTeX 会把 \\ 当换行命令，
// 所以折叠成单个 \：\\frac -> \frac、\\% -> \%、\\sqrt -> \sqrt（后面跟非空白即折叠）。
const collapseTex = (src) => src.replace(/\\{2,}(?=[^ \t\n\r])/g, '\\');

const renderTex = (src, display) => {
  try {
    return katex.renderToString(collapseTex(src), { ...KATEX, displayMode: display });
  } catch {
    return null;
  }
};

const renderText = (raw) => {
  const out = [];
  let last = 0;
  const re = new RegExp(CHUNK.source, 'g');
  let match;
  while ((match = re.exec(raw))) {
    if (match.index > last) out.push(raw.slice(last, match.index));
    if (match[3] != null) {
      out.push(<strong key={match.index} className="font-bold">{renderText(match[3])}</strong>);
    } else {
      const display = match[1] != null;
      const tex = display ? match[1] : match[2];
      const grid = display && /\\begin\{(?:array|[pbvBV]?matrix)\}/.test(tex);
      const html = renderTex(tex, display);
      out.push(html == null ? match[0] : (
        <span key={match.index} className={grid ? 'number-grid' : display ? 'katex-display' : 'katex-inline-host'}
          dangerouslySetInnerHTML={{ __html: html }} />
      ));
    }
    last = match.index + match[0].length;
  }
  if (last < raw.length) out.push(raw.slice(last));
  return out.length ? out : [raw];
};

// memo：计时和落笔不应触发题干重新解析。
export default memo(function MathText({ text }) {
  return useMemo(() => renderText(text == null ? '' : String(text)), [text]);
});
