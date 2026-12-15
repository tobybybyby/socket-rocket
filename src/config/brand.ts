/** The product name, in one place. Technical identifiers (cookies, storage keys, database names) keep their original spelling on purpose. */
export const BRAND = {
  name: "SOCKET-ROCKET WMS",
  short: "SOCKET-ROCKET",
  fullName: "SOCKET-ROCKET Warehouse Management System",
  tagline: "Electrical Distribution Intelligence",
  /** Prefix of downloaded file names. */
  file: "socket-rocket",
} as const;

export const documentTitle = (page?: string) => (page ? `${BRAND.name} | ${page}` : BRAND.name);
