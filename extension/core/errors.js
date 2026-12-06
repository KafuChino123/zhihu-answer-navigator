/** An error whose message is safe to show to readers in the side panel. */
export class AppError extends Error {
	/**
	 * @param {string} code Stable machine-readable code.
	 * @param {string} message Reader-facing message in Simplified Chinese.
	 * @param {number} status HTTP status for the server to respond with.
	 * @param {unknown} [cause]
	 */
	constructor(code, message, status, cause) {
		super(message, { cause });
		this.code = code;
		this.status = status;
	}
}
