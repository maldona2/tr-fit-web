// backend/src/routes/platform-fee.ts
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { requireAdmin, requireSuperadmin } from '../middleware/role.js';
import {
  getConfig,
  updateConfig,
  computeCurrent,
  getHistory,
  previewAdjustment,
  applyAdjustment,
  getFeeLog,
  getAdjustmentLog,
  getCurrentPayment,
  recordCurrentPayment,
  getAthleteBillingBreakdown,
} from '../services/platform-fee.service.js';

const router = Router();

router.use(requireAuth, requireAdmin);

router.get('/', async (_req, res) => {
  const [summary, config, payment] = await Promise.all([
    computeCurrent(),
    getConfig(),
    getCurrentPayment(),
  ]);
  res.json({ summary, config, payment });
});

router.post('/payments', requireSuperadmin, async (req, res) => {
  const payment = await recordCurrentPayment(req.user!.id);
  if (!payment) {
    res.status(409).json({ error: 'platform_fee_already_paid' });
    return;
  }
  res.status(201).json(payment);
});

router.get('/history', async (_req, res) => {
  res.json(await getHistory());
});

router.get('/breakdown', async (_req, res) => {
  res.json(await getAthleteBillingBreakdown());
});

router.get('/fee-log', async (_req, res) => {
  res.json(await getFeeLog());
});

router.get('/adjustments', async (_req, res) => {
  res.json(await getAdjustmentLog());
});

// base_fee_ars and reference_usd are deliberately absent: they only move
// together through POST /adjust, which also records the adjustment.
const configBody = z.object({
  current_usd: z.number().positive().optional(),
  price_per_athlete_ars: z.number().nonnegative().optional(),
  revenue_share_pct: z.number().min(0).max(100).optional(),
  adjustment_interval_months: z.number().int().positive().optional(),
  next_adjustment_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  phase: z.enum(['testflight', 'production']).optional(),
  community_fee_ars: z.number().nonnegative().optional(),
  community_fallback_fee_ars: z.number().nonnegative().optional(),
  community_revision_threshold_ars: z.number().nonnegative().optional(),
  ad_share_pct: z.number().min(0).max(100).optional(),
  community_launched_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

router.put('/config', requireSuperadmin, async (req, res) => {
  const parsed = configBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_payload' });
    return;
  }
  res.json(await updateConfig(parsed.data));
});

const dollarBody = z.object({ current_usd: z.number().positive() });

router.put('/dollar', requireSuperadmin, async (req, res) => {
  const parsed = dollarBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_payload' });
    return;
  }
  res.json(await updateConfig({ current_usd: parsed.data.current_usd }));
});

router.post('/adjust', requireSuperadmin, async (req, res) => {
  const parsed = dollarBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'invalid_payload' });
    return;
  }
  const applied = await previewAdjustment(parsed.data.current_usd);
  const config = await applyAdjustment(parsed.data.current_usd);
  res.json({ config, applied });
});

export default router;
