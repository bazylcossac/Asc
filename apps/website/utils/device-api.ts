import "server-only";
import api from "@asc/proxy";

/**
 * Asc Desktop and the extension connect here, so the website and the API share one address.
 * `/openrouter` is left out until it has limits on cost.
 */
export const deviceApi = (request: Request) => api.fetch(request);
