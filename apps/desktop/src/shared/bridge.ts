/**
 * Contract between the Renderer, Preload and Electron Main for credentialed API
 * calls. Nothing in here carries a secret: requests name a path and a body, and
 * Main alone decides which authentication headers are attached.
 */

export const CHANNELS = {
  request: "cashier:request",
  cancel: "cashier:cancel",
  setServerAddress: "cashier:set-server-address",
  clearOwner: "cashier:clear-owner",
  clearAuth: "cashier:clear-auth",
  authStateSync: "cashier:auth-state-sync",
  authStateEvent: "cashier:auth-state",
} as const;

/** Booleans only. The Renderer learns *whether* a credential exists, never its value. */
export interface AuthState {
  session: boolean;
  owner: boolean;
  device: boolean;
}

export interface BridgeFile {
  field: string;
  name: string;
  type: string;
  data: ArrayBuffer;
}

interface RequestBase {
  id: string;
  /** Default true: a 401/403 drops the owner session, as the Renderer did before. */
  clearOwnerOnAuthFailure?: boolean;
}

export type BridgeRequest =
  | (RequestBase & {
      kind: "json";
      path: string;
      method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
      body?: unknown;
    })
  | (RequestBase & {
      kind: "form";
      path: string;
      fields?: Record<string, string>;
      files: BridgeFile[];
    })
  | (RequestBase & {
      kind: "blob";
      path: string;
      method?: "GET" | "POST";
      body?: unknown;
    });

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type BridgeRequestInput = DistributiveOmit<BridgeRequest, "id">;

export interface BridgeApiError {
  code?: string;
  message_ar?: string;
  details?: Record<string, unknown>;
  fields?: Array<{ path: string; message_ar: string }>;
}

export type BridgeResponse =
  | {
      ok: true;
      status: number;
      /** Server clock from the HTTP Date header, in epoch milliseconds. */
      serverDate?: number;
      json?: unknown;
      blob?: { data: ArrayBuffer; type: string };
    }
  | {
      ok: false;
      status: number;
      network?: boolean;
      aborted?: boolean;
      serverDate?: number;
      error?: BridgeApiError;
    };

/** The only surface exposed as `window.cashier`. */
export interface CashierBridge {
  /** Non-secret: where the embedded server listens. */
  apiBase: string;
  deviceName: string;
  request(request: BridgeRequest): Promise<BridgeResponse>;
  cancel(id: string): void;
  setServerAddress(address: string): Promise<void>;
  clearOwner(): Promise<void>;
  clearAuth(): Promise<void>;
  getAuthState(): AuthState;
  onAuthState(listener: (state: AuthState) => void): () => void;
}
