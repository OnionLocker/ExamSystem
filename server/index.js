import express from 'express';
import cors from 'cors';
import http from 'node:http';

import { authRouter, authMiddleware } from './auth.js';
import kvRouter from './routes/kv.js';
import uploadsRouter from './routes/uploads.js';
import questionsRouter from './routes/questions.js';
import referenceQuestionsRouter from './routes/referenceQuestions.js';
import learnerRouter from './routes/learner.js';
import errorPatternsRouter from './routes/errorPatterns.js';
import practiceRouter from './routes/practice.js';
import quotaRouter from './routes/quota.js';
import kaodianRouter from './routes/kaodian.js';
import knowledgeContentRouter from './routes/knowledgeContent.js';
import dailyPlansRouter from './routes/dailyPlans.js';
import shenlunRouter from './routes/shenlun.js';
import speedMathRouter from './routes/speedMath.js';
import screenRecordingsRouter from './routes/screenRecordings.js';

const app = express();

app.use(cors());
app.use(express.json({ limit: '25mb' }));


// 所有 /api/* 先过鉴权（内部会放行 /health 与 /auth/*）
app.use('/api', authMiddleware);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'exam-system-backend', time: new Date().toISOString() });
});

app.use('/api/auth',           authRouter);
app.use('/api/kv',             kvRouter);
app.use('/api/uploads',        uploadsRouter);
app.use('/api/questions',      questionsRouter);
app.use('/api/reference-questions', referenceQuestionsRouter);
app.use('/api/learner',          learnerRouter);
app.use('/api/learner/error-patterns', errorPatternsRouter);
app.use('/api/practice',       practiceRouter);
app.use('/api/quota',          quotaRouter);
app.use('/api/kaodian',         kaodianRouter);
app.use('/api/knowledge-content', knowledgeContentRouter);
app.use('/api/daily-plans',     dailyPlansRouter);
app.use('/api/shenlun',         shenlunRouter);
app.use('/api/speed-math',      speedMathRouter);
app.use('/api/screen-recordings', screenRecordingsRouter);

app.use((err, _req, res, _next) => {
  console.error('[api error]', err);
  res.status(500).json({ error: err.message || 'internal error' });
});

const PORT = process.env.PORT || 3001;

const server = http.createServer(app);
// 允许大视频录屏长时流式上传，不触发 Node 默认 5 分钟 requestTimeout
server.requestTimeout = 0;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[api] listening on http://localhost:${PORT}`);
});
