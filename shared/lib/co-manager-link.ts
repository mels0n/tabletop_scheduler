/**
 * Telegram deep-link payload prefix (`t.me/<bot>?start=cml_<token>`) that links a co-manager's
 * Telegram. Shared so the bot handler and the link builder agree without importing each other.
 */
export const CO_MANAGER_LINK_PREFIX = "cml_";
