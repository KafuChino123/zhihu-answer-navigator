import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSample, MAX_SAMPLE } from "../extension/core/zhihu.js";

const answer = (id, summary = `摘要 ${id}`) => ({
	ContentType: "answer",
	ContentToken: String(id),
	Url: `https://www.zhihu.com/question/1/answer/${id}`,
	Summary: summary,
});

const page = (items, Paging) => ({ Items: items, Paging });

function pager(pages) {
	const offsets = [];
	const fetchPage = async (offset) => {
		offsets.push(offset);
		const next = pages[offset];
		assert.ok(next, `unexpected offset ${offset}`);
		return next;
	};
	return { fetchPage, offsets };
}

test("stops after one page when it ends the question", async () => {
	const { fetchPage, offsets } = pager({
		0: page([answer(1), answer(2)], { IsEnd: true }),
	});
	const records = await collectSample(fetchPage);
	assert.deepEqual(
		records.map((r) => r.id),
		["1", "2"],
	);
	assert.deepEqual(offsets, [0]);
});

test("fetches the second page from NextOffset, even after an empty page", async () => {
	const { fetchPage, offsets } = pager({
		0: page([], { IsEnd: false, NextOffset: 30 }),
		30: page([answer(7)], { IsEnd: false, NextOffset: 60 }),
	});
	const records = await collectSample(fetchPage);
	assert.deepEqual(
		records.map((r) => r.id),
		["7"],
	);
	assert.deepEqual(offsets, [0, 30]);
});

test("does not request a second page when the first is full", async () => {
	const items = Array.from({ length: MAX_SAMPLE }, (_, i) => answer(i + 1));
	const { fetchPage, offsets } = pager({
		0: page(items, { IsEnd: false, NextOffset: 30 }),
	});
	assert.equal((await collectSample(fetchPage)).length, MAX_SAMPLE);
	assert.deepEqual(offsets, [0]);
});

test("dedupes by ContentToken, drops unusable rows, and caps the sample", async () => {
	const first = [
		answer(1),
		answer(1, "重复"),
		answer(2, "   "),
		{ ...answer(3), Url: "https://example.com/answer/3" },
		{ ...answer(4), Url: "http://www.zhihu.com/question/1/answer/4" },
		answer(5, "<p>带 <b>标签</b> 的\n摘要</p>"),
		...Array.from({ length: 24 }, (_, i) => answer(200 + i)),
	];
	const second = Array.from({ length: 29 }, (_, i) => answer(100 + i));
	const { fetchPage } = pager({
		0: page(first, { IsEnd: false, NextOffset: 30 }),
		30: page([answer(1), ...second], { IsEnd: false, NextOffset: 60 }),
	});
	const records = await collectSample(fetchPage);
	assert.equal(records.length, 50);
	assert.deepEqual(records.slice(0, 3), [
		{ id: "1", excerpt: "摘要 1", url: answer(1).Url },
		{ id: "5", excerpt: "带 标签 的 摘要", url: answer(5).Url },
		{ id: "200", excerpt: "摘要 200", url: answer(200).Url },
	]);
	assert.equal(records[26].id, "100");
	assert.equal(records[49].id, "123");
});

test("keeps source attribution parameters on answer URLs", async () => {
	const url = "https://www.zhihu.com/question/1/answer/9?utm_source=open_api";
	const { fetchPage } = pager({
		0: page([{ ...answer(9), Url: url }], { IsEnd: true }),
	});
	assert.equal((await collectSample(fetchPage))[0].url, url);
});

test("reports missing or non-advancing pagination", async () => {
	for (const NextOffset of [undefined, 0]) {
		const { fetchPage } = pager({
			0: page([answer(1)], { IsEnd: false, NextOffset }),
		});
		await assert.rejects(collectSample(fetchPage), {
			code: "zhihu_pagination",
		});
	}
});

test("reports an empty sample", async () => {
	const { fetchPage } = pager({
		0: page([answer(1, "")], { IsEnd: true }),
	});
	await assert.rejects(collectSample(fetchPage), { code: "empty_sample" });
});
