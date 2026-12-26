import { accountApi, accountUrl, get, type Account } from "./api";
import type { NoteReference } from "./components/molecules/RichNoteEditor";

type RecordReference = Pick<NoteReference, "kind" | "id" | "symbol" | "openedAt" | "closedAt"> & {
  netRealized: string | null;
};

export async function findNoteReferences(account: Account, query: string, signal: AbortSignal): Promise<NoteReference[]> {
  const { rows } = await get<{ rows: RecordReference[] }>(
    accountApi(account.accountId, "note-references", new URLSearchParams({ q: query })),
    signal,
  );
  let currency: Intl.NumberFormat | undefined;
  try {
    currency = new Intl.NumberFormat("en-US", { style: "currency", currency: account.currency, signDisplay: "exceptZero" });
  } catch {
    // Some brokers use nonstandard currency codes.
  }
  return rows.map(({ netRealized, ...reference }) => ({
    ...reference,
    href: accountUrl(account.accountId, reference.kind === "position" ? "positions" : "orders", undefined, reference.id),
    pnl: netRealized === null ? null : currency?.format(Number(netRealized)) ?? `${netRealized} ${account.currency}`,
  }));
}
