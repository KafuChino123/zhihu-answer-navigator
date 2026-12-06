/**
 * The reader's own credentials in chrome.storage.local, never synced:
 * { zhihuAccessSecret, deepseekApiKey }. Absent means the hosted service runs
 * the analysis.
 */
export const OWN_KEYS = "ownKeys";

export async function loadOwnKeys() {
	const { [OWN_KEYS]: keys } = await chrome.storage.local.get(OWN_KEYS);
	return keys;
}
