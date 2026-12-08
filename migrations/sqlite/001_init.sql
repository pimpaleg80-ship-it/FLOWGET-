PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'photographer')),
  is_superadmin INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);

CREATE TABLE IF NOT EXISTS photographers (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('invited', 'active', 'suspended', 'revoked')),
  storage_mode TEXT NOT NULL DEFAULT 'local' CHECK (storage_mode IN ('local', 'gdrive_personal')),
  invited_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  suspended_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_photographers_status ON photographers(status);

CREATE TABLE IF NOT EXISTS google_drive_connections (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL UNIQUE REFERENCES photographers(id) ON DELETE CASCADE,
  google_account_id TEXT,
  google_account_email TEXT,
  encrypted_refresh_token TEXT,
  key_version INTEGER NOT NULL DEFAULT 1,
  scopes TEXT NOT NULL DEFAULT 'https://www.googleapis.com/auth/drive.file',
  root_folder_id TEXT,
  albums_folder_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('connected', 'reconnect_required', 'disconnected')),
  connected_at TEXT,
  last_health_check_at TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_gdrive_status ON google_drive_connections(status);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  event_type TEXT NOT NULL,
  event_date TEXT NOT NULL,
  location TEXT,
  description TEXT,
  cover_file_id TEXT,
  access_mode TEXT NOT NULL DEFAULT 'public' CHECK (access_mode IN ('public', 'pin', 'otp', 'private')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'published', 'archived', 'expired', 'deleting')),
  storage_folder_id TEXT,
  drive_folder_id TEXT,
  photos_folder_id TEXT,
  videos_folder_id TEXT,
  other_media_folder_id TEXT,
  downloads_enabled INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  retention_days INTEGER NOT NULL DEFAULT 365,
  published_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_photographer_status ON events(photographer_id, status);
CREATE INDEX IF NOT EXISTS idx_events_expires_at ON events(expires_at);

CREATE TABLE IF NOT EXISTS event_access_tokens (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  encrypted_token TEXT,
  pin_hash TEXT,
  require_otp INTEGER NOT NULL DEFAULT 0,
  token_version INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  revoked_at TEXT,
  created_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tokens_event_active ON event_access_tokens(event_id, revoked_at);

CREATE TABLE IF NOT EXISTS guest_otp_challenges (
  id TEXT PRIMARY KEY,
  access_token_id TEXT NOT NULL REFERENCES event_access_tokens(id) ON DELETE CASCADE,
  contact_hash TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  verified_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_otp_token_expiry ON guest_otp_challenges(access_token_id, expires_at);

CREATE TABLE IF NOT EXISTS photo_assets (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  storage_provider TEXT NOT NULL CHECK (storage_provider IN ('local', 'gdrive', 'r2')),
  storage_object_id TEXT NOT NULL,
  drive_folder_id TEXT,
  preview_object_id TEXT,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image' CHECK (media_type IN ('image', 'video', 'other')),
  byte_size INTEGER NOT NULL,
  sha256_hash TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  video_duration_ms INTEGER,
  drive_thumbnail_link TEXT,
  drive_thumbnail_cached_at TEXT,
  drive_modified_at TEXT,
  captured_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('queued', 'uploading', 'uploaded', 'processing', 'ready', 'failed', 'retry_pending', 'deleting', 'deleted')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  deletion_error TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_event_dedupe ON photo_assets(event_id, sha256_hash) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_event_status ON photo_assets(event_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_photos_media_type ON photo_assets(event_id, media_type, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_photos_drive_obj ON photo_assets(storage_object_id) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE SET NULL,
  client_upload_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'image',
  drive_folder_id TEXT,
  expected_bytes INTEGER NOT NULL,
  uploaded_bytes INTEGER NOT NULL DEFAULT 0,
  sha256_hash TEXT,
  resumable_session_uri_enc TEXT,
  temp_storage_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('initiated', 'uploading', 'completed', 'failed', 'expired')),
  error_code TEXT,
  error_message TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(event_id, client_upload_id)
);

CREATE TABLE IF NOT EXISTS oauth_states (
  nonce TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  return_to TEXT,
  expires_at TEXT NOT NULL,
  consumed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry ON oauth_states(expires_at);

CREATE INDEX IF NOT EXISTS idx_uploads_status_expiry ON upload_sessions(status, expires_at);

CREATE TABLE IF NOT EXISTS processing_jobs (
  id TEXT PRIMARY KEY,
  event_id TEXT REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE CASCADE,
  photographer_id TEXT REFERENCES photographers(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL CHECK (job_type IN (
    'extract_metadata', 'generate_preview', 'face_index',
    'zip_export', 'delete_asset', 'delete_event_cleanup', 'purge_face_index'
  )),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  run_after TEXT NOT NULL,
  locked_at TEXT,
  locked_by TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  result_json TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_poll ON processing_jobs(status, run_after);
CREATE INDEX IF NOT EXISTS idx_jobs_event ON processing_jobs(event_id);

CREATE TABLE IF NOT EXISTS face_search_settings (
  event_id TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'python_local',
  consent_text_version TEXT NOT NULL DEFAULT 'v1',
  purge_requested_at TEXT,
  purged_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS face_index_records (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT NOT NULL REFERENCES photo_assets(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_face_id TEXT,
  embedding_json TEXT NOT NULL,
  bbox_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleting', 'deleted')),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_face_event_status ON face_index_records(event_id, status);
CREATE INDEX IF NOT EXISTS idx_face_photo ON face_index_records(photo_asset_id);

CREATE TABLE IF NOT EXISTS download_logs (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE SET NULL,
  access_token_id TEXT NOT NULL REFERENCES event_access_tokens(id) ON DELETE CASCADE,
  download_type TEXT NOT NULL CHECK (download_type IN ('single', 'zip')),
  asset_count INTEGER NOT NULL DEFAULT 1,
  bytes_served INTEGER NOT NULL DEFAULT 0,
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_downloads_event_date ON download_logs(event_id, created_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON audit_logs(actor_profile_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_logs(resource_type, resource_id);

-- Phase 2 SaaS tables (multi-photographer events, plans, subscriptions, UPI payments,
-- reconciliation, invoices, refunds, coupons, isolated demo environment)
CREATE TABLE IF NOT EXISTS event_members (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'co_photographer' CHECK (role IN ('owner', 'co_photographer')),
  added_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE(event_id, photographer_id)
);
CREATE INDEX IF NOT EXISTS idx_event_members_photographer ON event_members(photographer_id);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  billing_period TEXT NOT NULL CHECK (billing_period IN ('trial', 'day', 'month', 'year')),
  duration_days INTEGER NOT NULL,
  price_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  event_limit INTEGER NOT NULL DEFAULT 1,
  storage_limit_bytes INTEGER NOT NULL DEFAULT 5368709120,
  media_limit INTEGER NOT NULL DEFAULT 500,
  features_json TEXT NOT NULL DEFAULT '[]',
  is_trial INTEGER NOT NULL DEFAULT 0,
  trial_days INTEGER NOT NULL DEFAULT 14,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO plans
  (id, slug, name, description, billing_period, duration_days, price_paise, currency, event_limit, storage_limit_bytes, media_limit, features_json, is_trial, trial_days, is_active, sort_order, created_at, updated_at)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'free-trial', 'Free Trial', 'Try FLUXGET with 1 event total and full QR gallery delivery.', 'trial', 14, 0, 'INR', 1, 5368709120, 500, '["1 event maximum total","Google Drive integration","QR code & public gallery","Original downloads"]', 1, 14, 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('10000000-0000-4000-8000-000000000002', 'day-pass', 'Day Event Pass', 'Single-day or weekend wedding & corporate event delivery.', 'day', 1, 19900, 'INR', 3, 26843545600, 5000, '["Up to 3 active events","Google Drive original backups","PIN / OTP QR protection","ZIP batch downloads"]', 0, 0, 1, 2, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('10000000-0000-4000-8000-000000000003', 'pro-monthly', 'Pro Monthly', 'Built for independent photographers running weekly events.', 'month', 30, 79900, 'INR', 25, 107374182400, 50000, '["Up to 25 events","Co-photographer collaboration","AI selfie photo finder","Custom branding & analytics"]', 0, 0, 1, 3, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('10000000-0000-4000-8000-000000000004', 'ultra-monthly', 'Ultra Studio Monthly', 'High-volume studios, agencies, and multi-photographer teams.', 'month', 30, 199900, 'INR', 200, 536870912000, 250000, '["Up to 200 events","Multi-photographer workspaces","Priority processing queue","Dedicated archive & export"]', 0, 0, 1, 4, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('10000000-0000-4000-8000-000000000005', 'pro-yearly', 'Pro Yearly', 'Annual studio plan with 2 months savings.', 'year', 365, 799000, 'INR', 50, 268435456000, 100000, '["Up to 50 events","Everything in Pro Monthly","2 months free vs monthly","Annual GST-ready PDF invoices"]', 0, 0, 1, 5, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
  ('10000000-0000-4000-8000-000000000006', 'ultra-yearly', 'Ultra Studio Yearly', 'Annual multi-studio plan for flagship wedding & event teams.', 'year', 365, 1999000, 'INR', 500, 1099511627776, 500000, '["Up to 500 events","Unlimited co-photographers","Full analytics & audit trail","Annual studio invoicing"]', 0, 0, 1, 6, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED', 'SUSPENDED')),
  is_trial INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  current_period_start TEXT NOT NULL,
  current_period_end TEXT NOT NULL,
  trial_ends_at TEXT,
  cancelled_at TEXT,
  suspended_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_photographer ON subscriptions(photographer_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_one_current
  ON subscriptions(photographer_id)
  WHERE status IN ('TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD');

CREATE TABLE IF NOT EXISTS subscription_history (
  id TEXT PRIMARY KEY,
  subscription_id TEXT NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  from_plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  to_plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  reason TEXT,
  actor_profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS upi_payment_settings (
  id TEXT PRIMARY KEY DEFAULT 'default' CHECK (id = 'default'),
  upi_id TEXT NOT NULL DEFAULT '',
  payee_name TEXT NOT NULL DEFAULT 'FLUXGET',
  business_name TEXT NOT NULL DEFAULT 'FLUXGET Studio SaaS',
  business_address TEXT NOT NULL DEFAULT '',
  tax_label TEXT NOT NULL DEFAULT '',
  payment_instructions TEXT NOT NULL DEFAULT 'Scan the QR or tap Pay with UPI. After paying, submit your 12-digit UTR for bank credit verification.',
  currency TEXT NOT NULL DEFAULT 'INR',
  payments_enabled INTEGER NOT NULL DEFAULT 0,
  bank_terms_acknowledged INTEGER NOT NULL DEFAULT 0,
  bank_terms_acknowledged_at TEXT,
  updated_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
  updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
);
INSERT OR IGNORE INTO upi_payment_settings (id) VALUES ('default');

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed_paise')),
  discount_value INTEGER NOT NULL,
  max_discount_paise INTEGER,
  plan_id TEXT REFERENCES plans(id) ON DELETE SET NULL,
  max_redemptions INTEGER,
  per_customer_limit INTEGER NOT NULL DEFAULT 1,
  redemptions_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payment_requests (
  id TEXT PRIMARY KEY,
  payment_ref TEXT NOT NULL UNIQUE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  subscription_id TEXT REFERENCES subscriptions(id) ON DELETE SET NULL,
  plan_id TEXT NOT NULL REFERENCES plans(id) ON DELETE RESTRICT,
  coupon_id TEXT REFERENCES coupons(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL DEFAULT 'new' CHECK (request_type IN ('new', 'renewal', 'upgrade')),
  base_amount_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  expected_amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  payee_upi_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  upi_uri TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT' CHECK (status IN (
    'CREATED',
    'PENDING_PAYMENT',
    'SUBMITTED_FOR_VERIFICATION',
    'UNDER_REVIEW',
    'VERIFIED',
    'PAID',
    'REJECTED',
    'EXPIRED',
    'CANCELLED',
    'REFUND_PENDING',
    'REFUNDED'
  )),
  submitted_utr TEXT,
  payer_note TEXT,
  evidence_filename TEXT,
  evidence_path TEXT,
  submitted_at TEXT,
  bank_transaction_id TEXT,
  bank_reference TEXT,
  verified_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  verified_at TEXT,
  paid_at TEXT,
  rejection_reason TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_photographer_created ON payment_requests(photographer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_payments_status_created ON payment_requests(status, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_active_utr
  ON payment_requests(UPPER(submitted_utr))
  WHERE submitted_utr IS NOT NULL AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED');
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_unique_bank_txn
  ON payment_requests(bank_transaction_id)
  WHERE bank_transaction_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL REFERENCES coupons(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  payment_request_id TEXT NOT NULL REFERENCES payment_requests(id) ON DELETE CASCADE,
  discount_paise INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(coupon_id, payment_request_id)
);

CREATE TABLE IF NOT EXISTS payment_audit_logs (
  id TEXT PRIMARY KEY,
  payment_request_id TEXT NOT NULL REFERENCES payment_requests(id) ON DELETE CASCADE,
  actor_profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  note TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_import_batches (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  row_count INTEGER NOT NULL DEFAULT 0,
  matched_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  column_mapping_json TEXT NOT NULL DEFAULT '{}',
  imported_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bank_transactions (
  id TEXT PRIMARY KEY,
  bank_reference TEXT NOT NULL,
  utr TEXT,
  amount_paise INTEGER NOT NULL,
  txn_date TEXT NOT NULL,
  payer_name TEXT,
  payer_vpa TEXT,
  narration TEXT,
  source TEXT NOT NULL CHECK (source IN ('manual', 'csv')),
  import_batch_id TEXT REFERENCES bank_import_batches(id) ON DELETE SET NULL,
  matched_payment_id TEXT REFERENCES payment_requests(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'unmatched' CHECK (status IN ('unmatched', 'matched', 'ambiguous', 'ignored')),
  imported_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  imported_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_ref
  ON bank_transactions(UPPER(bank_reference), amount_paise, txn_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_utr
  ON bank_transactions(UPPER(utr))
  WHERE utr IS NOT NULL AND utr <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_txn_unique_matched_payment
  ON bank_transactions(matched_payment_id)
  WHERE matched_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  payment_request_id TEXT NOT NULL UNIQUE REFERENCES payment_requests(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  plan_name TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  discount_paise INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  billing_period_start TEXT NOT NULL,
  billing_period_end TEXT NOT NULL,
  payment_reference TEXT NOT NULL,
  business_details_json TEXT NOT NULL DEFAULT '{}',
  issued_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS refunds (
  id TEXT PRIMARY KEY,
  payment_request_id TEXT NOT NULL REFERENCES payment_requests(id) ON DELETE CASCADE,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  amount_paise INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'REFUND_PENDING' CHECK (status IN ('REFUND_PENDING', 'REFUNDED', 'REJECTED')),
  bank_transfer_ref TEXT,
  refund_date TEXT,
  requested_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  processed_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_sessions (
  id TEXT PRIMARY KEY,
  visitor_label TEXT NOT NULL DEFAULT 'Demo Studio',
  role TEXT NOT NULL DEFAULT 'photographer' CHECK (role IN ('photographer', 'admin')),
  active_plan_slug TEXT NOT NULL DEFAULT 'free-trial',
  subscription_status TEXT NOT NULL DEFAULT 'TRIAL',
  events_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS demo_transactions (
  id TEXT PRIMARY KEY,
  demo_session_id TEXT NOT NULL REFERENCES demo_sessions(id) ON DELETE CASCADE,
  payment_ref TEXT NOT NULL UNIQUE,
  plan_id TEXT NOT NULL,
  plan_name TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  payee_upi_id TEXT NOT NULL DEFAULT 'fluxget.demo@demoupi',
  upi_uri TEXT NOT NULL,
  submitted_utr TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
  invoice_number TEXT,
  refund_reason TEXT,
  is_demo INTEGER NOT NULL DEFAULT 1 CHECK (is_demo = 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS c2c_bridges (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL DEFAULT 'Studio Bridge',
  pairing_code_hash TEXT,
  pairing_expires_at TEXT,
  device_token_hash TEXT UNIQUE,
  device_token_prefix TEXT,
  lan_ip TEXT,
  ftp_port INTEGER NOT NULL DEFAULT 2121,
  passive_port_range TEXT NOT NULL DEFAULT '50000-50050',
  status TEXT NOT NULL DEFAULT 'pending_pair' CHECK (status IN ('pending_pair', 'online', 'offline', 'revoked')),
  last_seen_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS c2c_camera_profiles (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  bridge_id TEXT REFERENCES c2c_bridges(id) ON DELETE SET NULL,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  sub_event_label TEXT,
  destination_gallery TEXT NOT NULL DEFAULT 'Main Gallery',
  brand TEXT NOT NULL CHECK (brand IN ('Canon', 'Sony', 'Nikon', 'Fujifilm')),
  model_id TEXT NOT NULL,
  model_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  ftp_username TEXT NOT NULL UNIQUE,
  ftp_password_hash TEXT NOT NULL,
  ftp_port INTEGER NOT NULL DEFAULT 2121,
  passive_port_range TEXT NOT NULL DEFAULT '50000-50050',
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'connected', 'paused', 'error', 'disconnected')),
  last_test_status TEXT,
  last_test_message TEXT,
  last_connected_at TEXT,
  last_transfer_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS c2c_transfer_jobs (
  id TEXT PRIMARY KEY,
  photographer_id TEXT NOT NULL REFERENCES photographers(id) ON DELETE CASCADE,
  bridge_id TEXT REFERENCES c2c_bridges(id) ON DELETE SET NULL,
  camera_profile_id TEXT NOT NULL REFERENCES c2c_camera_profiles(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  sub_event_label TEXT,
  photo_asset_id TEXT REFERENCES photo_assets(id) ON DELETE SET NULL,
  client_transfer_id TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  byte_size INTEGER NOT NULL DEFAULT 0,
  sha256_hash TEXT,
  status TEXT NOT NULL DEFAULT 'receiving' CHECK (status IN ('receiving', 'received', 'processing', 'uploading', 'completed', 'failed', 'duplicate')),
  speed_kbps INTEGER,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT,
  UNIQUE(camera_profile_id, client_transfer_id)
);
