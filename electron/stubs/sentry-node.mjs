// Offline build stub. Sentry reports to a hosted service, which is by definition
// unreachable in the offline build, so these are no-ops rather than throwing —
// logError() calls captureException on every handled error and must not fail.
// Every Sentry function the server calls needs an entry here, or the bundle calls
// undefined; src/test/sentryStub.test.ts checks this.
export const init = () => {};
export const captureException = () => {};
export const captureMessage = () => {};
export const setupExpressErrorHandler = () => {};
export const httpIntegration = () => ({ name: "Http" });
export const onUncaughtExceptionIntegration = () => ({ name: "OnUncaughtException" });
