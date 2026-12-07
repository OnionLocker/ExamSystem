/* eslint-disable react-refresh/only-export-components -- 入口只挂载页面，不导出组件。 */
import { Component, lazy, Suspense, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import 'katex/dist/katex.min.css'
import 'highlight.js/styles/github.css'
import './components/katex-fix.css'
import LoadingState from './LoadingState.jsx'
const App = lazy(() => import('./App.jsx'))
const PopupPractice = lazy(() => import('./practice/PopupPractice.jsx'))

// 顶层错误边界：哪怕子树渲染抛错，也别让整页变白
class RootErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null, info: null }
  }
  static getDerivedStateFromError(error) {
    return { error }
  }
  componentDidCatch(error, info) {
     
    console.error('[RootErrorBoundary]', error, info)
    this.setState({ info })
  }
  render() {
    if (this.state.error) {
      const msg = String(this.state.error?.stack || this.state.error?.message || this.state.error)
      const compStack = this.state.info?.componentStack || ''
      return (
        <div style={{
          minHeight: '100vh',
          padding: '24px 20px',
          background: '#fff7e6',
          color: '#1a1a1a',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          fontSize: 13,
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
        }}>
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>
            页面渲染错误（已被错误边界捕获，请把以下内容发给开发者）
          </div>
          <div style={{ marginBottom: 12 }}>{msg}</div>
          {compStack && (
            <div style={{ opacity: 0.7, fontSize: 12 }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>componentStack:</div>
              {compStack}
            </div>
          )}
          <button
            onClick={() => location.reload()}
            style={{
              marginTop: 16,
              padding: '8px 16px',
              fontWeight: 800,
              border: 'none',
              borderRadius: 8,
              background: '#1a1a1a',
              color: '#8d7348',
              cursor: 'pointer',
            }}
          >
            刷新重试
          </button>
          {/(?:dynamically imported module|Unable to preload CSS)/i.test(msg) && (
            <div style={{ marginTop: 12, fontWeight: 700 }}>
              前端静态分包加载失败或缓存已过期。请按 Ctrl+Shift+R（Mac 用 Cmd+Shift+R）强制刷新，普通刷新清不掉。
            </div>
          )}
        </div>
      )
    }
    return this.props.children
  }
}

// 动态分包/样式偶发加载失败（如发版切换或外网长连接瞬断）时自动强制刷新一次
const PRELOAD_RETRY_KEY = 'exam.preload.retry';
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem(PRELOAD_RETRY_KEY) || 0);
    if (Date.now() - last > 15000) {
      sessionStorage.setItem(PRELOAD_RETRY_KEY, String(Date.now()));
      event.preventDefault();
      window.location.reload();
    }
  } catch { /* 隐私模式忽略 */ }
});

// 根据 URL 参数决定入口：?popup=1 时启动"小窗练习"独立页
const isPopup = new URLSearchParams(window.location.search).get('popup') === '1'
// 入口文件按设计不导出任何东西，fast-refresh 规则在这里不适用
const Root = isPopup ? PopupPractice : App

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <RootErrorBoundary>
      <Suspense fallback={<LoadingState />}><Root /></Suspense>
    </RootErrorBoundary>
  </StrictMode>,
)
