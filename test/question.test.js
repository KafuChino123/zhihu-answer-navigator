import assert from "node:assert/strict";
import { test } from "node:test";
import {
	cleanQuestionTitle,
	parseAnswerId,
	parseQuestionId,
} from "../extension/question.js";

test("parses question and answer pages, ignoring query and fragment", () => {
	assert.equal(parseQuestionId("https://www.zhihu.com/question/123"), "123");
	assert.equal(parseQuestionId("https://www.zhihu.com/question/123/"), "123");
	assert.equal(
		parseQuestionId("https://www.zhihu.com/question/123/answer/456?utm=x#c"),
		"123",
	);
	assert.equal(
		parseQuestionId("https://www.zhihu.com/question/98765432101234567890"),
		"98765432101234567890",
	);
});

test("rejects unsupported pages", () => {
	for (const url of [
		undefined,
		"not a url",
		"http://www.zhihu.com/question/123",
		"https://zhihu.com/question/123",
		"https://zhuanlan.zhihu.com/p/123",
		"https://www.zhihu.com/question/abc",
		"https://www.zhihu.com/question/123/log",
		"https://www.zhihu.com/hot",
		"https://evil.example/question/123",
	]) {
		assert.equal(parseQuestionId(url), null, url);
	}
});

test("cleans Zhihu tab titles", () => {
	assert.equal(
		cleanQuestionTitle("先租房还是先买房？ - 知乎"),
		"先租房还是先买房？",
	);
	assert.equal(
		cleanQuestionTitle("(3 封私信 / 12 条消息) 先租房还是先买房？ - 知乎"),
		"先租房还是先买房？",
	);
	assert.equal(cleanQuestionTitle(" - 知乎"), undefined);
	assert.equal(cleanQuestionTitle(undefined), undefined);
});

test("finds the focused answer only on a Zhihu answer page", () => {
	assert.equal(
		parseAnswerId("https://www.zhihu.com/question/123/answer/456?utm=1"),
		"456",
	);
	assert.equal(parseAnswerId("https://www.zhihu.com/question/123"), null);
	assert.equal(
		parseAnswerId("https://example.com/question/123/answer/456"),
		null,
	);
});
