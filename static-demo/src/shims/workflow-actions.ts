/** Ledger-writing workflow actions (inbound, outbound, control). The Pages demo has no ledger, so each one says so. */
import type { ActionState } from "./actions";

const readOnly = async (_previous?: ActionState, _form?: FormData): Promise<ActionState> => ({
  ok: false,
  message: "This step posts to the ledger and needs the full application. The Pages demo is read-only here.",
});

export const controlAction = readOnly;
export const inboundAction = readOnly;
export const outboundAction = readOnly;
