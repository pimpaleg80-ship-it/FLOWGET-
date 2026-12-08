import fs from 'node:fs';
import path from 'node:path';

export type AuthMode = 'local' | 'supabase';
export type DbDriver = 'sqlite' | 'postgres';
export type StorageMode = 'local' | 'gdrive';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  appBaseUrl: string;
  publicGalleryBaseUrl: string;
  jwtSecret: string;
  guestJwtSecret: string;
  encryptionKey: Buffer;
  ipHashSalt: string;
  localAdminEmail: string;
  localAdminPassword: string;
  authMode: AuthMode;
  dbDriver: DbDriver;
  storageMode: StorageMode;
  sqlitePath: string;
  localStorageDir: string;
  previewCacheDir: string;
  tempZipDir: string;
  faceServiceUrl: string;
  faceMatchThreshold: number;
  maxUploadBytes: number;
  maxVideoUploadBytes: number;
  maxZipFiles: number;
  maxZipBytes: number;
  databaseUrl: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
  supabaseJwtSecret: string;
  googleClientId: string;
  googleClientSecret: string;
  googleRedirectUri: string;
  googleApiKey: string;
  googlePickerAppId: string;
  allowedOrigins: string[];
  bootstrapAdminSecret: string;
  faceServiceSecret: string;
  upstashRedisRestUrl: string;
  upstashRedisRestToken: string;
}

const DEV_JWT_DEFAULT = 'dev-local-jwt-secret-change-in-production-32bytes';
const DEV_GUEST_DEFAULT = 'dev-local-guest-secret-change-in-production-32bytes';
const DEV_ENC_DEFAULT = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DEV_IP_SALT_DEFAULT = 'dev-local-ip-hash-salt';
const DEV_ADMIN_PW_DEFAULT = 'AdminChangeMe123!';

function parseEncryptionKey(raw: string): Buffer {
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  throw new Error('APP_ENCRYPTION_KEY must be 64 hex chars or 32-byte base64');
}

function deriveSupabaseUrl(databaseUrl: string): string {
  const match = /postgres\.([a-z0-9]{10,})[:@]/i.exec(databaseUrl);
  return match ? `https://${match[1]}.supabase.co` : '';
}

export function loadConfig(overrides: Partial<Record<string, string>> = {}): AppConfig {
  const isTest = overrides.NODE_ENV === 'test' || process.env.NODE_ENV === 'test';
  if (!isTest && fs.existsSync(path.resolve('.env'))) {
    // Load local .env automatically on Node 24 without adding a dotenv dependency.
    process.loadEnvFile?.(path.resolve('.env'));
  }

  const env = (key: string, fallback = ''): string => overrides[key] ?? process.env[key] ?? fallback;
  const nodeEnv = env('NODE_ENV', 'development');
  const jwtSecret = env('JWT_SECRET', DEV_JWT_DEFAULT);
  const guestJwtSecret = env('GUEST_JWT_SECRET', DEV_GUEST_DEFAULT);
  const rawEnc = env('TOKEN_ENCRYPTION_KEY', '') || env('APP_ENCRYPTION_KEY', DEV_ENC_DEFAULT);
  const ipHashSalt = env('IP_HASH_SALT', DEV_IP_SALT_DEFAULT);
  const localAdminPassword = env('LOCAL_ADMIN_PASSWORD', DEV_ADMIN_PW_DEFAULT);
  const databaseUrl = env('DATABASE_URL', '');
  const supabaseUrl = (env('SUPABASE_URL', '') || deriveSupabaseUrl(databaseUrl)).replace(/\/$/, '');
  const authMode = env(
    'AUTH_MODE',
    supabaseUrl && env('SUPABASE_SERVICE_ROLE_KEY', '') && nodeEnv !== 'test' ? 'supabase' : 'local',
  ) as AuthMode;

  if (nodeEnv === 'production') {
    if (
      jwtSecret === DEV_JWT_DEFAULT ||
      guestJwtSecret === DEV_GUEST_DEFAULT ||
      rawEnc === DEV_ENC_DEFAULT ||
      ipHashSalt === DEV_IP_SALT_DEFAULT ||
      (authMode === 'local' && localAdminPassword === DEV_ADMIN_PW_DEFAULT)
    ) {
      throw new Error('Refusing to start in production with default dev secrets');
    }
  }

  const vercelUrl = env('VERCEL_PROJECT_PRODUCTION_URL', '') || env('VERCEL_URL', '');
  const inferredBase = vercelUrl ? `https://${vercelUrl}` : `http://localhost:${Number(env('PORT', '3000'))}`;
  const appBaseUrl = (env('APP_BASE_URL', '') || inferredBase).replace(/\/$/, '');
  const publicGalleryBaseUrl = (
    env('PUBLIC_GALLERY_BASE_URL', '') || `${appBaseUrl}/album`
  ).replace(/\/$/, '');
  const tmpRoot = env('VERCEL', '') === '1' ? '/tmp/fluxget' : '.';
  const allowedOrigins = env('ALLOWED_ORIGINS', '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    port: Number(env('PORT', '3000')),
    nodeEnv,
    appBaseUrl,
    publicGalleryBaseUrl,
    jwtSecret,
    guestJwtSecret,
    encryptionKey: parseEncryptionKey(rawEnc),
    ipHashSalt,
    localAdminEmail: env('LOCAL_ADMIN_EMAIL', 'admin@photoai.local').toLowerCase(),
    localAdminPassword,
    authMode,
    dbDriver: env('DB_DRIVER', databaseUrl && nodeEnv !== 'test' ? 'postgres' : 'sqlite') as DbDriver,
    storageMode: env('STORAGE_MODE', 'local') as StorageMode,
    sqlitePath: path.resolve(env('SQLITE_PATH', `${tmpRoot}/data/flowget.db`)),
    localStorageDir: path.resolve(env('LOCAL_STORAGE_DIR', `${tmpRoot}/data/storage`)),
    previewCacheDir: path.resolve(env('PREVIEW_CACHE_DIR', `${tmpRoot}/data/previews`)),
    tempZipDir: path.resolve(env('TEMP_ZIP_DIR', `${tmpRoot}/data/zips`)),
    faceServiceUrl: env('FACE_SERVICE_URL', 'http://127.0.0.1:8100').replace(/\/$/, ''),
    faceMatchThreshold: Number(env('FACE_MATCH_THRESHOLD', '0.363')),
    maxUploadBytes: Number(env('MAX_UPLOAD_BYTES', String(100 * 1024 * 1024))),
    maxVideoUploadBytes: Number(env('MAX_VIDEO_UPLOAD_BYTES', String(500 * 1024 * 1024))),
    maxZipFiles: Number(env('MAX_ZIP_FILES', '200')),
    maxZipBytes: Number(env('MAX_ZIP_BYTES', String(2 * 1024 * 1024 * 1024))),
    databaseUrl,
    supabaseUrl,
    supabaseAnonKey: env('SUPABASE_ANON_KEY', '') || env('SUPABASE_PUBLISHABLE_KEY', ''),
    supabaseServiceRoleKey: env('SUPABASE_SERVICE_ROLE_KEY', '') || env('SUPABASE_SECRET_KEY', ''),
    supabaseJwtSecret: env('SUPABASE_JWT_SECRET', ''),
    googleClientId: env('GOOGLE_CLIENT_ID', ''),
    googleClientSecret: env('GOOGLE_CLIENT_SECRET', ''),
    googleRedirectUri: env('GOOGLE_REDIRECT_URI', `${appBaseUrl}/api/google/callback`),
    googleApiKey: env('GOOGLE_API_KEY', ''),
    googlePickerAppId: env('GOOGLE_PICKER_APP_ID', ''),
    allowedOrigins,
    bootstrapAdminSecret: env('BOOTSTRAP_ADMIN_SECRET', ''),
    faceServiceSecret: env('FACE_SERVICE_SECRET', ''),
    upstashRedisRestUrl: env('UPSTASH_REDIS_REST_URL', '').replace(/\/$/, ''),
    upstashRedisRestToken: env('UPSTASH_REDIS_REST_TOKEN', ''),
  };
}
