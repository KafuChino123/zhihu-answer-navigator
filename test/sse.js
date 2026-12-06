/** A DeepSeek SSE body of raw choices, split across reads so lines arrive in pieces. */
export const sse = (choices) => {
	const text = [
		...choices.map(
			(choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`,
		),
		"data: [DONE]\n\n",
	].join("");
	const pieces = [text.slice(0, 17), text.slice(17, 60), text.slice(60)];
	return new Response(
		new ReadableStream({
			start(controller) {
				for (const piece of pieces) {
					controller.enqueue(new TextEncoder().encode(piece));
				}
				controller.close();
			},
		}),
	);
};

/** Content deltas, then a finish reason. */
export const streamed = (deltas, finishReason = "stop") =>
	sse([
		...deltas.map((content) => ({ delta: { content }, finish_reason: null })),
		{ delta: {}, finish_reason: finishReason },
	]);

export const collect = async (events) => {
	const all = [];
	for await (const event of events) all.push(event);
	return all;
};
