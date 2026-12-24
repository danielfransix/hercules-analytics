import { useEffect, useState } from "react";

export type Account = {
  accountId: string;
  server: string;
  login: string;
  currency: string;
  label: string;
  reportingZone: string;
  clockPolicy: { basis: "UTC" } | { basis: "WALL_TIME"; timezone: string; wall_shift_seconds: number };
  terminalPath: string | null;
  revision: number;
};

export type SourceState = {
  source: string;
  status: "pending" | "available" | "partial" | "stale" | "unavailable" | "notConnected";
  revision: number;
  asOf: string | null;
  lastSuccessAt: string | null;
  coveredRanges: { from: string; to: string }[];
  gaps: { from: string; to: string }[];
  reasonCode: string | null;
};

export type AccountList = { accounts: Account[]; fixture: boolean };
export type Page = "overview" | "activity" | "performance" | "runs" | "journal" | "settings" | "positions" | "orders" | "deals" | "compare" | "view";

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, cache: "no-store" });
  return read<T>(response);
}

async function read<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  let body;
  try {
    body = await response.json();
  } catch {
    throw new ApiError(response.status, "The local server did not return a response.");
  }
  if (!response.ok) {
    throw new ApiError(response.status, typeof body?.error === "string" ? body.error : "The request could not be completed.");
  }
  return body as T;
}

export async function write<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, payload: unknown): Promise<T> {
  const { token } = await get<{ token: string }>("/api/session");
  const response = await fetch(path, {
    method,
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Local-Session": token },
    body: JSON.stringify(payload),
  });
  return read<T>(response);
}

export function post<T>(path: string, payload: unknown): Promise<T> {
  return write<T>("POST", path, payload);
}

type Resource<T> = { path: string | null; data?: T; error?: string; loading: boolean };

export function useResource<T>(path: string | null, revision = 0): Resource<T> {
  const [state, setState] = useState<Resource<T>>({ path, loading: Boolean(path) });
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    setState((previous) => ({ path, data: previous.path === path ? previous.data : undefined, loading: true }));
    get<T>(path, abort.signal).then(
      (data) => {
        if (!abort.signal.aborted) setState({ path, data, loading: false });
      },
      (error: unknown) => {
        if (!abort.signal.aborted) {
          setState((previous) => ({
            path,
            data: previous.path === path ? previous.data : undefined,
            loading: false,
            error: error instanceof Error ? error.message : "The local server is unavailable.",
          }));
        }
      },
    );
    return () => abort.abort();
  }, [path, revision]);
  return state.path === path ? state : { path, loading: Boolean(path) };
}

export function accountUrl(accountId: string, page: Page, search?: URLSearchParams, recordId?: string, subpage?: string) {
  const query = search?.toString();
  return `/accounts/${encodeURIComponent(accountId)}/${page}${recordId ? `/${encodeURIComponent(recordId)}` : ""}${recordId && subpage ? `/${subpage}` : ""}${query ? `?${query}` : ""}`;
}

export function accountApi(accountId: string, action: string, search?: URLSearchParams) {
  const query = search?.toString();
  return `/api/accounts/${encodeURIComponent(accountId)}/${action}${query ? `?${query}` : ""}`;
}


export function useEscape(active: boolean, close: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, close]);
}
