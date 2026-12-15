/**
 * Whether equipment can physically reach a position. This is a separate question from where the
 * stock is recorded: a position can be correctly mapped while the way to it is unknown.
 *
 * In the model the wire cage's front fence separates rack faces R01–R04 from the forklift spine and
 * the real gate positions are not known (knowledge base C19). No distance, speed, productivity or
 * route figure may be derived for them. `tests/refinement.test.ts` checks this list against the
 * route validation.
 */
export const UNVERIFIED_ACCESS_FACES: readonly string[] = ["R01", "R02", "R03", "R04"];

export const ACCESS_NOTE = "Access not verified: the real cage gates are unknown, so no travel figure is given for R01–R04.";

/** True for a location code (R01-S04-L01-P02) or a face code (R01) behind the unconfirmed fence. */
export const accessUnverified = (code: string) => UNVERIFIED_ACCESS_FACES.includes(code.split("-")[0]);
