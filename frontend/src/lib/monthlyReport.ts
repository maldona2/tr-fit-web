// Monthly progress report ("Informe TR FIT") built from the last weekly
// progression runs, printed to PDF via the browser (no PDF lib, no cost).
import type { ProgressionRun } from '@/hooks/useProgressionRuns';

export const REPORT_WEEKS = 4;

export type BalanceKind = 'peso' | 'repes' | 'estable' | 'bajo';
export interface Balance {
  kind: BalanceKind;
  label: string;
}
export interface ReportRow {
  exercise: string;
  principal: boolean;
  /** One cell per report week (oldest first); null = not trained/changed. */
  cells: (string | null)[];
  balance: Balance;
}
export interface WeekInfo {
  week: number;
  sessionsDone: number;
  rpeAvg: number | null;
}
export interface E1rmSeries {
  exercise: string;
  unit: string;
  points: (number | null)[];
}
export interface MonthlyReport {
  athleteName: string;
  period: string;
  weeks: WeekInfo[];
  compliance: number | null;
  complianceLabel: string;
  status: string;
  attendance: { done: number; planned: number } | null;
  rpeAvg: number | null;
  rows: ReportRow[];
  e1rm: E1rmSeries[];
  balanceCounts: Record<BalanceKind, number>;
}

// muscle_group is "Base - Detalle" (e.g. "Piernas - Cuadriceps").
const ORDER = [
  'piernas',
  'gluteos',
  'pantorrillas',
  'pecho',
  'espalda',
  'hombros',
  'biceps',
  'triceps',
];
const rankOf = (mg: string | null | undefined) => {
  const key = (mg ?? '')
    .split('-')[0]
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  const i = ORDER.indexOf(key);
  return i === -1 ? ORDER.length : i;
};

const num = (n: number) => String(Number(n.toFixed(2)));
const signed = (d: number, unit: string) =>
  `${d > 0 ? '+' : '−'}${num(Math.abs(d))} ${unit}`;

// Epley: weight × (1 + reps/30), same formula as backend epley.service.
const epley = (v: number, reps: number) => v * (1 + reps / 30);

function principalCell(
  sets: ProgressionRun['principals'][number]['sets']
): string {
  const unit = sets[0]?.unit ?? 'kg';
  const values = new Set(sets.map((s) => s.value));
  if (values.size === 1) {
    const v = sets[0].value;
    const same = sets.every((s) => s.reps === sets[0].reps);
    const reps = same
      ? `${sets.length} × ${sets[0].reps} reps`
      : `${sets.map((s) => s.reps).join(' · ')} reps`;
    return v === null ? reps : `${num(v)} ${unit}\n${reps}`;
  }
  return sets
    .map((s) => `${s.value === null ? '—' : num(s.value)}×${s.reps}`)
    .join(' · ');
}

function accessoryCell(b: ProgressionRun['weights_bumped'][number]): string {
  const load =
    b.from_kg !== null && b.to_kg !== null && b.from_kg !== b.to_kg
      ? `${num(b.from_kg)}→${num(b.to_kg)} kg`
      : b.to_kg === null
        ? '—'
        : `${num(b.to_kg)} kg`;
  const reps =
    b.reps_from && b.reps_from !== b.reps_to
      ? `${b.reps_from}→${b.reps_to}`
      : b.reps_to;
  return `${load}\n${reps}`;
}

function balanceFor(
  from: number | null,
  to: number | null,
  unit: string,
  repsChanged: boolean
): Balance {
  const d = from !== null && to !== null ? to - from : 0;
  if (d > 0) return { kind: 'peso', label: `Subida en peso (${signed(d, unit)})` };
  if (d < 0) return { kind: 'bajo', label: `Bajó carga (${signed(d, unit)})` };
  if (repsChanged) return { kind: 'repes', label: 'Subida en repes / volumen' };
  return { kind: 'estable', label: `Estable${to === null ? '' : ` en ${num(to)} ${unit}`}` };
}

export function buildMonthlyReport(
  runs: ProgressionRun[],
  athleteName: string
): MonthlyReport | null {
  // Server returns runs newest first; the report reads oldest → newest.
  const used = runs
    .filter((r) => r.status !== 'failed')
    .slice(0, REPORT_WEEKS)
    .reverse();
  if (used.length === 0) return null;
  const W = used.length;

  type Acc = {
    name: string;
    rank: number;
    principal: boolean;
    cells: (string | null)[];
    first: number | null;
    last: number | null;
    unit: string;
    repsChanged: boolean;
    e1rm: (number | null)[];
  };
  const byEx = new Map<number, Acc>();
  const get = (id: number, name: string, mg: string | null, principal: boolean) => {
    let a = byEx.get(id);
    if (!a) {
      a = {
        name,
        rank: rankOf(mg),
        principal,
        cells: Array(W).fill(null),
        first: null,
        last: null,
        unit: 'kg',
        repsChanged: false,
        e1rm: Array(W).fill(null),
      };
      byEx.set(id, a);
    }
    return a;
  };

  used.forEach((run, w) => {
    for (const p of run.principals) {
      const a = get(p.exercise_id, p.exercise_name, p.muscle_group, true);
      a.cells[w] = principalCell(p.sets);
      a.unit = p.sets[0]?.unit ?? 'kg';
      const weighted = p.sets.filter((s) => s.value !== null);
      if (weighted.length) {
        const top = Math.max(...weighted.map((s) => s.value!));
        a.first ??= top;
        a.last = top;
        a.e1rm[w] = Number(
          Math.max(...weighted.map((s) => epley(s.value!, s.reps))).toFixed(1)
        );
      }
    }
    for (const b of run.weights_bumped) {
      const a = get(b.exercise_id, b.exercise_name, b.muscle_group, false);
      a.cells[w] = accessoryCell(b);
      a.first ??= b.from_kg;
      a.last = b.to_kg;
      if (b.reps_from && b.reps_from !== b.reps_to) a.repsChanged = true;
    }
  });

  const rows: ReportRow[] = [...byEx.values()]
    .sort(
      (a, b) =>
        Number(b.principal) - Number(a.principal) || a.rank - b.rank
    )
    .map((a) => ({
      exercise: a.name,
      principal: a.principal,
      cells: a.cells,
      balance: balanceFor(a.first, a.last, a.unit, a.repsChanged),
    }));

  const balanceCounts: Record<BalanceKind, number> = {
    peso: 0,
    repes: 0,
    estable: 0,
    bajo: 0,
  };
  for (const r of rows) balanceCounts[r.balance.kind]++;

  const e1rm = [...byEx.values()]
    .filter((a) => a.principal && a.e1rm.some((v) => v !== null))
    .map((a) => ({ exercise: a.name, unit: a.unit, points: a.e1rm }));

  const avg = (xs: number[]) =>
    xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null;

  const compliance = avg(
    used
      .filter((r) => r.compliance !== null)
      .map((r) => Number(r.compliance)) // pg NUMERIC can arrive as a string
  );
  const pct = compliance === null ? null : Math.round(compliance * 100);

  const planned = used[used.length - 1].sessions_planned;
  const done = used.reduce((s, r) => s + r.sessions_done, 0);
  const rpe = avg(
    used.map((r) => r.rpe_avg).filter((x): x is number => x !== null)
  );

  const month = new Date(used[W - 1].ran_at).toLocaleDateString('es-AR', {
    month: 'long',
    year: 'numeric',
  });

  return {
    athleteName,
    period: month.charAt(0).toUpperCase() + month.slice(1).replace(' de ', ' '),
    weeks: used.map((r) => ({
      week: r.from_week,
      sessionsDone: r.sessions_done,
      rpeAvg: r.rpe_avg,
    })),
    compliance,
    complianceLabel:
      pct === null
        ? '—'
        : `${pct}% (${pct >= 90 ? 'Óptimo' : pct >= 60 ? 'Bueno' : 'A mejorar'})`,
    status:
      pct === null || pct >= 90
        ? 'Aprobado para progresión de cargas y volumen'
        : pct >= 60
          ? 'Progresión parcial: sumar constancia'
          : 'Priorizar constancia antes de progresar',
    attendance: planned ? { done, planned: planned * W } : null,
    rpeAvg: rpe === null ? null : Number(rpe.toFixed(1)),
    rows,
    e1rm,
    balanceCounts,
  };
}

/** Compact payload for the AI notes endpoint. */
export function reportNotesPayload(r: MonthlyReport) {
  return {
    athlete_name: r.athleteName,
    period: r.period,
    compliance: r.compliance,
    attendance: r.attendance,
    rpe_avg: r.rpeAvg,
    weeks: r.weeks.map((w) => `SEM ${w.week}`),
    rows: r.rows.map((row) => ({
      exercise: row.exercise,
      weeks: row.cells.map((c) => (c ?? '—').replace('\n', ' · ')),
      balance: row.balance.label,
    })),
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!
  );

// Palette from tr-fit-app global.css (brand + light chart colors).
const SERIES = [
  'hsl(205 100% 58%)',
  'hsl(173 58% 39%)',
  'hsl(12 76% 61%)',
  'hsl(43 74% 50%)',
  'hsl(197 37% 24%)',
];

function e1rmChart(r: MonthlyReport): string {
  if (!r.e1rm.length) return '';
  const Wd = 340;
  const H = 170;
  const pad = { l: 30, r: 22, t: 14, b: 22 };
  const vals = r.e1rm.flatMap((s) => s.points.filter((p): p is number => p !== null));
  const max = Math.ceil((Math.max(...vals) * 1.1) / 10) * 10 || 10;
  const n = r.weeks.length;
  const x = (i: number) =>
    pad.l + (n === 1 ? (Wd - pad.l - pad.r) / 2 : (i * (Wd - pad.l - pad.r)) / (n - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);

  const grid = [0, max]
    .map(
      (g) =>
        `<line x1="${pad.l}" x2="${Wd - pad.r}" y1="${y(g)}" y2="${y(g)}" class="grid"/><text x="${pad.l - 6}" y="${y(g) + 3}" class="ax" text-anchor="end">${num(g)}</text>`
    )
    .join('');
  const xs = r.weeks
    .map(
      (w, i) =>
        `<text x="${x(i)}" y="${H - 6}" class="ax" text-anchor="middle">SEM ${w.week}</text>`
    )
    .join('');
  const lines = r.e1rm
    .map((s, si) => {
      const c = SERIES[si % SERIES.length];
      const pts = s.points
        .map((p, i) => (p === null ? null : [x(i), y(p), p] as const))
        .filter((p) => p !== null);
      const path = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ');
      const dots = pts
        .map(
          (p) =>
            `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="${c}"/><text x="${p[0]}" y="${p[1] - 6}" class="pt" fill="${c}" text-anchor="middle">${num(p[2])}</text>`
        )
        .join('');
      return `<path d="${path}" fill="none" stroke="${c}" stroke-width="2"/>${dots}`;
    })
    .join('');
  const legend = r.e1rm
    .map(
      (s, si) =>
        `<span><i style="background:${SERIES[si % SERIES.length]}"></i>${esc(s.exercise)}</span>`
    )
    .join('');
  return `<div class="chart"><div class="eyebrow">1RM estimado en principales (Epley)</div>
<svg viewBox="0 0 ${Wd} ${H}" width="100%">${grid}${xs}${lines}</svg>
<div class="legend">${legend}</div></div>`;
}

const BALANCE_LABEL: Record<BalanceKind, string> = {
  peso: 'Subida en peso / fuerza',
  repes: 'Subida en repes / volumen',
  estable: 'Estabilidad / base técnica',
  bajo: 'Bajó carga / descarga',
};

function balanceChart(r: MonthlyReport): string {
  const total = r.rows.length;
  if (!total) return '';
  const bars = (Object.keys(BALANCE_LABEL) as BalanceKind[])
    .filter((k) => r.balanceCounts[k] > 0)
    .map((k) => {
      const n = r.balanceCounts[k];
      const pct = Math.round((n / total) * 100);
      return `<div class="bar"><div class="bar-label"><span>${BALANCE_LABEL[k]}</span><b>${pct}% (${n})</b></div><div class="track"><div class="fill b-${k}" style="width:${pct}%"></div></div></div>`;
    })
    .join('');
  return `<div class="chart"><div class="eyebrow">Balance del mes (${total} ejercicios)</div>${bars}</div>`;
}

// Visual language mirrors the athlete app (tr-fit-app global.css): neutral
// shadcn palette, brand blue, rounded bordered cards, small uppercase
// eyebrows, tabular numbers.
export function renderReportHtml(
  r: MonthlyReport,
  notes: string,
  logoUrl?: string
): string {
  const head = r.weeks
    .map(
      (w) =>
        `<th>SEM ${w.week}<small>${
          r.attendance ? `${w.sessionsDone}/${r.attendance.planned / r.weeks.length} ses` : `${w.sessionsDone} ses`
        }${w.rpeAvg === null ? '' : ` · RPE ${num(w.rpeAvg)}`}</small></th>`
    )
    .join('');
  const body = r.rows
    .map(
      (row) =>
        `<tr><td class="ex">${esc(row.exercise)}${row.principal ? ' <em>Principal</em>' : ''}</td>${row.cells
          .map((c) => `<td class="num">${c === null ? '<span class="dash">—</span>' : esc(c).replace('\n', '<small>') + '</small>'}</td>`)
          .join('')}<td><span class="tag b-${row.balance.kind}">${esc(row.balance.label)}</span></td></tr>`
    )
    .join('');

  const paras = notes
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  const first = r.weeks[0].week;
  const last = r.weeks[r.weeks.length - 1].week;
  const attendancePct = r.attendance
    ? Math.round((r.attendance.done / r.attendance.planned) * 100)
    : null;

  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>Informe_TRFIT_${esc(r.athleteName.replace(/\s+/g, '_'))}</title>
<style>
  :root {
    --fg: hsl(0 0% 3.9%); --muted: hsl(0 0% 96.1%); --muted-fg: hsl(0 0% 45.1%);
    --border: hsl(0 0% 89.8%); --brand: hsl(205 100% 58%);
    --brand-tint: hsl(205 100% 58% / 0.15); --brand-ink: hsl(205 100% 38%);
    --ok: hsl(173 58% 39%); --ok-tint: hsl(173 58% 39% / 0.14);
    --warn: hsl(38 92% 40%); --warn-tint: hsl(38 92% 50% / 0.16);
  }
  /* Margins live in the layout: the print dialog's "Margins: None" overrides
     @page. The table header/footer groups repeat on every printed page. */
  @page { size: A4; margin: 0; }
  .sheet { display: table; width: 100%; table-layout: fixed; }
  .sheet-top { display: table-header-group; break-inside: avoid; }
  .sheet-bottom { display: table-footer-group; break-inside: avoid; }
  .sheet-top div, .sheet-bottom div { height: 14mm; }
  .sheet-body { padding: 0 14mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: var(--fg); font: 12px/1.45 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  .eyebrow { font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .18em; color: var(--muted-fg); }
  header { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; margin-bottom: 12px; border-bottom: 1px solid var(--border); }
  header img { width: 46px; height: 46px; border-radius: 12px; border: 1px solid var(--border); }
  header h1 { margin: 2px 0 0; font-size: 24px; font-weight: 700; letter-spacing: -.02em; }
  header .right { margin-left: auto; text-align: right; }
  header .right b { display: block; font-size: 14px; margin-top: 2px; }
  .stats { display: grid; grid-template-columns: 1.4fr 1fr 1fr 1fr; gap: 8px; }
  .stat { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
  .stat .val { margin-top: 3px; font-size: 16px; font-weight: 700; letter-spacing: -.01em; }
  .stat .sub { color: var(--muted-fg); font-size: 11px; }
  .stat.brand { background: var(--brand-tint); border-color: transparent; }
  .stat.brand .val { color: var(--brand-ink); }
  .status { margin-top: 8px; font-size: 12px; color: var(--muted-fg); }
  .status b { color: var(--fg); }
  .notes { margin-top: 10px; border-radius: 10px; background: var(--muted); border-left: 3px solid var(--brand); padding: 12px 14px; page-break-inside: avoid; }
  .notes .eyebrow { color: var(--brand); }
  .notes p { margin: 6px 0 0; }
  h2 { margin: 16px 0 8px; break-after: avoid; }
  .card { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 10.5px; }
  th { background: var(--muted); text-align: left; padding: 7px 8px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--muted-fg); vertical-align: top; }
  th small { display: block; margin-top: 2px; font-weight: 500; letter-spacing: 0; text-transform: none; }
  th:first-child { width: 24%; }
  th:last-child { width: 17%; }
  td { padding: 7px 8px; border-top: 1px solid var(--border); vertical-align: top; }
  tr { page-break-inside: avoid; }
  td.ex { font-weight: 600; }
  td.ex em { display: inline-block; font-style: normal; font-size: 8.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--brand-ink); background: var(--brand-tint); border-radius: 999px; padding: 1px 6px; }
  .num { font-variant-numeric: tabular-nums; font-weight: 600; }
  .num small { display: block; font-weight: 400; color: var(--muted-fg); }
  .dash { color: var(--border); }
  .tag { display: inline-block; font-size: 9.5px; font-weight: 700; border-radius: 6px; padding: 2px 6px; }
  .b-peso { background: var(--brand-tint); color: var(--brand-ink); }
  .b-repes { background: var(--ok-tint); color: var(--ok); }
  .b-estable { background: var(--muted); color: var(--muted-fg); }
  .b-bajo { background: var(--warn-tint); color: var(--warn); }
  .charts { display: grid; grid-template-columns: 1.15fr 1fr; gap: 10px; page-break-inside: avoid; }
  .chart { border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
  .chart svg { display: block; margin-top: 6px; }
  .grid { stroke: var(--border); }
  .ax { font-size: 8.5px; fill: var(--muted-fg); }
  .pt { font-size: 8.5px; font-weight: 700; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; font-size: 10px; }
  .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 4px; }
  .bar { margin-top: 10px; }
  .bar-label { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 4px; }
  .track { height: 10px; border-radius: 999px; background: var(--muted); overflow: hidden; }
  .fill { height: 100%; border-radius: 999px; }
  .fill.b-peso { background: var(--brand); }
  .fill.b-repes { background: var(--ok); }
  .fill.b-estable { background: hsl(0 0% 63%); }
  .fill.b-bajo { background: var(--warn); }
  footer { margin-top: 14px; text-align: center; }
</style></head><body>
<div class="sheet"><div class="sheet-top"><div></div></div><div class="sheet-body">
<header>
  ${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ''}
  <div><div class="eyebrow">Tato Robles · Nutrición y deporte</div><h1>TR FIT</h1></div>
  <div class="right"><div class="eyebrow">Informe mensual · SEM ${first}${first === last ? '' : ` a ${last}`}</div><b>${esc(r.period)}</b></div>
</header>
<div class="stats">
  <div class="stat"><div class="eyebrow">Alumno</div><div class="val">${esc(r.athleteName)}</div></div>
  <div class="stat brand"><div class="eyebrow">Cumplimiento</div><div class="val">${esc(r.complianceLabel)}</div></div>
  <div class="stat"><div class="eyebrow">Asistencia</div><div class="val">${
    r.attendance ? `${attendancePct}%` : `${r.weeks.reduce((s, w) => s + w.sessionsDone, 0)} ses`
  }</div>${r.attendance ? `<div class="sub">${r.attendance.done} de ${r.attendance.planned} sesiones</div>` : ''}</div>
  <div class="stat"><div class="eyebrow">RPE promedio</div><div class="val">${r.rpeAvg === null ? '—' : num(r.rpeAvg)}</div><div class="sub">escala 1–10</div></div>
</div>
<div class="status"><span class="eyebrow">Estado</span> &nbsp;<b>${esc(r.status)}</b></div>
${paras ? `<div class="notes"><div class="eyebrow">Notas del entrenador</div>${paras}</div>` : ''}
<h2 class="eyebrow">Evolución semana a semana</h2>
<div class="card"><table>
  <thead><tr><th>Ejercicio</th>${head}<th>Balance</th></tr></thead>
  <tbody>${body}</tbody>
</table></div>
<h2 class="eyebrow">Análisis gráfico</h2>
<div class="charts">${e1rmChart(r)}${balanceChart(r)}</div>
<footer class="eyebrow">TR FIT</footer>
</div><div class="sheet-bottom"><div></div></div></div>
</body></html>`;
}

/** Opens the report in a new tab and triggers "Guardar como PDF". */
export function printReport(html: string): boolean {
  const w = window.open('', '_blank');
  if (!w) return false;
  w.document.write(html);
  w.document.close();
  // Wait for the logo (a failed image also counts as complete).
  const go = () =>
    Array.from(w.document.images).every((i) => i.complete)
      ? w.print()
      : setTimeout(go, 100);
  setTimeout(go, 100);
  return true;
}
