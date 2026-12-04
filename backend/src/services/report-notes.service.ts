// "Notas del entrenador" for the monthly progress PDF. Optional: the coach can
// also type them by hand. Uses whatever model OPENAI_MODEL points at.

import OpenAI from 'openai';
import { z } from 'zod';
import { env } from '../config/env.js';

const client = new OpenAI({
  apiKey: env.OPENAI_API_KEY,
  timeout: 60_000,
  maxRetries: 1,
});

export const reportNotesInput = z.object({
  athlete_name: z.string().max(120),
  period: z.string().max(60),
  compliance: z.number().min(0).max(1).nullable(),
  attendance: z
    .object({ done: z.number().int().min(0), planned: z.number().int().min(0) })
    .nullable(),
  rpe_avg: z.number().min(0).max(10).nullable(),
  weeks: z.array(z.string().max(20)).max(8),
  rows: z
    .array(
      z.object({
        exercise: z.string().max(160),
        weeks: z.array(z.string().max(80)).max(8),
        balance: z.string().max(80),
      })
    )
    .max(60),
});
export type ReportNotesInput = z.infer<typeof reportNotesInput>;

const SYSTEM_PROMPT = `Sos Tato Robles, entrenador de TR FIT (Argentina). Escribís las "NOTAS DEL ENTRENADOR" del informe mensual de un alumno.

Estilo: argentino, cercano, motivador, voseo, con modismos ("chango", "al toque", "hermano", "metiéndole"). Nada de emojis ni markdown.

Recibís, por ejercicio, lo que hizo cada semana (carga × reps) y un balance del mes; además cumplimiento, asistencia (sesiones hechas / planificadas) y RPE promedio (esfuerzo percibido 1-10).

Estructura (texto plano, 2 párrafos cortos + una frase final; va arriba del informe como "destacado del mes"):
1. Constancia: valorá el cumplimiento y la asistencia (alta = elogio; baja = pedí más constancia sin retar). Leé el RPE promedio: ~7-8 es esfuerzo bien gestionado; 9+ es mucho esfuerzo (cuidar la fatiga); <6 hay margen para apretar más.
2. Progreso: mencioná 2-3 logros concretos con números reales (subidas de carga en principales, repes ganadas). Si algo bajó de carga, explicalo como ajuste o descarga, sin dramatizar.
3. Cerrá con una frase corta de aliento que termine en "TR FIT."

Usá sólo los datos provistos; no inventes ejercicios ni números. Máximo 120 palabras. Dirigite al alumno por su primer nombre (o apodo corto natural).`;

export async function writeReportNotes(input: ReportNotesInput): Promise<string> {
  if (env.EXTERNAL_EFFECTS_ENABLED === 'false') {
    throw new Error('external_effects_disabled');
  }
  // gpt-5 / o-series reject a custom temperature.
  const fixedTemp = /^(gpt-5|o\d)/.test(env.OPENAI_MODEL);
  const completion = await client.chat.completions.create({
    model: env.OPENAI_MODEL,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        // As a percentage: the model read the raw ratio 1 (= 100%) as "low".
        content: JSON.stringify({
          ...input,
          compliance:
            input.compliance === null
              ? null
              : `${Math.round(input.compliance * 100)}%`,
        }),
      },
    ],
    ...(fixedTemp ? {} : { temperature: 0.7 }),
  });
  const text = completion.choices[0]?.message?.content?.trim();
  if (!text) throw new Error('empty_notes');
  return text;
}
