import { Router } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from '../db.js';
import { SPEED_TYPES } from '../speedMath.js';
import { createSpeedStore } from '../speedMathStore.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const speedStore = createSpeedStore(db, {
  dataDir: process.env.EXAM_SPEED_MATH_DIR || path.join(root, 'data/manual-speed-math'),
  reviewDir: process.env.EXAM_SPEED_REVIEW_DIR || path.join(root, 'data/practice-reviews/speed-math'),
});
const router = Router();
router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.get('/types', (_req, res) => res.json(SPEED_TYPES));
router.get('/sessions', (_req, res) => res.json({ sessions: speedStore.list() }));
router.post('/sessions', (req, res) => res.status(201).json(speedStore.create(req.body)));
router.get('/sessions/:id', (req, res) => res.json(speedStore.get(req.params.id)));
router.put('/sessions/:id', (req, res) => res.json(speedStore.save(req.params.id, req.body)));
router.post('/sessions/:id/check-group', (req, res) => {
  if (!Number.isInteger(req.body?.group)) return res.status(400).json({ error: '请指定分组' });
  res.json(speedStore.save(req.params.id, req.body, { checkGroup: req.body.group }));
});
router.post('/sessions/:id/submit', (req, res) => res.json(speedStore.save(req.params.id, req.body, { submit: true })));
router.post('/sessions/:id/images', (req, res) => res.json(speedStore.saveImages(req.params.id, req.body.images)));
router.get('/sessions/:id/images/:qid', (req, res) => res.sendFile(speedStore.imageFile(req.params.id, req.params.qid)));
router.get('/sessions/:id/report', (req, res) => res.json({ ...speedStore.report(req.params.id), comment_markdown: speedStore.comment(req.params.id) }));
router.post('/sessions/:id/seal', (req, res) => res.json(speedStore.seal(req.params.id, req.body.comment_path, req.body.validation_result ?? null)));
router.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.message }));
export default router;
