import { api } from '../api.js';

export function resultFromReport({ session, items }) {
  const total = session.total ?? items.length;
  const correct = session.correct ?? items.filter(item => item.is_correct).length;
  return { total, correct, accuracy: total ? Math.round(correct / total * 100) : 0,
    duration_sec: session.duration_sec || 0 };
}

export async function submitPractice(sessionId, body) {
  const path = `/api/practice/sessions/${sessionId}`;
  let result;
  try {
    result = await api(`${path}/submit`, { method: 'POST', body });
  } catch (error) {
    // The grade may already be committed even when the browser lost the reply.
    const report = await api(`${path}/report`).catch(() => null);
    if (!report?.session?.ended_at) throw error;
    return { result: resultFromReport(report), report };
  }
  const report = await api(`${path}/report`).catch(() => null);
  return { result, report };
}
