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
  groups: z
    .array(
      z.object({
        group: z.string().max(60),
        rows: z
          .array(
            z.object({
              exercise: z.string().max(160),
              load: z.string().max(60),
              progression: z.string().max(60),
            })
          )
          .max(40),
      })
    )
    .max(20),
});
export type ReportNotesInput = z.infer<typeof reportNotesInput>;

const SYSTEM_PROMPT = `Sos Tato Robles, entrenador de TR FIT (Argentina). Escribís las "NOTAS DEL ENTRENADOR" del informe mensual de un alumno.

Estilo: argentino, cercano, motivador, voseo, con modismos ("chango", "al toque", "hermano", "metiéndole"). Nada de emojis ni markdown.

Estructura (texto plano, 2 párrafos + una frase final):
1. Felicitá o empujá según el cumplimiento (alto = elogio; bajo = exigí más constancia sin retar). Mencioná 1-2 cargas destacadas reales.
2. Explicá los ajustes del bloque: donde subió la carga y bajaron las reps es un salto de fuerza para asimilar el peso nuevo; donde subieron reps/volumen es para seguir sumando estímulo. Usá ejercicios y números reales del informe.
3. Cerrá con una frase corta de aliento que termine en "TR FIT."

Usá sólo los datos provistos; no inventes ejercicios ni números. Máximo 130 palabras. Dirigite al alumno por su primer nombre (o apodo corto natural).`;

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
      { role: 'user', content: JSON.stringify(input) },
    ],
    ...(fixedTemp ? {} : { temperature: 0.7 }),
  });
  const text = completion.choices[0]?.message?.content?.trim();
  if (!text) throw new Error('empty_notes');
  return text;
}
