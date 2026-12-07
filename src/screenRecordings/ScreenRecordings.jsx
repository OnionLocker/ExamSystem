import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Video,
  Upload,
  Trash2,
  Download,
  Play,
  Copy,
  Check,
  RefreshCw,
  HardDrive,
  X,
} from 'lucide-react';
import { api, getToken } from '../api.js';

const ACCEPT = '.mp4,.mov,.m4v,.webm,.mkv,.avi,video/*';

const fmtSize = (bytes) => {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
};

const fmtTime = (ms) => {
  if (!ms) return '';
  return new Date(ms).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
};

const copyText = async (text) => {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* 非 HTTPS 或权限拒绝，走兜底 */
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:-9999px;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok;
};

const ScreenRecordings = () => {
  const [videos, setVideos] = useState([]);
  const [dir, setDir] = useState('');
  const [freeBytes, setFreeBytes] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [label, setLabel] = useState('');
  const [dragging, setDragging] = useState(false);

  const [uploading, setUploading] = useState(null); // { name, loaded, total, percent }
  const [copiedName, setCopiedName] = useState('');
  const [preview, setPreview] = useState(null); // video item

  const fileInputRef = useRef(null);
  const xhrRef = useRef(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api('/api/screen-recordings');
      setVideos(Array.isArray(data.videos) ? data.videos : []);
      setDir(data.dir || '');
      setFreeBytes(typeof data.free_bytes === 'number' ? data.free_bytes : null);
    } catch (err) {
      setError(err.message || '加载录屏列表失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { loadList(); }, 0);
    return () => {
      clearTimeout(timer);
      xhrRef.current?.abort();
    };
  }, [loadList]);

  const startUpload = (file) => {
    if (!file || uploading) return;
    setError('');

    const form = new FormData();
    if (label.trim()) form.append('label', label.trim());
    form.append('file', file);

    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    setUploading({ name: file.name, loaded: 0, total: file.size || 0, percent: 0 });

    xhr.upload.onprogress = (ev) => {
      if (!ev.lengthComputable) return;
      const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
      setUploading({ name: file.name, loaded: ev.loaded, total: ev.total, percent: pct });
    };

    xhr.onload = () => {
      xhrRef.current = null;
      setUploading(null);
      let body = {};
      try {
        body = JSON.parse(xhr.responseText || '{}');
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        setLabel('');
        loadList();
      } else {
        setError(body.error || `上传失败（HTTP ${xhr.status}）`);
      }
    };

    xhr.onerror = () => {
      xhrRef.current = null;
      setUploading(null);
      setError('网络中断，上传失败，请重试');
    };

    xhr.onabort = () => {
      xhrRef.current = null;
      setUploading(null);
    };

    xhr.open('POST', '/api/screen-recordings');
    const token = getToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.send(form);
  };

  const cancelUpload = () => {
    xhrRef.current?.abort();
  };

  const onFilePick = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) startUpload(file);
  };

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer?.files?.[0];
    if (file) startUpload(file);
  };

  const removeVideo = async (video) => {
    if (!window.confirm(`确定删除录屏「${video.name}」吗？删除后会释放 ${fmtSize(video.size)} 空间。`)) {
      return;
    }
    setError('');
    try {
      const data = await api(`/api/screen-recordings/${encodeURIComponent(video.name)}`, {
        method: 'DELETE',
      });
      setVideos((prev) => prev.filter((item) => item.name !== video.name));
      if (typeof data.free_bytes === 'number') setFreeBytes(data.free_bytes);
      if (preview?.name === video.name) setPreview(null);
    } catch (err) {
      setError(err.message || '删除失败');
    }
  };

  const handleCopyPath = async (video) => {
    const ok = await copyText(video.path);
    if (ok) {
      setCopiedName(video.name);
      setTimeout(() => setCopiedName((cur) => (cur === video.name ? '' : cur)), 1800);
    }
  };

  const videoUrl = (name, download = false) => {
    const q = new URLSearchParams({ token: getToken() || '' });
    if (download) q.set('download', '1');
    return `/api/screen-recordings/file/${encodeURIComponent(name)}?${q.toString()}`;
  };

  const lowDisk = freeBytes != null && freeBytes < 1024 ** 3;

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* 顶部信息栏 */}
      <div className="rounded-[2rem] border border-[#e8d5b0] bg-white/85 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-[#1a1a1a] text-white flex items-center justify-center shrink-0">
            <Video size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-black text-[#1a1a1a]">做题录屏上传（供 AGY 分析）</p>
            <p className="text-xs font-medium text-slate-500 truncate">
              保存目录：{dir || 'data/exam-videos'} · 上传后直接在 AGY 中让它分析即可
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {freeBytes != null && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-black tabular-nums ${
                lowDisk ? 'bg-amber-100 text-amber-800' : 'bg-[#f4ebd9] text-[#6b5428]'
              }`}
              title="服务器磁盘剩余可用空间"
            >
              <HardDrive size={13} />
              剩余 {fmtSize(freeBytes)}
            </span>
          )}
          <button
            type="button"
            onClick={loadList}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8d5b0] bg-white px-3 py-1.5 text-xs font-black text-[#6b5428] hover:border-[#1a1a1a] hover:text-[#1a1a1a] transition-colors"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            刷新
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-5 py-3.5 text-sm font-bold text-rose-700">
          {error}
        </div>
      )}

      {/* 上传区 */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!uploading) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`rounded-[2rem] border-2 border-dashed p-6 sm:p-8 transition-all ${
          dragging
            ? 'border-[#1a1a1a] bg-[#f4ebd9]/70'
            : 'border-[#d6be90] bg-white/80 hover:border-[#6b5428]'
        }`}
      >
        <div className="flex flex-col sm:flex-row gap-3 mb-5">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            disabled={Boolean(uploading)}
            maxLength={60}
            placeholder="可选备注名（如：2027省考资料分析4篇），留空则沿用原文件名"
            className="flex-1 rounded-2xl border border-[#e8d5b0] bg-[#faf7f0] px-4 py-3 text-sm font-medium text-[#1a1a1a] outline-none focus:border-[#6b5428] disabled:opacity-50"
          />
          <button
            type="button"
            disabled={Boolean(uploading)}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 rounded-2xl bg-[#1a1a1a] px-6 py-3 text-xs font-black uppercase tracking-widest text-white hover:bg-[#2c261c] transition-colors disabled:opacity-40"
          >
            <Upload size={15} />
            <span>选择视频上传</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT}
            onChange={onFilePick}
            className="hidden"
          />
        </div>

        {uploading ? (
          <div className="rounded-2xl bg-[#faf7f0] border border-[#e8d5b0] p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs font-black text-[#1a1a1a]">
              <span className="truncate">正在上传：{uploading.name}</span>
              <span className="shrink-0 tabular-nums text-[#6b5428]">
                {uploading.percent}% · {fmtSize(uploading.loaded)} / {fmtSize(uploading.total)}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#e8d5b0] overflow-hidden">
              <div
                className="h-full bg-[#1a1a1a] transition-all duration-150"
                style={{ width: `${uploading.percent}%` }}
              />
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={cancelUpload}
                className="text-xs font-black text-rose-600 hover:underline"
              >
                取消上传
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs font-medium text-slate-500 text-center">
            支持把 MP4 / MOV / M4V / WebM / MKV 录屏直接拖到这里上传（分析完建议顺手删掉释放空间）
          </p>
        )}
      </div>

      {/* 已上传列表 */}
      <div className="rounded-[2rem] border border-[#e8d5b0] bg-white p-5 sm:p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-black text-[#1a1a1a]">已上传录屏</h3>
          <span className="text-xs font-black text-slate-400 tabular-nums">{videos.length} 个视频</span>
        </div>

        {loading && videos.length === 0 ? (
          <p className="py-10 text-center text-sm font-bold text-slate-400">加载中…</p>
        ) : videos.length === 0 ? (
          <p className="py-10 text-center text-sm font-medium text-slate-400">
            还没有录屏文件。上传后可以在 AGY 里直接说「分析我刚上传的录屏」。
          </p>
        ) : (
          <div className="divide-y divide-[#f0e5ce]">
            {videos.map((v) => (
              <div key={v.name} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-black text-[#1a1a1a] truncate" title={v.name}>
                    {v.name}
                  </p>
                  <p className="text-xs font-medium text-slate-400 mt-0.5 tabular-nums">
                    {fmtSize(v.size)} · {fmtTime(v.mtime)}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleCopyPath(v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8d5b0] bg-[#faf7f0] px-3 py-1.5 text-xs font-black text-[#6b5428] hover:border-[#1a1a1a] hover:text-[#1a1a1a] transition-colors"
                    title={v.path}
                  >
                    {copiedName === v.name ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                    <span>{copiedName === v.name ? '已复制路径' : '复制路径'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreview(v)}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#1a1a1a] px-3 py-1.5 text-xs font-black text-white hover:bg-[#2c261c] transition-colors"
                  >
                    <Play size={12} />
                    <span>播放</span>
                  </button>
                  <a
                    href={videoUrl(v.name, true)}
                    download={v.name}
                    className="p-2 rounded-xl border border-[#e8d5b0] text-slate-500 hover:border-[#1a1a1a] hover:text-[#1a1a1a] transition-colors"
                    title="下载"
                  >
                    <Download size={14} />
                  </a>
                  <button
                    type="button"
                    onClick={() => removeVideo(v)}
                    className="p-2 rounded-xl border border-[#e8d5b0] text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                    title="删除"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 视频预览弹窗 */}
      {preview && (
        <div
          className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPreview(null)}
        >
          <div
            className="w-full max-w-4xl rounded-3xl bg-[#1a1a1a] p-4 sm:p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 text-white">
              <p className="text-sm font-black truncate">{preview.name}</p>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
                aria-label="关闭预览"
              >
                <X size={16} />
              </button>
            </div>
            <video
              key={preview.name}
              src={videoUrl(preview.name)}
              controls
              playsInline
              className="w-full max-h-[75vh] rounded-2xl bg-black"
            />
          </div>
        </div>
      )}
    </div>
  );
};

export default ScreenRecordings;
