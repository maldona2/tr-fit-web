import { describe, expect, it } from 'vitest';
import { buildMonthlyReport, renderReportHtml } from './monthlyReport';
import type { ProgressionRun } from '@/hooks/useProgressionRuns';

const run = (
  ran_at: string,
  compliance: number,
  bumps: ProgressionRun['weights_bumped'],
  status: ProgressionRun['status'] = 'success'
): ProgressionRun => ({
  id: ran_at,
  ran_at,
  from_week: 1,
  to_week: 2,
  compliance,
  weights_bumped: bumps,
  principals: [],
  status,
  error_message: null,
});

const bump = (
  id: number,
  mg: string,
  from_kg: number,
  to_kg: number,
  reps_from: string,
  reps_to: string
) => ({
  exercise_id: id,
  exercise_name: `Ej ${id}`,
  muscle_group: mg,
  from_kg,
  to_kg,
  reps_from,
  reps_to,
});

describe('buildMonthlyReport', () => {
  it('spans oldest from → newest to, groups by section, averages compliance', () => {
    // Newest first, like the API.
    const runs = [
      run('2026-08-28T12:00:00Z', 1, [bump(1, 'Hombros - Lateral', 11, 12.5, '12', '6')]),
      run('2026-08-21T12:00:00Z', 0.5, [], 'failed'),
      run('2026-08-14T12:00:00Z', 0.8, [
        bump(1, 'Hombros - Lateral', 10, 11, '15', '12'),
        bump(2, 'Piernas - Cuadriceps', 6, 6, '10x10x10', '12x12x12'),
      ]),
    ];
    const r = buildMonthlyReport(runs, 'Mati <b>')!;
    expect(r.period).toBe('Agosto 2026');
    expect(r.compliance).toBeCloseTo(0.9); // failed run excluded
    expect(r.groups.map((g) => g.group)).toEqual([
      'Tren inferior (piernas y pantorrillas)',
      'Hombros (deltoides)',
    ]);
    expect(r.groups[1].rows[0]).toMatchObject({
      load: '10 kg → 12.5 kg',
      progression: '15 → 6',
      loadChanged: true,
    });
    expect(r.groups[0].rows[0]).toMatchObject({
      load: '6 kg',
      loadChanged: false,
    });
    const html = renderReportHtml(r, 'Hola\n\nChau');
    expect(html).toContain('Mati &lt;b&gt;');
    expect(html).toContain('<p>Chau</p>');
  });

  it('returns null without usable runs', () => {
    expect(buildMonthlyReport([], 'x')).toBeNull();
  });
});
