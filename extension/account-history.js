import { ANALYSIS, followUpKey } from "./session.js";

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
export function reconcileHistory(local, records) {
	const remote = new Map(records.map((record) => [record.questionId, record]));
	const restore = {};
	const upload = [];
	const localNewer = (entry, chat, saved) =>
		entry &&
		(entry.analyzedAt > saved.entry.analyzedAt ||
			(entry.analyzedAt === saved.entry.analyzedAt &&
				(chat?.turns?.length ?? 0) > (saved.chat?.turns?.length ?? 0)));
	for (const record of records) {
		const { questionId, entry, chat } = record;
		if (
			!localNewer(
				local[ANALYSIS + questionId],
				local[followUpKey(questionId)],
				record,
			)
		) {
			restore[ANALYSIS + questionId] = entry;
			if (chat) restore[followUpKey(questionId)] = chat;
		}
	}
	for (const [key, entry] of Object.entries(local)) {
		if (!key.startsWith(ANALYSIS) || entry?.result?.provenance !== "live")
			continue;
		const chat = local[followUpKey(entry.questionId)];
		const saved = remote.get(entry.questionId);
		if (!saved || localNewer(entry, chat, saved))
			upload.push({ entry, chat: completedChat(chat) });
	}
	return { restore, upload };
}
