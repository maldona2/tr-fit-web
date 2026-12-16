import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5001),
  DATABASE_URL: z.url(),
  JWT_SECRET: z.string().min(8),
  EXTERNAL_EFFECTS_ENABLED: z.enum(['true', 'false']).default('true'),
  JWT_EXPIRES_IN: z.string().default('15m'),
  OPENAI_API_KEY: z.string().min(8),
  OPENAI_MODEL: z.string().default('gpt-4o-2024-08-06'),
  CRON_TZ: z.string().default('America/Argentina/Buenos_Aires'),
  PROGRESSION_CRON_SCHEDULE: z.string().default('0 23 * * 0'),
  COMPLIANCE_THRESHOLD: z.coerce.number().min(0).max(1).default(0.6),
  EMAIL_LOGO_URL: z.url().or(z.literal('')).default(''),
  SUPPORT_EMAIL: z.email().optional(),
  APP_URL: z.url().default('http://localhost:5001'),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  APP_DEEP_LINK_SCHEME: z.string().default('trfit'),
  FIREBASE_SERVICE_ACCOUNT_JSON: z
    .string()
    .optional()
    .default('{"type":"service_account","project_id":"test","private_key":"-----BEGIN PRIVATE KEY-----\\nfake\\n-----END PRIVATE KEY-----\\n","client_email":"test@test.iam.gserviceaccount.com"}'),
  FIREBASE_STORAGE_BUCKET: z
    .string()
    .default('tatoroblesfit-2c13e.firebasestorage.app'),
  APNS_KEY_P8: z.string().default(''),
  APNS_KEY_ID: z.string().default(''),
  APNS_TEAM_ID: z.string().default('W6DLX49R4D'),
  APNS_BUNDLE_ID: z.string().default('com.trfit.app'),
  APNS_HOST: z.string().default('api.push.apple.com'),
  OWNER_COACH_EMAIL: z.email(),
});

export const env = schema.parse(process.env);
export type Env = typeof env;
