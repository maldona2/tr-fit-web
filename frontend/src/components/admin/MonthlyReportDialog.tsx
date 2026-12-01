import { useMemo, useState } from 'react';
import { FileDown, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { api } from '@/lib/api';
import {
  REPORT_WEEKS,
  buildMonthlyReport,
  printReport,
  renderReportHtml,
} from '@/lib/monthlyReport';
import type { ProgressionRun } from '@/hooks/useProgressionRuns';

// Coach's monthly PDF for the athlete (to send over WhatsApp): last
// REPORT_WEEKS progression runs + optional AI-drafted "Notas del entrenador".
export function MonthlyReportDialog({
  userId,
  athleteName,
  runs,
}: {
  userId: string;
  athleteName: string;
  runs: ProgressionRun[];
}) {
  const report = useMemo(
    () => buildMonthlyReport(runs, athleteName),
    [runs, athleteName]
  );
  const [notes, setNotes] = useState('');
  const [drafting, setDrafting] = useState(false);

  if (!report) return null;

  async function draftWithAi() {
    if (!report) return;
    setDrafting(true);
    try {
      const r = await api.post<{ notes: string }>(
        `/admin/users/${userId}/report-notes`,
        {
          athlete_name: report.athleteName,
          period: report.period,
          compliance: report.compliance,
          groups: report.groups.map((g) => ({
            group: g.group,
            rows: g.rows.map(({ exercise, load, progression }) => ({
              exercise,
              load,
              progression,
            })),
          })),
        }
      );
      setNotes(r.data.notes);
    } catch {
      toast.error('No se pudieron generar las notas. Escribilas a mano.');
    } finally {
      setDrafting(false);
    }
  }

  function download() {
    if (!report) return;
    const logo = `${window.location.origin}/icon.png`;
    if (!printReport(renderReportHtml(report, notes, logo))) {
      toast.error('El navegador bloqueó la ventana. Permití pop-ups.');
    }
  }

  const exercises = report.groups.reduce((n, g) => n + g.rows.length, 0);

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <FileDown size={14} /> Informe mensual
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Informe mensual · {report.period}</DialogTitle>
          <DialogDescription>
            Últimas {REPORT_WEEKS} semanas · {exercises} ejercicios ·
            Cumplimiento {report.complianceLabel}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium">Notas del entrenador</span>
            <Button
              variant="ghost"
              size="sm"
              onClick={draftWithAi}
              disabled={drafting}
            >
              <Sparkles size={14} />
              {drafting ? 'Generando…' : 'Sugerir con IA'}
            </Button>
          </div>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={9}
            placeholder="Opcional. Escribí las notas o pedile un borrador a la IA y editalo."
          />
        </div>

        <DialogFooter>
          <Button onClick={download}>
            <FileDown size={14} /> Descargar PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
