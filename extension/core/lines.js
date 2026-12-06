/**
 * Lines of a streamed text body, as they arrive.
 * @param {ReadableStream<Uint8Array>} body
 * @returns {AsyncGenerator<string>}
 */
export async function* readLines(body) {
	let buffer = "";
	for await (const text of body.pipeThrough(new TextDecoderStream())) {
		buffer += text;
		const lines = buffer.split("\n");
		buffer = lines.pop();
		yield* lines;
	}
	if (buffer) yield buffer;
}
