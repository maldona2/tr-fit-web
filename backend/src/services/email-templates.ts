import { env } from '../config/env.js';
import { escapeHtml } from './mailer/templates.js';

const brandColor = '#000';
const brandName = 'TR Fit';

/**
 * Shared email shell: optional logo header + branded footer.
 * Pass the inner HTML for the body.
 */
function layout(inner: string): string {
  const logo = env.EMAIL_LOGO_URL
    ? `<div style="text-align:center;margin:0 0 24px 0">
         <img src="${env.EMAIL_LOGO_URL}" alt="${brandName}" height="40"
              style="height:40px;width:auto;display:inline-block" />
       </div>`
    : `<div style="text-align:center;margin:0 0 24px 0">
         <span style="font-size:22px;font-weight:800;letter-spacing:1px;color:${brandColor}">${brandName}</span>
       </div>`;

  return `
<div style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px; color:#111">
  ${logo}
  ${inner}
  <hr style="border:none;border-top:1px solid #eee;margin:32px 0 16px 0" />
  <p style="color:#999;font-size:12px;line-height:1.5;text-align:center;margin:0">
    ${brandName} · Entrenamiento inteligente<br />
    Este es un correo automático, no respondas a esta dirección.
  </p>
</div>`;
}

export function verifyTemplate(link: string): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Bienvenido a ${brandName}</h2>
  <p style="line-height:1.6">Confirmá tu email haciendo click acá:</p>
  <p style="margin:24px 0">
    <a href="${link}"
       style="background:${brandColor};color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:600">
      Verificar email
    </a>
  </p>
  <p style="color:#666;font-size:13px;line-height:1.5">
    El link expira en 24 horas. Si no te registraste, ignorá este email.
  </p>`);
}

export function resetCodeTemplate(code: string): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Tu código de recuperación</h2>
  <p style="line-height:1.6">Usá este código para recuperar tu contraseña:</p>
  <p style="margin:24px 0; text-align:center">
    <span style="font-family:monospace;font-size:40px;font-weight:700;letter-spacing:8px;color:${brandColor}">${code}</span>
  </p>
  <p style="color:#666;font-size:13px;line-height:1.5">
    Expira en 15 minutos. Si no pediste esto, ignorá este email.
  </p>`);
}

export function painAlertTemplate(opts: {
  athleteName: string;
  exerciseName: string;
  zone: string;
  intensity: number;
  alertUrl: string;
}): string {
  return layout(`
  <h2 style="margin:0 0 16px 0; color:#b91c1c">⚠️ SOS Dolor — ${opts.athleteName}</h2>
  <p style="line-height:1.6">${opts.athleteName} reportó dolor durante el entrenamiento:</p>
  <ul style="line-height:1.8">
    <li>Ejercicio: <strong>${opts.exerciseName}</strong></li>
    <li>Zona: <strong>${opts.zone}</strong></li>
    <li>Intensidad: <strong>${opts.intensity}/10</strong></li>
  </ul>
  <p style="margin:24px 0">
    <a href="${opts.alertUrl}"
       style="background:#b91c1c;color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:600">
      Ver en dashboard
    </a>
  </p>`);
}

export function cycleEndTemplate(opts: {
  athleteName: string;
  completed: boolean;
  url: string;
}): string {
  const name = escapeHtml(opts.athleteName);
  const title = opts.completed
    ? `${name} terminó la semana 30`
    : `${name} llegó a la semana 30`;
  const body = opts.completed
    ? `En unos minutos vas a tener una rutina nueva en Rutinas pendientes. Revisala, cambiá lo que quieras y aprobala: al aprobarla, ${name} arranca un ciclo nuevo desde la semana 1.`
    : `Es la última semana del ciclo. Cuando la termine, se genera una rutina nueva en Rutinas pendientes para que la revises. Por ahora no tenés que hacer nada.`;
  return layout(`
  <h2 style="margin:0 0 16px 0">${title}</h2>
  <p style="line-height:1.6">${body}</p>
  <p style="margin:24px 0">
    <a href="${opts.url}"
       style="background:${brandColor};color:#fff;padding:12px 20px;text-decoration:none;border-radius:6px;display:inline-block;font-weight:600">
      ${opts.completed ? 'Ver rutinas pendientes' : 'Ver alertas'}
    </a>
  </p>`);
}

export function membershipExpiringTemplate(opts: {
  name: string;
  paidUntil: string;
  daysLeft: number;
}): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Tu plan vence pronto</h2>
  <p style="line-height:1.6">Hola ${opts.name}, tu acceso a ${brandName} vence el
    <strong>${opts.paidUntil}</strong> (en ${opts.daysLeft} días).</p>
  <p style="line-height:1.6">Para renovar, coordiná el pago con tu coach. Una vez
    confirmado, tu cuenta sigue activa sin interrupciones.</p>`);
}

export function membershipExpiredTemplate(opts: { name: string }): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Tu plan venció</h2>
  <p style="line-height:1.6">Hola ${opts.name}, tu acceso a ${brandName} venció.
    Para renovarlo y volver a entrenar, coordiná el pago con tu coach.</p>`);
}

export function openAiAccountAlertTemplate(opts: { reason: string }): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">OpenAI dejó de responder</h2>
  <p style="line-height:1.6">${opts.reason}</p>
  <p style="line-height:1.6">Mientras tanto, las rutinas que necesitan ajuste
    con IA salen con la rutina base sin ajustar para que el coach la revise.</p>
  <p style="line-height:1.6">Cargá crédito o generá una key nueva en
    <a href="https://platform.openai.com/settings/organization/billing">platform.openai.com</a>
    y actualizá <code>OPENAI_API_KEY</code> en Coolify si cambió.</p>`);
}

export function accountApprovedTemplate(opts: { name: string }): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Tu cuenta ya está activa</h2>
  <p style="line-height:1.6">Hola ${opts.name}, tu cuenta de ${brandName} fue
    aprobada. Ya podés entrar a la app y empezar a entrenar.</p>
  <p style="line-height:1.6">Si tenés alguna duda, escribile a tu coach.</p>`);
}

const ars = (n: number) =>
  `$${n.toLocaleString('es-AR', { maximumFractionDigits: 2 })}`;

export function communityRevisionTemplate(opts: {
  average: number;
  threshold: number;
  newFee: number;
  downgraded: boolean;
}): string {
  return layout(`
  <h2 style="margin:0 0 16px 0">Revisión de Comunidad aplicada</h2>
  <p style="line-height:1.6">Se cumplieron 6 meses desde el lanzamiento del módulo Comunidad.</p>
  <ul style="line-height:1.8">
    <li>Promedio mensual de publicidad: <strong>${ars(opts.average)}</strong></li>
    <li>Umbral: <strong>${ars(opts.threshold)}</strong></li>
    <li>Fee fijo de Comunidad desde ahora: <strong>${ars(opts.newFee)}</strong></li>
  </ul>
  <p style="line-height:1.6">${
    opts.downgraded
      ? 'El promedio quedó por debajo del umbral, así que el fee fijo se ajustó según la adenda.'
      : 'El promedio alcanzó el umbral, así que el fee fijo se mantiene.'
  } El 15% sobre la publicidad no cambia.</p>`);
}
