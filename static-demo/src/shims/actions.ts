/** Server actions do not exist in the Pages demo. The type is shared; the actions only explain themselves. */
export type ActionState = { ok: boolean; message: string } | null;

const readOnly = async (): Promise<ActionState> => ({ ok: false, message: "This action writes to the ledger and needs the full application. The Pages demo is read-only here." });
export const blockLocationAction = readOnly;
export const createSkuAction = readOnly;
export const reverseAction = readOnly;
export const updateSkuAction = readOnly;
export const switchPersona = readOnly;
