/**
 * The configured equipment fleet. The owner confirmed three reach trucks (two working, one spare)
 * and, from the operations document, two electric pallet trucks. The design document lists six
 * (knowledge base C16); change `electricPalletTrucks` and run `npm run db:upgrade` to use another count.
 */
export const FLEET = {
  reachTrucks: 3,
  reachTrucksActive: 2,
  electricPalletTrucks: 2,
};

/** A unit that is recorded but not part of the configured fleet. It is kept, and left out of boards. */
export const NOT_IN_FLEET = "Not in fleet";
export const inFleet = { status: { not: NOT_IN_FLEET } };
