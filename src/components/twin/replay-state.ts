/** Stock at a point inside a replay period. */
import { stateFrom } from "@/domain/replay";
import type { ReplayState } from "./replay";

export const replayLocations = (s: ReplayState) => stateFrom(s.data.events.slice(0, s.at), s.data.start);
