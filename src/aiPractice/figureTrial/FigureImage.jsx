import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './images.css';

// 使用原始分辨率，独立于答题和草稿层。在触屏设备上放大后可水平滑动。
export default function FigureImage({ src, alt, className }) {
  const dialog = useRef(null);
  const [large, setLarge] = useState(false);
  const [missing, setMissing] = useState('');
  if (missing === src) return <p role="alert">图片加载失败，请检查题组图片后重新打开。</p>;
  return (
    <>
      <button type="button" className="figure-zoom" aria-label={`放大${alt}`} onClick={() => dialog.current.showModal()}>
        <img src={src} alt={alt} loading="lazy" className={className} onError={() => setMissing(src)} />
      </button>
      {createPortal(
        <dialog ref={dialog} className="figure-overlay" aria-label={alt} onClose={() => setLarge(false)}>
          <div>
            <span>{alt}</span>
            <button type="button" onClick={() => setLarge(!large)}>{large ? '适应屏幕' : '查看细节'}</button>
            <button type="button" onClick={() => dialog.current.close()}>关闭</button>
          </div>
          <section><img alt={alt} src={src} loading="lazy" className={large ? 'enlarged' : ''} /></section>
        </dialog>, document.body,
      )}
    </>
  );
}
