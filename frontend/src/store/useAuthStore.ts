import { clearAllFormDrafts, clearOtherUsersFormDrafts, localDraftStorage } from '../utils/formDraft';
import { create } from 'zustand';
import api from '../api/client';
import { identifyUser, resetAnalyticsUser } from '../lib/analytics';
import { postToNative } from '../lib/nativeBridge';
import { forgetPageCompanyId, settlePageCompanyId } from '../lib/pageCompany';
import { markSignedInBefore } from '../utils/nextPath';
import { clearPendingCheckEmail } from '../utils/checkEmail';
import { queryClient } from '../lib/queryClient';
import type { AuthToken, UserProfile } from '../types/api';

function decodeEmailFromToken(token: string | null) {
  if (!token) {
    return null;
  }

  try {
    const [, payload] = token.split('.');
    const decoded = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof decoded.sub === 'string' ? decoded.sub : null;
  } catch {
    return null;
  }
}

type AuthState = {
  token: string | null;
  userEmail: string | null;
  /** The signed-in user's id from /auth/me; null until it answers. Keys the kept drafts (#870). */
  userId: number | null;
  /** Set by logout() when the server ended the session; cleared by the next sign-in. */
  sessionEnded: { email: string | null } | null;
  userRole: UserProfile['role'] | null;
  /** Role in the active company; null until /auth/me answers or without one. */
  companyRole: UserProfile['role'] | null;
  canManagePlatform: boolean;
  /** False from page load until /auth/me has answered (or failed). Role guards must wait for it. */
  profileLoaded: boolean;
  /** The account's name from /auth/me (the Google name, or the one confirmed at email sign-up). Null until it answers. */
  fullName: string | null;
  /** Undefined until /auth/me answers, null if the user has not answered the walkthrough. */
  firstInvoiceTourStatus: UserProfile['first_invoice_tour_status'] | undefined;
  setFirstInvoiceTourStatus: (status: UserProfile['first_invoice_tour_status']) => void;
  setToken: (token: string | null) => void;
  setUserRole: (role: UserProfile['role'] | null) => void;
  hydrateUserRole: () => Promise<void>;
  /** Stores a token pair however it was obtained (password login, OAuth exchange). */
  setSession: (tokens: AuthToken) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  /**
   * `remote: false` skips the server's /auth/logout and `notifyNative: false`
   * skips the app's logout message: both are for a session the server already
   * rejected (see api/client.ts), where there is nothing to tell either.
   */
  logout: (options?: LogoutOptions) => void;
};

export type LogoutOptions = {
  remote?: boolean;
  notifyNative?: boolean;
  /** Set when the server ended the session; `Protected` then sends the visitor to sign in with a notice. */
  sessionEnded?: { email: string | null };
};

export const useAuthStore = create<AuthState>((set, get) => ({
  token: localStorage.getItem('token'),
  userEmail: decodeEmailFromToken(localStorage.getItem('token')),
  userId: null,
  sessionEnded: null,
  userRole: null,
  companyRole: null,
  canManagePlatform: false,
  profileLoaded: false,
  fullName: null,
  firstInvoiceTourStatus: undefined,

  setFirstInvoiceTourStatus: (status) => set({ firstInvoiceTourStatus: status }),

  setToken: (token) => {
    set({ token, userEmail: decodeEmailFromToken(token) });
  },

  setUserRole: (role) => {
    set(role === null ? { userRole: null, companyRole: null, canManagePlatform: false, profileLoaded: false, fullName: null, firstInvoiceTourStatus: undefined } : { userRole: role });
  },

  hydrateUserRole: async () => {
    const token = get().token;
    if (!token) {
      set({ userRole: null, companyRole: null, canManagePlatform: false, profileLoaded: false, fullName: null, firstInvoiceTourStatus: undefined });
      return;
    }

    try {
      const res = await api.get<UserProfile>('/auth/me');
      // The company this tab works in from now on (#1313): requests send this
      // id, and a different stored id later means another tab switched.
      settlePageCompanyId(typeof res.data.active_company_id === 'number' ? String(res.data.active_company_id) : null);
      // A session that ran out kept its drafts (#870); they are not the next person's to find.
      clearOtherUsersFormDrafts(localDraftStorage(), res.data.id);
      set({
        userId: res.data.id,
        userRole: res.data.role,
        companyRole: res.data.company_role ?? null,
        canManagePlatform: res.data.can_manage_platform ?? false,
        profileLoaded: true,
        fullName: res.data.full_name ?? null,
        firstInvoiceTourStatus: res.data.first_invoice_tour_status ?? null,
      });
    } catch {
      // Keep the company the page loaded with.
      settlePageCompanyId();
      set({ userRole: null, companyRole: null, canManagePlatform: false, profileLoaded: true, fullName: null, firstInvoiceTourStatus: undefined });
    }
  },

  setSession: async (tokens: AuthToken) => {
    localStorage.setItem('token', tokens.access_token);
    localStorage.setItem('refresh_token', tokens.refresh_token);
    markSignedInBefore();
    // Signed in on this browser, so a later visit to /register should not
    // bring back the "Check your email" screen (#1844).
    clearPendingCheckEmail();
    postToNative({ type: 'tokens', accessToken: tokens.access_token, refreshToken: tokens.refresh_token });
    const identifiedEmail = decodeEmailFromToken(tokens.access_token);
    set({
      token: tokens.access_token,
      userEmail: identifiedEmail,
      sessionEnded: null,
    });

    // Login, verified email sign-up and Google sign-up all establish identity
    // here. Committed events are captured server-side and keyed by this same
    // email, so identifying here is what puts
    // the recording of a session and the events that session produced on one
    // person instead of two. Role and active company are set on the person by
    // the backend, on login and on every company switch.
    if (identifiedEmail) {
      identifyUser(identifiedEmail, { email: identifiedEmail });
    }

    await get().hydrateUserRole();
  },

  login: async (email: string, password: string) => {
    const res = await api.post<AuthToken>('/auth/login', { email, password });
    await get().setSession(res.data);
  },

  logout: ({ remote = true, notifyNative = true, sessionEnded = undefined } = {}) => {
    // Fire-and-forget, and before the token is cleared: the endpoint exists so
    // that signing out is counted on the server like every other event. Nothing
    // waits on it and a failure is not worth surfacing -- the sign-out itself is
    // local, and happens either way.
    if (remote) {
      void api.post('/auth/logout').catch(() => undefined);
    }
    resetAnalyticsUser();
    localStorage.removeItem('token');
    localStorage.removeItem('refresh_token');
    forgetPageCompanyId();
    // The mobile app holds its own copy of the tokens; this is what sends it
    // back to its native login screen instead of reloading us signed in.
    if (notifyNative) {
      postToNative({ type: 'logout' });
    }
    // Cached figures belong to the user who fetched them. The tab is not reloaded,
    // so without this the next login would show them until they went stale.
    queryClient.clear();
    // Whoever signs in next on this browser must not find this user's unfinished forms (#870).
    // Not when the server ended the session: the person it ran out on is the one most likely
    // to come back to a half-made bill. Their drafts go if someone else signs in (hydrateUserRole),
    // and after 7 days anyway.
    if (!sessionEnded) clearAllFormDrafts(localDraftStorage());
    set({ token: null, userEmail: null, userId: null, sessionEnded: sessionEnded ?? null, userRole: null, companyRole: null, canManagePlatform: false, profileLoaded: false, fullName: null, firstInvoiceTourStatus: undefined });
  },
}));
