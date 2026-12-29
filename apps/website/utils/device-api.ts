import "server-only";
import api from "@asc/proxy";

/**
 * Asc Desktop and the extension connect here, so the website and the API share one address.
 * Questions are not here, because each of them costs money.
 */
export const deviceApi = (request: Request) => api.fetch(request);
