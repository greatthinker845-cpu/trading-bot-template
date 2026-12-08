/**
 * Analytics (Google Tag Manager) is removed in Valpro.
 * These no-op functions keep existing imports working without loading any tracking script.
 */
const GTM = {
    init: (_root_store: unknown): void => {},
    pushDataLayer: (_data: Record<string, unknown>): void => {},
    onTransactionClosed: (_contract: unknown): void => {},
    onRunBot: (_login_id: string, _server_time: number, _statistics: unknown): void => {},
};

export default GTM;