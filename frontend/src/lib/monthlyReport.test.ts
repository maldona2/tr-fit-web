import { describe, expect, it } from 'vitest';
import { buildMonthlyReport, renderReportHtml } from './monthlyReport';
import type { ProgressionRun } from '@/hooks/useProgressionRuns';

const run = (
  week: number,
  over: Partial<ProgressionRun> = {}
): ProgressionRun => ({
  id: String(week),
  ran_at: `2026-11-${String(week).padStart(2, '0')}T12:00:00Z`,
  from_week: week,
  to_week: week + 1,
  compliance: 1,
  weights_bumped: [],
  principals: [],
  sessions_done: 3,
  sessions_planned: 3,
  rpe_avg: 8,
  status: 'success',
  error_message: null,
  ...over,
});

const hip = (value: number, reps: number[]) => ({
  exercise_id: 1,
  exercise_name: 'Hip Thrust',
  muscle_group: 'Gluteos - Mayor',
  sets: reps.map((r) => ({ value, unit: 'kg', reps: r })),
});

const bump = (
  from_kg: number,
  to_kg: number,
  reps_from: string,
  reps_to: string
) => ({
  exercise_id: 2,
  exercise_name: 'Remo con Mancuernas <45º>',
  muscle_group: 'Espalda - Dorsal',
  from_kg,
  to_kg,
  reps_from,
  reps_to,
});

describe('buildMonthlyReport', () => {
  // API order: newest first.
  const runs = [
    run(17, {
      principals: [hip(115, [3, 3, 3])],
      weights_bumped: [bump(10, 12.5, '12', '4')],
      sessions_done: 2,
      rpe_avg: 9,
      compliance: '0.8' as unknown as number, // pg NUMERIC safety
    }),
    run(16, { status: 'failed', principals: [hip(999, [1])] }),
    run(15, { weights_bumped: [bump(10, 10, '8', '10')] }),
    run(14, { principals: [hip(105, [5, 5, 5])], rpe_avg: null }),
  ];
  const r = buildMonthlyReport(runs, 'Mili')!;

  it('lays out weeks oldest → newest, skipping failed runs', () => {
    expect(r.weeks.map((w) => w.week)).toEqual([14, 15, 17]);
    expect(r.rows[0]).toMatchObject({
      exercise: 'Hip Thrust',
      principal: true,
      cells: ['105 kg\n3 × 5 reps', null, '115 kg\n3 × 3 reps'],
      balance: { kind: 'peso', label: 'Subida en peso (+10 kg)' },
    });
    expect(r.rows[1].cells).toEqual([null, '10 kg\n8→10', '10→12.5 kg\n12→4']);
    expect(r.rows[1].balance.kind).toBe('peso');
  });

  it('aggregates attendance, RPE, Epley and balance counts', () => {
    expect(r.attendance).toEqual({ done: 8, planned: 9 });
    expect(r.rpeAvg).toBe(8.5);
    expect(r.compliance).toBeCloseTo((1 + 1 + 0.8) / 3);
    expect(r.e1rm[0].points).toEqual([122.5, null, 126.5]);
    expect(r.balanceCounts).toEqual({ peso: 2, repes: 0, estable: 0, bajo: 0 });
  });

  it('flags load drops and escapes HTML', () => {
    const down = buildMonthlyReport(
      [run(2, { weights_bumped: [bump(26, 17.5, '12', '8')] })],
      'x'
    )!;
    expect(down.rows[0].balance).toEqual({
      kind: 'bajo',
      label: 'Bajó carga (−8.5 kg)',
    });
    const html = renderReportHtml(r, 'Hola\n\nChau');
    expect(html).toContain('Remo con Mancuernas &lt;45º&gt;');
    expect(html).toContain('<p>Chau</p>');
    expect(html.indexOf('Notas del entrenador')).toBeLessThan(
      html.indexOf('Evolución semana a semana')
    );
  });

  it('returns null without usable runs', () => {
    expect(buildMonthlyReport([], 'x')).toBeNull();
  });
});
