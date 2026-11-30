import { getBaseUrl } from "../lib/localMode";

const BASE_URL = getBaseUrl().replace(/\/+$/, "");

/** The prefix for API requests: empty when the API is on this page's own site. */
export function apiBaseUrl() {
  return BASE_URL === window.location.origin ? "" : BASE_URL;
}

/** Where sockets connect: undefined means this page's own site. */
export function socketUrl() {
  return BASE_URL === window.location.origin ? undefined : BASE_URL;
}
