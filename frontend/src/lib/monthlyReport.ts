// Monthly progress report ("Informe TR FIT") built from the last weekly
// progression runs, printed to PDF via the browser (no PDF lib, no cost).
import type { ProgressionRun } from '@/hooks/useProgressionRuns';

export const REPORT_WEEKS = 4;

export interface ReportRow {
  exercise: string;
  load: string;
  progression: string;
  /** Load went up this block: highlighted like the coach's PDF. */
  loadChanged: boolean;
}
export interface ReportGroup {
  group: string;
  rows: ReportRow[];
}
export interface MonthlyReport {
  athleteName: string;
  period: string;
  compliance: number | null;
  complianceLabel: string;
  status: string;
  groups: ReportGroup[];
}

// muscle_group is "Base - Detalle" (e.g. "Piernas - Cuadriceps").
const SECTION: Record<string, string> = {
  piernas: 'Tren inferior (piernas y pantorrillas)',
  gluteos: 'Tren inferior (piernas y pantorrillas)',
  pantorrillas: 'Tren inferior (piernas y pantorrillas)',
  pecho: 'Pectorales y espalda',
  espalda: 'Pectorales y espalda',
  hombros: 'Hombros (deltoides)',
  biceps: 'Brazos (bíceps y tríceps)',
  triceps: 'Brazos (bíceps y tríceps)',
};

function sectionFor(mg: string | null | undefined): string {
  const base = (mg ?? 'Otros').split('-')[0].trim();
  const key = base
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  return SECTION[key] ?? base;
}

const fmt = (kg: number | null) => (kg === null ? '—' : `${kg} kg`);
const arrow = (a: string, b: string) => (a === b ? a : `${a} → ${b}`);

export function buildMonthlyReport(
  runs: ProgressionRun[],
  athleteName: string
): MonthlyReport | null {
  // Server returns runs newest first.
  const used = runs.filter((r) => r.status !== 'failed').slice(0, REPORT_WEEKS);
  if (used.length === 0) return null;

  // Oldest "from" vs newest "to" per exercise over the window.
  const byEx = new Map<
    number,
    {
      name: string;
      group: string;
      fromKg: number | null;
      toKg: number | null;
      repsFrom: string;
      repsTo: string;
    }
  >();
  for (const run of [...used].reverse()) {
    for (const b of run.weights_bumped) {
      const cur = byEx.get(b.exercise_id);
      if (cur) {
        cur.toKg = b.to_kg;
        cur.repsTo = b.reps_to;
      } else {
        byEx.set(b.exercise_id, {
          name: b.exercise_name,
          group: sectionFor(b.muscle_group),
          fromKg: b.from_kg,
          toKg: b.to_kg,
          repsFrom: b.reps_from ?? b.reps_to,
          repsTo: b.reps_to,
        });
      }
    }
  }

  const groups: ReportGroup[] = [];
  for (const e of byEx.values()) {
    let g = groups.find((x) => x.group === e.group);
    if (!g) groups.push((g = { group: e.group, rows: [] }));
    g.rows.push({
      exercise: e.name,
      load: arrow(fmt(e.fromKg), fmt(e.toKg)),
      progression: arrow(e.repsFrom, e.repsTo),
      loadChanged: e.fromKg !== e.toKg,
    });
  }
  const order = [...new Set(Object.values(SECTION))];
  const rank = (s: string) => (order.includes(s) ? order.indexOf(s) : 99);
  groups.sort((a, b) => rank(a.group) - rank(b.group));

  const comps = used
    .map((r) => r.compliance)
    .filter((c): c is number => c !== null);
  const compliance = comps.length
    ? comps.reduce((a, b) => a + b, 0) / comps.length
    : null;
  const pct = compliance === null ? null : Math.round(compliance * 100);

  const month = new Date(used[0].ran_at).toLocaleDateString('es-AR', {
    month: 'long',
    year: 'numeric',
  });

  return {
    athleteName,
    period: month.charAt(0).toUpperCase() + month.slice(1).replace(' de ', ' '),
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
    groups,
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

// Visual language mirrors the athlete app (tr-fit-app global.css): neutral
// shadcn palette, brand blue, rounded bordered cards, small uppercase
// eyebrows, tabular numbers.
export function renderReportHtml(
  r: MonthlyReport,
  notes: string,
  logoUrl?: string
): string {
  const sections = r.groups
    .map(
      (g, i) => `
<section class="card">
  <div class="card-head"><span class="eyebrow">${String(i + 1).padStart(2, '0')}</span><h2>${esc(g.group)}</h2></div>
  <table>
    <thead><tr><th>Ejercicio</th><th>Carga</th><th>Reps / series</th></tr></thead>
    <tbody>${g.rows
      .map(
        (row) =>
          `<tr${row.loadChanged ? ' class="up"' : ''}><td>${esc(row.exercise)}</td><td class="num"><span>${esc(row.load)}</span></td><td class="num">${esc(row.progression)}</td></tr>`
      )
      .join('')}</tbody>
  </table>
</section>`
    )
    .join('');

  const paras = notes
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
    .join('');

  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<title>Informe_TRFIT_${esc(r.athleteName.replace(/\s+/g, '_'))}</title>
<style>
  :root {
    --fg: hsl(0 0% 3.9%); --muted: hsl(0 0% 96.1%); --muted-fg: hsl(0 0% 45.1%);
    --border: hsl(0 0% 89.8%); --brand: hsl(205 100% 58%);
    --brand-tint: hsl(205 100% 58% / 0.15); --brand-ink: hsl(205 100% 38%);
  }
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: var(--fg); font: 13px/1.45 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; }
  .eyebrow { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .2em; color: var(--muted-fg); }
  header { display: flex; align-items: center; gap: 14px; padding-bottom: 16px; margin-bottom: 18px; border-bottom: 1px solid var(--border); }
  header img { width: 52px; height: 52px; border-radius: 12px; border: 1px solid var(--border); }
  header h1 { margin: 2px 0 0; font-size: 26px; font-weight: 700; letter-spacing: -.02em; }
  header .right { margin-left: auto; text-align: right; }
  header .right b { display: block; font-size: 15px; margin-top: 2px; }
  .stats { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 14px; }
  .stat { border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; }
  .stat .val { margin-top: 4px; font-size: 18px; font-weight: 700; letter-spacing: -.01em; }
  .stat.brand { background: var(--brand-tint); border-color: transparent; }
  .stat.brand .val { color: var(--brand-ink); }
  .status { font-size: 13px !important; font-weight: 600 !important; }
  .card { border: 1px solid var(--border); border-radius: 10px; margin-top: 12px; overflow: hidden; page-break-inside: avoid; }
  .card-head { display: flex; align-items: baseline; gap: 10px; padding: 12px 14px; border-bottom: 1px solid var(--border); }
  .card-head .eyebrow { color: var(--brand); }
  h2 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -.01em; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th:nth-child(2), td:nth-child(2) { width: 24%; }
  th:nth-child(3), td:nth-child(3) { width: 26%; }
  th { background: var(--muted); text-align: left; padding: 7px 14px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em; color: var(--muted-fg); }
  td { padding: 9px 14px; border-top: 1px solid var(--border); }
  tbody tr:first-child td { border-top: 0; }
  td:first-child { font-weight: 500; }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  tr.up td:nth-child(2) span { background: var(--brand-tint); color: var(--brand-ink); font-weight: 700; padding: 2px 8px; border-radius: 999px; }
  .notes { margin-top: 14px; border-radius: 10px; background: var(--muted); border-left: 3px solid var(--brand); padding: 14px 16px; page-break-inside: avoid; }
  .notes .eyebrow { color: var(--brand); }
  .notes p { margin: 8px 0 0; }
  footer { margin-top: 18px; text-align: center; }
</style></head><body>
<header>
  ${logoUrl ? `<img src="${esc(logoUrl)}" alt="">` : ''}
  <div><div class="eyebrow">Tato Robles · Nutrición y deporte</div><h1>TR FIT</h1></div>
  <div class="right"><div class="eyebrow">Informe mensual</div><b>${esc(r.period)}</b></div>
</header>
<div class="stats">
  <div class="stat"><div class="eyebrow">Alumno</div><div class="val">${esc(r.athleteName)}</div></div>
  <div class="stat brand"><div class="eyebrow">Cumplimiento</div><div class="val">${esc(r.complianceLabel)}</div></div>
</div>
<div class="stat"><div class="eyebrow">Estado</div><div class="val status">${esc(r.status)}</div></div>
${sections}
${paras ? `<div class="notes"><div class="eyebrow">Notas del entrenador</div>${paras}</div>` : ''}
<footer class="eyebrow">TR FIT</footer>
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
