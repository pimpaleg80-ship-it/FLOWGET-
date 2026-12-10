export type UserRole = 'admin' | 'photographer';

export interface VerifiedIdentity {
  profileId: string;
  email: string;
}

export interface AuthTokenResult {
  token: string;
  refreshToken: string | null;
  expiresIn?: number;
  profileId: string;
}

export interface SignupResult {
  ok: true;
  profileId: string;
  token: string | null;
  refreshToken: string | null;
  expiresIn?: number;
  confirmationRequired: boolean;
}

export interface AuthErrorResult {
  ok: false;
  status: number;
  code: string;
  message: string;
}

export interface AuthProvider {
  readonly mode: 'local' | 'supabase';
  ensureBootstrapAdmin?(): Promise<void>;
  verifyBearerToken(token: string): Promise<VerifiedIdentity | null>;
  invitePhotographer(input: {
    email: string;
    fullName: string;
    password?: string;
  }): Promise<{ profileId: string; temporaryPassword?: string }>;
  setUserSuspended(profileId: string, suspended: boolean): Promise<void>;
  deleteUser?(profileId: string): Promise<void>;
  loginWithPassword(email: string, password: string): Promise<AuthTokenResult | null>;
  signupWithPassword(input: {
    email: string;
    password: string;
    fullName: string;
  }): Promise<SignupResult | AuthErrorResult>;
  refreshSession?(refreshToken: string): Promise<AuthTokenResult | null>;
  requestPasswordReset?(email: string, redirectTo?: string): Promise<AuthErrorResult | void>;
  completePasswordReset?(input: {
    password: string;
    accessToken?: string;
    tokenHash?: string;
  }): Promise<{ ok: true; email?: string } | AuthErrorResult>;
  logoutSession?(token: string): Promise<void>;
  bootstrapAdmin?(email: string, password: string, fullName?: string): Promise<{ profileId: string }>;
}
