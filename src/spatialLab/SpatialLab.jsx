import { useState } from 'react';
import { Box, Layers2, Puzzle, Rotate3D } from 'lucide-react';
import ThreeViews from './ThreeViews.jsx';
import CrossSection from './CrossSection.jsx';
import Assembly from './Assembly.jsx';

const MODULES = [
  { id: 'views', name: '三视图', icon: Box, page: ThreeViews },
  { id: 'sections', name: '截面实验', icon: Layers2, page: CrossSection },
  { id: 'assembly', name: '立体拼合', icon: Puzzle, page: Assembly },
  { id: 'unfold', name: '翻滚展开', icon: Rotate3D },
];

export default function SpatialLab() {
  const [active, setActive] = useState(MODULES[0].id);
  return (
    <div className="@container mx-auto max-w-[1440px] space-y-4 text-[#1a1a1a]">
      <nav aria-label="空间工具" className="grid grid-cols-2 gap-2 @2xl:grid-cols-4">
        {MODULES.map(({ id, name, icon: Icon, page }) => (
          <button key={id} type="button" disabled={!page} aria-pressed={active === id}
            onClick={() => setActive(id)}
            className={`flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border px-1 text-xs font-black transition-colors @lg:gap-2 @lg:text-sm ${
              active === id ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white shadow-sm'
                : 'border-[#ddc89f] bg-white/60 text-[#776648] enabled:hover:border-[#6b5428]'
            }`}>
            <Icon size={17} />{name}
            {!page && <span className="rounded-lg bg-black/5 px-1.5 py-1 text-[10px] font-bold leading-none">即将上线</span>}
          </button>
        ))}
      </nav>
      {/* 在工具之间来回对照时，保留搭建历史、截平面和相机姿态。 */}
      <div>
        {MODULES.map(({ id, page: Page }) => Page && (
          <div key={id} hidden={active !== id}><Page /></div>
        ))}
      </div>
    </div>
  );
}
