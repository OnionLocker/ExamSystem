// ============================================================
// cloudStorage:跨设备同步的"localStorage 替代"
// ------------------------------------------------------------
// 行为约定:
//   · 服务器为权威源:登录后调 hydrate() 一次,把服务器全量数据
//     盖到本地 localStorage,然后 UI 才允许渲染。
//   · cloudGet(key, fallback) 同步返回(从 localStorage 读),保证现有
//     业务代码不需要改成异步。
//   · cloudSet(key, value) 立刻写本地 + 防抖 1.5s 推到服务器。
//   · cloudRemove(key) 立刻删除本地 + 同步删服务器。
//
// 哪些 key 走云同步:用 SYNCED_KEYS 白名单显式声明,避免无关
// (如 BGM 音量) 的设备偏好也被同步。
// ============================================================

import { api, getToken } from './api.js';

// ---------------- 白名单:这些 key 才上云 ----------------
// 学习数据全部进数据库;BGM/SFX/Mixer/UI 偏好不进
export const SYNCED_KEYS = new Set([
  'study_log_v1',                    // 学习日志
  'numeric_practice_history_v1',     // 数资历史
  'numeric_rank_stats_v1',           // 数资段位
  'numeric_wrong_pool_v1',           // 数资错题池（待重出的题）
  'numeric_today_tasks_v1',           // 数资今日任务点亮
  'exam_calendar_events',            // 重要日子倒计时
  'flashcards_progress_v1',          // 闪卡 SM2 进度
  'numeric_games_number_grid_v1',    // 点数字
  'numeric_games_mental_carry_v1',   // 移位加减
  'numeric_games_digit_span_v1',     // 数字记忆
  'mockexam_state_v1',               // 模考当前状态
  'mockexam_blocks_v2',              // 模考块次设置
  'pomodoro_history_v1',             // 番茄钟完成历史(学习数据,跨设备)
  'vocab_mastered_ids_v1',           // 言语词汇掌握进度
  'vocab_stats_v1',                  // 保留旧版练习记录
  'idiom_learning_v2',              // 成语已学、收藏与逐题练习记录
  'study_digest_v1',                 // 每日学习明细（AI 总结写入）
  'knowledge_overrides_v1',           // 知识点口径覆盖与自补卡片
  'exam_nav_order',                   // 侧栏导航顺序
  'module_queue_v1',                  // 模块队列及顺序
  // 不同步:pomodoro_state_v1 (当前计时进行中,跟设备走)
  //         pomodoro_settings_v1 (工作时长/白噪音偏好,跟设备走)
]);

const LIVE_KEYS = ['module_queue_v1', 'drill_timer_history_v1:'];
const matchesKeys = (key, keys) => keys.some((k) => k.endsWith(':') ? key.startsWith(k) : key === k);
const isSynced = (key) => SYNCED_KEYS.has(key) || key.startsWith('drill_timer_history_v1:');

// ---------------- 本地访问(总是同步) ----------------
const localGet = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const localSet = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode, ignore */
  }
};

const localRemove = (key) => {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
};

// ---------------- 防抖推送 ----------------
const PUSH_DEBOUNCE_MS = 1500;
const pendingTimers = new Map(); // key -> timeout id
const inFlight = new Map();
const DIRTY_KEY = 'cloud_pending_keys_v1';
const dirtyKeys = () => {
  const keys = localGet(DIRTY_KEY, []);
  return new Set(Array.isArray(keys) ? keys.filter((key) => typeof key === 'string' && matchesKeys(key, LIVE_KEYS)) : []);
};
const setDirty = (key, dirty) => {
  const keys = dirtyKeys();
  if (dirty) keys.add(key);
  else keys.delete(key);
  localSet(DIRTY_KEY, [...keys]);
};

// 同一 key 串行上传；失败保留待同步标记，防止下次拉取覆盖离线改动。
const pushKey = (key) => {
  const task = (inFlight.get(key) || Promise.resolve()).catch(() => {}).then(async () => {
    const saved = localStorage.getItem(key);
    const value = localGet(key, null);
    await api(`/api/kv/${encodeURIComponent(key)}`, saved === null
      ? { method: 'DELETE' }
      : { method: 'PUT', body: { value } });
    if (matchesKeys(key, LIVE_KEYS) && localStorage.getItem(key) === saved) setDirty(key, false);
  });
  inFlight.set(key, task);
  const cleanup = () => { if (inFlight.get(key) === task) inFlight.delete(key); };
  task.then(cleanup, cleanup);
  return task;
};

const scheduleCloudPut = (key) => {
  if (!isSynced(key)) return;
  if (matchesKeys(key, LIVE_KEYS)) setDirty(key, true);
  // 未登录时不推送(防止登录页渲染时 useEffect 触发的初始空值被打回 401 warn)
  if (!getToken()) return;
  const old = pendingTimers.get(key);
  if (old) clearTimeout(old);
  const tid = setTimeout(async () => {
    pendingTimers.delete(key);
    try {
      await pushKey(key);
    } catch (e) {
      // 服务器不可达不影响本地体验;下次写入或 hydrate 时会重试
       
      console.warn('[cloud] push fail', key, e?.message || e);
    }
  }, PUSH_DEBOUNCE_MS);
  pendingTimers.set(key, tid);
};

// 在 hydrate / 退出页前用,立刻把所有 pending 推上去
export const flushCloudPending = async (keys) => {
  if (!getToken()) return false;
  const pending = new Set([...pendingTimers.keys(), ...dirtyKeys()]);
  const selected = [...pending].filter((key) => isSynced(key) && (!keys || matchesKeys(key, keys)));
  for (const key of selected) {
    clearTimeout(pendingTimers.get(key));
    pendingTimers.delete(key);
  }
  const results = await Promise.allSettled(selected.map(pushKey));
  return results.every((result) => result.status === 'fulfilled');
};

// ---------------- 公开 API ----------------
// 同步读:总是从本地拿,保证现有同步业务代码无侵入
export const cloudGet = (key, fallback) => localGet(key, fallback);

export const cloudEntries = (prefix) => {
  const entries = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key?.startsWith(prefix) && isSynced(key)) entries.push([key, localGet(key, null)]);
  }
  return entries;
};

// 写:立刻写本地 + 防抖推服务器(白名单 key)
export const cloudSet = (key, value) => {
  localSet(key, value);
  scheduleCloudPut(key);
};

// 删:立刻删本地 + 推服务器删除(白名单 key)
export const cloudRemove = (key) => {
  localRemove(key);
  if (!isSynced(key)) return;
  if (matchesKeys(key, LIVE_KEYS)) scheduleCloudPut(key);
  else {
    clearTimeout(pendingTimers.get(key));
    pendingTimers.delete(key);
    api(`/api/kv/${encodeURIComponent(key)}`, { method: 'DELETE' }).catch(() => {});
  }
};

// ---------------- 启动期同步:服务器 → 本地 ----------------
// 行为:登录后,在 UI 渲染主体之前调用一次。
//   1. GET /api/kv → 拿到服务器全量
//   2. 服务器有数据 → 覆盖本地(服务器为权威源)
//   3. 首次迁移本地数据；队列和独立历史记录支持逐项补迁
//   返回 'hydrated' | 'migrated' | 'offline'
export const refreshCloudStorage = async (keys) => {
  const matches = (key) => isSynced(key) && (!keys || matchesKeys(key, keys));
  // 旧模块仍遵守登录时以服务器为准；只先重试队列与历史的离线写入。
  await flushCloudPending(LIVE_KEYS);
  const before = new Map(cloudEntries('').filter(([key]) => matches(key)).map(([key, value]) => [key, JSON.stringify(value)]));
  let serverData = null;
  try {
    serverData = await api('/api/kv');
  } catch (e) {
     
    console.warn('[cloud] hydrate offline', e?.message || e);
    return 'offline';
  }

  const dirty = dirtyKeys();
  for (const [key, value] of Object.entries(serverData || {})) {
    if (!matches(key) || dirty.has(key)) continue;
    const current = localGet(key, null);
    if ((before.get(key) ?? 'null') !== JSON.stringify(current)) continue;
    localSet(key, value);
  }
  let migrated = false;
  const migratedKeys = [];
  for (const [key] of before) {
    if (!Object.hasOwn(serverData || {}, key) && !dirty.has(key)
      && (Object.keys(serverData || {}).length === 0 || matchesKeys(key, LIVE_KEYS))) {
      scheduleCloudPut(key);
      migratedKeys.push(key);
      migrated = true;
    }
  }
  if (!await flushCloudPending([...LIVE_KEYS, ...migratedKeys])) return 'offline';
  return migrated ? 'migrated' : 'hydrated';
};

export const hydrateCloudStorage = () => refreshCloudStorage();

// 仅在使用这些数据的页面订阅，返回页面或恢复联网时刷新。
export const watchCloudStorage = (keys, onRefresh) => {
  let disposed = false;
  let refreshing = false;
  const refresh = async () => {
    if (refreshing || document.visibilityState === 'hidden') return;
    refreshing = true;
    try {
      const status = await refreshCloudStorage(keys);
      if (!disposed) onRefresh(status);
    } finally { refreshing = false; }
  };
  const onStorage = (event) => {
    if (event.key === null || matchesKeys(event.key, keys)) void refresh();
  };
  const events = ['focus', 'online', 'cloud-hydrated'];
  for (const event of events) window.addEventListener(event, refresh);
  window.addEventListener('storage', onStorage);
  document.addEventListener('visibilitychange', refresh);
  const timer = setInterval(refresh, 15000);
  void refresh();
  return () => {
    disposed = true;
    clearInterval(timer);
    for (const event of events) window.removeEventListener(event, refresh);
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', refresh);
  };
};
