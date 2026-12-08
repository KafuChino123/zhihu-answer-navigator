import { ANALYSIS, followUpKey, idsUnder, PENDING } from "./session.js";

/** Only completed turns survive a browser or server restart. */
export function completedChat(chat) {
	return (
		chat && {
			turns: chat.turns,
			...(chat.answers && { answers: chat.answers }),
		}
	);
}

/** Choose the newer local or account record without overwriting unsaved turns. */
export function reconcileHistory(local, records, guest = {}) {
	const remote = new Map(records.map((record) => [record.questionId, record]));
	const restore = {};
	const upload = [];
	const localNewer = (entry, chat, saved) =>
		entry &&
		(entry.analyzedAt > saved.entry.analyzedAt ||
			(entry.analyzedAt === saved.entry.analyzedAt &&
				(chat?.turns?.length ?? 0) > (saved.chat?.turns?.length ?? 0)));
	// Only the guest's completed work can be adopted at sign-in.
	for (const id of idsUnder(guest, ANALYSIS)) {
		const key = ANALYSIS + id;
		const chatKey = followUpKey(id);
		const entry = guest[key];
		const chat = completedChat(guest[chatKey]);
		const saved = remote.get(id);
		if (
			key in local ||
			PENDING + id in local ||
			(saved && !localNewer(entry, chat, saved))
		)
			continue;
		restore[key] = entry;
		if (chat) restore[chatKey] = chat;
	}

	const available = { ...restore, ...local };
	for (const record of records) {
		const { questionId, entry, chat } = record;
		const key = ANALYSIS + questionId;
		const chatKey = followUpKey(questionId);
		const localChat = available[chatKey];
		if (PENDING + questionId in local || localChat?.pending) continue;
		if (
			!available[key] ||
			localNewer(entry, chat, { entry: available[key], chat: localChat })
		) {
			restore[key] = entry;
			if (chat) restore[chatKey] = chat;
		}
	}
	for (const [key, entry] of Object.entries(available)) {
		if (!key.startsWith(ANALYSIS) || entry?.result?.provenance !== "live")
			continue;
		const chat = available[followUpKey(entry.questionId)];
		const saved = remote.get(entry.questionId);
		if (!saved || localNewer(entry, chat, saved))
			upload.push({ entry, chat: completedChat(chat) });
	}
	return { restore, upload };
}
