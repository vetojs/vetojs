import { PGlite } from "@electric-sql/pglite";
import { buildAbility, defineAbilities, parseRules, shape } from "@vetojs/core";
import { sql } from "drizzle-orm";
import {
	bigint,
	char,
	customType,
	date,
	integer,
	numeric,
	PgDialect,
	pgEnum,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toDrizzle } from "../src/compile.js";

type Item = {
	id: string;
	title: string | null;
	count: number | null;
	amount: string | null;
	tags: string[] | null;
	at: Date | null;
	stamp: string | null;
	day: string | null;
	big: bigint | null;
	uid: string | null;
	mood: string | null;
	code: string | null;
	padded: string | null;
};

const ac = defineAbilities({
	resources: { item: { schema: shape<Item>(), actions: ["read"] } },
});

const mood = pgEnum("mood", ["happy", "sad"]);

const escapedText = customType<{ data: string; driverData: string }>({
	dataType: () => "text",
	toDriver: (value) =>
		value.replace(
			/[%_\\]/g,
			(character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
		),
	fromDriver: (value) =>
		value.replace(/%[0-9A-F]{2}/g, (match) =>
			String.fromCharCode(Number.parseInt(match.slice(1), 16)),
		),
});

const items = pgTable("items", {
	id: text("id").primaryKey(),
	title: text("title"),
	count: integer("count"),
	amount: numeric("amount", { precision: 12, scale: 2 }),
	tags: text("tags").array(),
	at: timestamp("at", { mode: "date" }),
	stamp: timestamp("stamp", { mode: "string" }),
	day: date("day"),
	big: bigint("big", { mode: "bigint" }),
	uid: uuid("uid"),
	mood: mood("mood"),
	code: escapedText("code"),
	padded: char("padded", { length: 10 }),
});

const client = new PGlite();
const db = drizzle(client);

beforeAll(async () => {
	await db.execute(sql`create type mood as enum ('happy', 'sad')`);
	await db.execute(sql`
		create table items (
			id text primary key,
			title text,
			count integer,
			amount numeric(12, 2),
			tags text[],
			at timestamp,
			stamp timestamp,
			day date,
			big bigint,
			uid uuid,
			mood mood,
			code text,
			padded char(10)
		)
	`);
	await db.execute(sql`
		insert into items values
			('a', 'hello', 1, 1.5, '{x}', '2026-01-01', '2026-01-01', '2026-01-01', 4611686018427387904, '00000000-0000-0000-0000-000000000001', 'happy', 'a%25b%5Fc%5Cd', 'abcd'),
			('b', 'world', 2, 2.5, '{y}', '2026-06-01', '2026-06-01', '2026-06-01', 1, '00000000-0000-0000-0000-000000000002', 'sad', 'x%25y', 'xy'),
			('c', null, null, null, null, null, null, null, null, null, null, null, null)
	`);
});

afterAll(async () => {
	await client.close();
});

const outcome = async (rules: unknown[]): Promise<string> => {
	const parsed = parseRules(rules);

	if (!parsed.ok) {
		return `not accepted by parseRules: ${parsed.errors.join("; ")}`;
	}

	const ability = buildAbility(ac, parsed.rules);
	let filter: ReturnType<typeof toDrizzle>;

	try {
		filter = toDrizzle(ability.where("read", "item"), items);
	} catch (error) {
		const message = (error as Error).message;

		return message.startsWith("veto:")
			? "refused"
			: `${(error as Error).constructor.name}: ${message}`;
	}

	const engine = (await db.select().from(items))
		.filter((row) => ability.can("read", "item", row))
		.map((row) => row.id)
		.sort();

	try {
		const selected = (
			await db.select({ id: items.id }).from(items).where(filter)
		)
			.map((row) => row.id)
			.sort();

		return selected.join() === engine.join()
			? "faithful"
			: `SQL selects [${selected}], can() allows [${engine}]`;
	} catch (error) {
		const cause = (error as Error & { cause?: Error }).cause ?? error;

		return `the query failed: ${(cause as Error).message}`;
	}
};

const SOUND = { field: "id", op: "eq", value: "c" };

const permitted = (where: object) => [
	{ effect: "allow", action: "read", resource: "item", where: SOUND },
	{ effect: "allow", action: "read", resource: "item", where },
];

const vetoed = (where: object) => [
	{ effect: "allow", action: "read", resource: "item" },
	{ effect: "deny", action: "read", resource: "item", where },
];

describe("a rule parseRules accepts, on a column it does not fit", () => {
	const cases: [name: string, where: object][] = [
		[
			"hasAll of nothing on a text column",
			{ field: "title", op: "hasAll", value: [] },
		],
		[
			"hasAny of nothing on a text column",
			{ field: "title", op: "hasAny", value: [] },
		],
		["has on a text column", { field: "title", op: "has", value: "x" }],
		["has on a timestamp column", { field: "at", op: "has", value: "x" }],
		[
			"hasAny on a timestamp column",
			{ field: "at", op: "hasAny", value: ["x"] },
		],
		[
			"eq with a string on an array column",
			{ field: "tags", op: "eq", value: "x" },
		],
		[
			"ne with a string on an array column",
			{ field: "tags", op: "ne", value: "x" },
		],
		[
			"in with strings on an array column",
			{ field: "tags", op: "in", value: ["x"] },
		],
		[
			"eq with a number past the integer range",
			{ field: "count", op: "eq", value: 3000000000 },
		],
		[
			"gt with a number past the integer range",
			{ field: "count", op: "gt", value: 3000000000 },
		],
		[
			"gt with a fraction on an integer column",
			{ field: "count", op: "gt", value: 1.5 },
		],
		[
			"eq with a number past the safe integers on a bigint column",
			{ field: "big", op: "eq", value: 2 ** 62 },
		],
		[
			"eq with a word on a numeric column",
			{ field: "amount", op: "eq", value: "abc" },
		],
		[
			"eq with a word on a timestamp read as a string",
			{ field: "stamp", op: "eq", value: "x" },
		],
		[
			"eq with a word on a date read as a string",
			{ field: "day", op: "eq", value: "x" },
		],
	];

	for (const [name, where] of cases) {
		it(`${name}: is refused while the query is built, or selects what can() allows`, async () => {
			expect(["refused", "faithful"]).toContain(
				await outcome(permitted(where)),
			);
			expect(["refused", "faithful"]).toContain(await outcome(vetoed(where)));
		});
	}
});

describe("a text match on a column that is not plain SQL text", () => {
	const cases: [name: string, where: object][] = [
		[
			"contains on a uuid column",
			{ field: "uid", op: "contains", value: "0000-0000" },
		],
		[
			"startsWith on a uuid column",
			{ field: "uid", op: "startsWith", value: "00000000-0000" },
		],
		[
			"endsWith on a uuid column",
			{ field: "uid", op: "endsWith", value: "0001" },
		],
		[
			"contains on an enum column",
			{ field: "mood", op: "contains", value: "app" },
		],
		[
			"startsWith on an enum column",
			{ field: "mood", op: "startsWith", value: "ha" },
		],
		[
			"endsWith on an enum column",
			{ field: "mood", op: "endsWith", value: "py" },
		],
		[
			"contains on a numeric column",
			{ field: "amount", op: "contains", value: "." },
		],
		[
			"startsWith on a numeric column",
			{ field: "amount", op: "startsWith", value: "1." },
		],
		[
			"endsWith on a numeric column",
			{ field: "amount", op: "endsWith", value: "50" },
		],
		[
			"contains on a date column read as a string",
			{ field: "day", op: "contains", value: "2026" },
		],
		[
			"startsWith on a date column read as a string",
			{ field: "day", op: "startsWith", value: "2026-" },
		],
		[
			"endsWith on a timestamp column read as a string",
			{ field: "stamp", op: "endsWith", value: "00:00:00" },
		],
	];

	for (const [name, where] of cases) {
		it(`${name}: selects what can() allows, under allow and under deny`, async () => {
			expect(await outcome(permitted(where))).toBe("faithful");
			expect(await outcome(vetoed(where))).toBe("faithful");
		});
	}

	it("casts a non-text column to text, and leaves a text column indexable", () => {
		const dialect = new PgDialect();
		const uuidSql = dialect.sqlToQuery(
			toDrizzle(
				{ field: "uid", op: "startsWith", value: "0000" } as never,
				items,
			),
		).sql;
		const textSql = dialect.sqlToQuery(
			toDrizzle(
				{ field: "title", op: "startsWith", value: "h" } as never,
				items,
			),
		).sql;

		expect(uuidSql).toContain("::text");
		expect(textSql).not.toContain("::text");
	});
});

describe("a text match with no honest SQL translation", () => {
	const refused: [name: string, where: object][] = [
		[
			"contains on a custom column",
			{ field: "code", op: "contains", value: "%" },
		],
		[
			"startsWith on a custom column",
			{ field: "code", op: "startsWith", value: "a%" },
		],
		[
			"endsWith on a custom column",
			{ field: "code", op: "endsWith", value: "_c\\d" },
		],
		[
			"contains on a char column, whose value the driver pads",
			{ field: "padded", op: "contains", value: " " },
		],
		[
			"startsWith on a char column, whose value the driver pads",
			{ field: "padded", op: "startsWith", value: "a" },
		],
		[
			"endsWith on a char column, whose value the driver pads",
			{ field: "padded", op: "endsWith", value: "d" },
		],
	];

	for (const [name, where] of refused) {
		it(`${name}: is refused while the query is built, so no SQL runs`, async () => {
			expect(await outcome(permitted(where))).toBe("refused");
			expect(await outcome(vetoed(where))).toBe("refused");
		});
	}
});
