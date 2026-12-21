import { PGlite } from "@electric-sql/pglite";
import {
	buildAbility,
	type CheckedRules,
	type ConditionNode,
	createRules,
	defineAbilities,
	type Rule,
	shape,
} from "@vetojs/core";
import { type SQL, sql } from "drizzle-orm";
import {
	customType,
	integer,
	pgTable,
	text,
	timestamp,
} from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toDrizzle } from "../src/compile.js";

type Post = {
	id: string;
	authorId: string | null;
	status: string | null;
	views: number | null;
	publishedAt: Date | null;
	tag: string | null;
	labels: string[] | null;
};

const uppercaseText = customType<{ data: string; driverData: string }>({
	dataType: () => "text",
	toDriver: (value) => value.toUpperCase(),
	fromDriver: (value) => value.toLowerCase(),
});

const ac = defineAbilities({
	resources: {
		post: { schema: shape<Post>(), actions: ["read"] },
	},
});
const { allow, deny } = createRules(ac);

const posts = pgTable("posts", {
	id: text("id").primaryKey(),
	authorId: text("author_id"),
	status: text("status"),
	views: integer("views"),
	publishedAt: timestamp("published_at", { withTimezone: true }),
	tag: uppercaseText("tag"),
	labels: text("labels").array(),
});

const rows: Post[] = [
	{
		id: "published",
		authorId: "u1",
		status: "published",
		views: 200,
		publishedAt: new Date("2026-01-01T00:00:00Z"),
		tag: "alpha",
		labels: ["alpha", "beta"],
	},
	{
		id: "draft",
		authorId: "u2",
		status: "draft",
		views: 10,
		publishedAt: new Date("2026-06-01T00:00:00Z"),
		tag: "beta",
		labels: ["beta"],
	},
	{
		id: "null-status",
		authorId: "u1",
		status: null,
		views: 50,
		publishedAt: null,
		tag: null,
		labels: [],
	},
	{
		id: "null-views",
		authorId: "u2",
		status: "published",
		views: null,
		publishedAt: new Date("2025-01-01T00:00:00Z"),
		tag: null,
		labels: null,
	},
	{
		id: "null-author",
		authorId: null,
		status: "archived",
		views: 1000,
		publishedAt: null,
		tag: null,
		labels: ["gamma"],
	},
];

const client = new PGlite();
const db = drizzle(client);

beforeAll(async () => {
	await db.execute(sql`
		create table posts (
			id text primary key,
			author_id text,
			status text,
			views integer,
			published_at timestamptz,
			tag text,
			labels text[]
		)
	`);
	await db.insert(posts).values(rows);
});

afterAll(async () => {
	await client.close();
});

const loaded = (): Promise<Post[]> => db.select().from(posts);

const expectIdentity = async (rules: Rule[]): Promise<string[]> => {
	const ability = buildAbility(ac, rules as CheckedRules);
	const engineVisible = (await loaded())
		.filter((row) => ability.can("read", "post", row))
		.map((row) => row.id)
		.sort();

	const filter = toDrizzle(ability.where("read", "post"), posts);
	const selected = await db.select({ id: posts.id }).from(posts).where(filter);
	const sqlVisible = selected.map((row) => row.id).sort();

	expect(sqlVisible).toEqual(engineVisible);
	return sqlVisible;
};

describe("toDrizzle — conformance with the engine (identity over a NULL grid)", () => {
	it("eq: NULL is a decidable non-match", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { status: { eq: "published" } } }),
		]);
		expect(visible).toEqual(["null-views", "published"]);
	});

	it("ne: a NULL row IS distinct from the value", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { status: { ne: "published" } } }),
		]);
		expect(visible).toContain("null-status");
	});

	it("in: membership over a list", async () => {
		await expectIdentity([
			allow("read", "post", {
				where: { status: { in: ["draft", "archived"] } },
			}),
		]);
	});

	it("has: element membership, NULL and empty arrays excluded", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { labels: { has: "beta" } } }),
		]);
		expect(visible).toEqual(["draft", "published"]);
	});

	it("hasAny: intersection with the list", async () => {
		const visible = await expectIdentity([
			allow("read", "post", {
				where: { labels: { hasAny: ["alpha", "gamma"] } },
			}),
		]);
		expect(visible).toEqual(["null-author", "published"]);
	});

	it("hasAll: superset of the list", async () => {
		const visible = await expectIdentity([
			allow("read", "post", {
				where: { labels: { hasAll: ["alpha", "beta"] } },
			}),
		]);
		expect(visible).toEqual(["published"]);
	});

	it("hasAll of an empty list is vacuously true", async () => {
		await expectIdentity([
			allow("read", "post", { where: { labels: { hasAll: [] } } }),
		]);
	});

	it("a deny through has survives the negation — the case a silent FALSE would break", async () => {
		const visible = await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { labels: { has: "beta" } } }),
		]);
		expect(visible).not.toContain("published");
		expect(visible).not.toContain("draft");
		expect(visible).toContain("null-views");
	});

	it("nin: a NULL row is not in the list (total negation)", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { status: { nin: ["published"] } } }),
		]);
		expect(visible).toContain("null-status");
	});

	it("gt / lte: NULL never satisfies ordering", async () => {
		await expectIdentity([
			allow("read", "post", { where: { views: { gt: 100 } } }),
		]);
		await expectIdentity([
			allow("read", "post", { where: { views: { lte: 50 } } }),
		]);
	});

	it("contains: substring match, NULL decidably out", async () => {
		await expectIdentity([
			allow("read", "post", { where: { status: { contains: "publ" } } }),
		]);
	});

	it("startsWith: prefix match, NULL decidably out", async () => {
		await expectIdentity([
			allow("read", "post", { where: { status: { startsWith: "pub" } } }),
		]);
	});

	it("endsWith: suffix match, NULL decidably out", async () => {
		await expectIdentity([
			allow("read", "post", { where: { status: { endsWith: "ed" } } }),
		]);
	});

	it("startsWith and endsWith with an empty string match every non-null value", async () => {
		const prefixed = await expectIdentity([
			allow("read", "post", { where: { status: { startsWith: "" } } }),
		]);
		expect(prefixed).not.toContain("null-status");

		const suffixed = await expectIdentity([
			allow("read", "post", { where: { status: { endsWith: "" } } }),
		]);
		expect(suffixed).not.toContain("null-status");
	});

	it("a deny through startsWith survives the negation", async () => {
		const visible = await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { status: { startsWith: "pub" } } }),
		]);
		expect(visible).not.toContain("published");
		expect(visible).toContain("null-status");
	});

	it("a deny through endsWith survives the negation", async () => {
		const visible = await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { status: { endsWith: "shed" } } }),
		]);
		expect(visible).not.toContain("published");
		expect(visible).toContain("null-status");
	});

	it("exists: true → IS NOT NULL, false → IS NULL", async () => {
		await expectIdentity([
			allow("read", "post", { where: { authorId: { exists: true } } }),
		]);
		await expectIdentity([
			allow("read", "post", { where: { authorId: { exists: false } } }),
		]);
	});

	it("eq on a NOT NULL column takes the plain = fast path and stays conformant", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { id: { eq: "draft" } } }),
		]);
		expect(visible).toEqual(["draft"]);
	});

	it("params bind through the column encoder (transforming customType)", async () => {
		const visible = await expectIdentity([
			allow("read", "post", { where: { tag: { eq: "alpha" } } }),
		]);
		expect(visible).toEqual(["published"]);

		const visibleIn = await expectIdentity([
			allow("read", "post", { where: { tag: { in: ["alpha", "beta"] } } }),
		]);
		expect(visibleIn).toEqual(["draft", "published"]);
	});

	it("Date value round-trips through the epoch-ms rule encoding", async () => {
		const visible = await expectIdentity([
			allow("read", "post", {
				where: { publishedAt: { gt: new Date("2025-06-01T00:00:00Z") } },
			}),
		]);
		expect(visible).toEqual(["draft", "published"]);
	});

	it("allow + conditional deny: deny does not fire on a NULL row", async () => {
		const visible = await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { views: { gt: 100 } } }),
		]);
		expect(visible).toContain("null-views");
	});

	it("unconditional allow collapses to NOT(deny)", async () => {
		await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { status: { eq: "archived" } } }),
		]);
	});

	it("no allow → nothing is visible", async () => {
		const visible = await expectIdentity([]);
		expect(visible).toEqual([]);
	});

	it("nested or / not with sibling AND", async () => {
		await expectIdentity([
			allow("read", "post", {
				where: {
					or: [
						{ authorId: "u1", views: { gt: 100 } },
						{ not: { status: { eq: "draft" } } },
					],
				},
			}),
		]);
	});
});

describe("toDrizzle — loud failures instead of a silently wrong filter", () => {
	it("throws on a relation node, which needs the table map", () => {
		const node = {
			relation: "comments",
			type: "many" as const,
			match: "some" as const,
			where: { field: "spam", op: "eq" as const, value: true },
		};
		expect(() => toDrizzle(node, posts)).toThrow(/relation "comments"/);
	});

	it("throws on an unknown column", () => {
		expect(() =>
			toDrizzle({ field: "nope", op: "eq", value: 1 }, posts),
		).toThrow(/column "nope"/);
	});

	it("throws on a non-array in/nin (engine verdict is data-independent UNKNOWN)", () => {
		expect(() =>
			toDrizzle({ field: "status", op: "in", value: "draft" }, posts),
		).toThrow(/operator "in" on column "status" requires an array/);
	});

	it("throws on a non-scalar operator value", () => {
		expect(() =>
			toDrizzle({ field: "status", op: "eq", value: { nested: true } }, posts),
		).toThrow(/operator "eq" on column "status" got a non-scalar value/);
	});
});

describe("toDrizzle — edge semantics", () => {
	it("empty in-list matches nothing; nin over it matches everything", async () => {
		const empty: string[] = [];
		const visibleIn = await expectIdentity([
			allow("read", "post", { where: { status: { in: empty } } }),
		]);
		expect(visibleIn).toEqual([]);

		const visibleNin = await expectIdentity([
			allow("read", "post", { where: { status: { nin: empty } } }),
		]);
		expect(visibleNin).toHaveLength(rows.length);
	});

	it("a null member in the in-list matches exactly the NULL rows", async () => {
		const rules: Rule[] = [
			{
				effect: "allow",
				action: "read",
				resource: "post",
				where: { field: "status", op: "in", value: ["draft", null] },
			},
		];
		const visible = await expectIdentity(rules);
		expect(visible).toEqual(["draft", "null-status"]);
	});

	it("a null rule value selects exactly the NULL rows, on both polarities", async () => {
		const isEmpty = await expectIdentity([
			allow("read", "post", { where: { status: { eq: null } } }),
		]);
		expect(isEmpty).toEqual(["null-status"]);

		const isSet = await expectIdentity([
			allow("read", "post", { where: { status: { ne: null } } }),
		]);
		expect(isSet).toEqual(["draft", "null-author", "null-views", "published"]);
	});

	it("a deny on a null rule value survives the negation", async () => {
		const visible = await expectIdentity([
			allow("read", "post"),
			deny("read", "post", { where: { status: { eq: null } } }),
		]);
		expect(visible).toEqual([
			"draft",
			"null-author",
			"null-views",
			"published",
		]);
	});

	it("an empty hasAny matches nothing, an empty hasAll asks nothing", async () => {
		const empty: string[] = [];

		expect(
			await expectIdentity([
				allow("read", "post", { where: { labels: { hasAny: empty } } }),
			]),
		).toEqual([]);

		expect(
			await expectIdentity([
				allow("read", "post", { where: { labels: { hasAll: empty } } }),
			]),
		).toEqual(["draft", "null-status", "null-author", "published"].sort());
	});

	it("contains against a non-string rule value matches nothing, as in the engine", async () => {
		const rules: Rule[] = [
			{
				effect: "allow",
				action: "read",
				resource: "post",
				where: { field: "status", op: "contains", value: 42 },
			},
		];
		expect(await expectIdentity(rules)).toEqual([]);
	});

	it("throws on a membership list that is not a list, or carries a null", () => {
		for (const op of ["hasAny", "hasAll"] as const) {
			expect(() =>
				toDrizzle({ field: "labels", op, value: "alpha" as never }, posts),
			).toThrow(/requires an array value/);

			expect(() =>
				toDrizzle({ field: "labels", op, value: ["alpha", null] }, posts),
			).toThrow(/null member/);
		}

		expect(() =>
			toDrizzle({ field: "labels", op: "has", value: null }, posts),
		).toThrow(/null member/);
	});

	it("an unrecognised operator is refused even where the type check could answer", () => {
		const node = {
			field: "status",
			op: "bogus",
			value: 1,
		} as unknown as ConditionNode<Record<string, unknown>>;

		expect(() => toDrizzle(node, posts)).toThrow(/has no SQL translation/);
	});

	it("an unrecognised operator the type check cannot decide is refused, not guessed", () => {
		const node = {
			field: "status",
			op: "bogus",
			value: "draft",
		} as unknown as ConditionNode<Record<string, unknown>>;

		expect(() => toDrizzle(node, posts)).toThrow(/has no SQL translation/);
	});

	describe("a rule value of the wrong type is unknown, never coerced", () => {
		const raw = (field: string, op: string, value: unknown): Rule[] => [
			{
				effect: "allow",
				action: "read",
				resource: "post",
				where: { field, op: op as never, value },
			},
		];

		it("eq: a string against an int column matches nothing", async () => {
			expect(await expectIdentity(raw("views", "eq", "200"))).toEqual([]);
		});

		it("eq: a number against a text column matches nothing", async () => {
			expect(await expectIdentity(raw("status", "eq", 200))).toEqual([]);
		});

		it("ne: a string against an int column matches only the rows where the column is NULL", async () => {
			expect(await expectIdentity(raw("views", "ne", "200"))).toEqual([
				"null-views",
			]);
		});

		it("gt: a string against an int column is unknown, so it grants nothing", async () => {
			expect(await expectIdentity(raw("views", "gt", "100"))).toEqual([]);
		});

		it("contains against a non-text (int) column matches nothing", async () => {
			expect(await expectIdentity(raw("views", "contains", "0"))).toEqual([]);
		});

		it("in: a member of another type matches nothing and leaves the others unknown", async () => {
			expect(await expectIdentity(raw("views", "in", [200, "10"]))).toEqual([
				"published",
			]);
		});

		it("contains: a non-string rule value is decidably false, as in the engine", async () => {
			expect(await expectIdentity(raw("views", "contains", 0))).toEqual([]);
		});

		it("ne on a NOT NULL column keeps every other row", async () => {
			const visible = await expectIdentity(raw("id", "ne", "draft"));
			expect(visible).not.toContain("draft");
			expect(visible).toHaveLength(rows.length - 1);
		});

		describe("the same mismatch under a deny, where SQL must not negate it away", () => {
			const vetoed = (field: string, op: string, value: unknown): Rule[] => [
				{ effect: "allow", action: "read", resource: "post" },
				{
					effect: "deny",
					action: "read",
					resource: "post",
					where: { field, op: op as never, value },
				},
			];

			const EVERY_ROW = [
				"draft",
				"null-author",
				"null-status",
				"null-views",
				"published",
			];

			const mismatches: [
				field: string,
				op: string,
				value: unknown,
				allowed: string[],
				denied: string[],
			][] = [
				["views", "eq", "200", [], ["null-views"]],
				["views", "ne", "200", ["null-views"], []],
				["views", "gt", "100", [], ["null-views"]],
				["views", "gte", "100", [], ["null-views"]],
				["views", "lt", "100", [], ["null-views"]],
				["views", "lte", "100", [], ["null-views"]],
				["views", "contains", "0", [], ["null-views"]],
				["views", "startsWith", "2", [], ["null-views"]],
				["views", "endsWith", "0", [], ["null-views"]],
				["views", "startsWith", 2, [], EVERY_ROW],
				["status", "startsWith", 200, [], EVERY_ROW],
				["status", "endsWith", 200, [], EVERY_ROW],
				["views", "in", [200, "10"], ["published"], ["null-views"]],
				["views", "nin", [200, "10"], ["null-views"], ["published"]],
				["status", "eq", 200, [], ["null-status"]],
				["status", "ne", 200, ["null-status"], []],
				["status", "gt", 200, [], ["null-status"]],
				["publishedAt", "gt", "2026-01-01", [], ["null-author", "null-status"]],
				[
					"publishedAt",
					"lte",
					"2026-01-01",
					[],
					["null-author", "null-status"],
				],
				["id", "gt", 5, [], []],
				["status", "gt", "b", [], ["null-status"]],
				["tag", "gt", "b", [], ["null-author", "null-status", "null-views"]],
				["labels", "contains", "x", [], ["null-views"]],
			];

			for (const [field, op, value, allowed, denied] of mismatches) {
				it(`${op} on ${field} grants nothing it cannot decide and denies what it cannot decide`, async () => {
					expect(await expectIdentity(raw(field, op, value))).toEqual(allowed);
					expect(await expectIdentity(vetoed(field, op, value))).toEqual(
						denied,
					);
				});
			}

			it("leaves only the rows the engine still allows, never the whole table", async () => {
				const ability = buildAbility(
					ac,
					vetoed("views", "gt", "100") as CheckedRules,
				);

				const allowed = (await loaded())
					.filter((row) => ability.can("read", "post", row))
					.map((row) => row.id);

				expect(allowed.length).toBeLessThan(rows.length);
				expect(await expectIdentity(vetoed("views", "gt", "100"))).toEqual(
					allowed.sort(),
				);
			});

			it("ordering a custom column with a value it cannot encode fails loudly, not widely", async () => {
				const ability = buildAbility(
					ac,
					vetoed("tag", "gt", 5) as CheckedRules,
				);
				const filter = toDrizzle(ability.where("read", "post"), posts);

				await expect(
					db.select({ id: posts.id }).from(posts).where(filter),
				).rejects.toThrow();
			});

			it("refuses text matching on a custom column, where the engine and SQL see different values", () => {
				for (const op of ["contains", "startsWith", "endsWith"] as const) {
					expect(() =>
						toDrizzle({ field: "tag", op, value: "a" } as never, posts),
					).toThrow(/no honest SQL translation/);
				}
			});

			it("an ordering rule the engine can decide still compiles to a comparison", async () => {
				const visible = await expectIdentity(vetoed("views", "gt", 100));

				expect(visible.length).toBeGreaterThan(0);
				expect(visible).not.toContain("published");
			});
		});
	});

	describe("findings that stay closed", () => {
		const vetoed = (field: string, op: string, value: unknown): Rule[] => [
			{ effect: "allow", action: "read", resource: "post" },
			{
				effect: "deny",
				action: "read",
				resource: "post",
				where: { field, op: op as never, value },
			},
		];

		const refusedOrFaithful = async (rules: Rule[]): Promise<boolean> => {
			const ability = buildAbility(ac, rules as CheckedRules);
			const engineVisible = (await loaded())
				.filter((row) => ability.can("read", "post", row))
				.map((row) => row.id)
				.sort();

			let filter: SQL;

			try {
				filter = toDrizzle(ability.where("read", "post"), posts);
			} catch {
				return true;
			}

			const selected = await db
				.select({ id: posts.id })
				.from(posts)
				.where(filter);

			return (
				selected
					.map((row) => row.id)
					.sort()
					.join() === engineVisible.join()
			);
		};

		it("gt: a deny carrying a string against an int column never widens the query", async () => {
			expect(await refusedOrFaithful(vetoed("views", "gt", "100"))).toBe(true);
		});

		it("gt: a deny carrying an unparsed date string never widens the query", async () => {
			expect(
				await refusedOrFaithful(vetoed("publishedAt", "gt", "2026-01-01")),
			).toBe(true);
		});

		it("a column named after a prototype member is refused like any unknown column", () => {
			const node = {
				field: "toString",
				op: "eq",
				value: "x",
			} as unknown as ConditionNode<Record<string, unknown>>;

			expect(() => toDrizzle(node, posts)).toThrow(/does not exist/);
		});
	});

	it("LIKE metacharacters in contains are matched literally", async () => {
		await db.insert(posts).values({
			id: "percent",
			authorId: "u3",
			status: "100%_done",
			views: 1,
			publishedAt: null,
			tag: null,
			labels: null,
		});

		const visible = await expectIdentity([
			allow("read", "post", { where: { status: { contains: "%_" } } }),
		]);
		expect(visible).toEqual(["percent"]);
	});

	it("each LIKE metacharacter in contains is matched literally on its own", async () => {
		await db.insert(posts).values(
			["a\\b", "a%b", "a_b", "ab"].map((status, index) => ({
				id: `meta-${index}`,
				authorId: "u3",
				status,
				views: 1,
				publishedAt: null,
				tag: null,
				labels: null,
			})),
		);

		for (const [needle, holder] of [
			["\\", "meta-0"],
			["%", "meta-1"],
			["_", "meta-2"],
		] as const) {
			const visible = await expectIdentity([
				allow("read", "post", { where: { status: { contains: needle } } }),
			]);

			expect(visible).toContain(holder);
		}
	});

	it("LIKE metacharacters in startsWith and endsWith are matched literally", async () => {
		await db.insert(posts).values(
			(
				[
					["sw-percent", "p%q-tail"],
					["sw-other", "pXq-tail"],
					["sw-underscore", "u_v-tail"],
					["sw-other2", "uXv-tail"],
					["sw-backslash", "b\\c-tail"],
					["ew-percent", "tail-p%q"],
					["ew-other", "tail-pXq"],
					["ew-underscore", "tail-u_v"],
					["ew-other2", "tail-uXv"],
					["ew-backslash", "tail-b\\c"],
					["sw-end-backslash", "x\\y"],
					["sw-end-percent", "x%y"],
					["ew-end-backslash", "tail-x\\"],
					["ew-end-percent", "tail-x%"],
				] as const
			).map(([id, status]) => ({
				id,
				authorId: "u3",
				status,
				views: 1,
				publishedAt: null,
				tag: null,
				labels: null,
			})),
		);

		for (const [op, needle, holder] of [
			["startsWith", "p%q", "sw-percent"],
			["startsWith", "u_v", "sw-underscore"],
			["startsWith", "b\\c", "sw-backslash"],
			["endsWith", "%q", "ew-percent"],
			["endsWith", "_v", "ew-underscore"],
			["endsWith", "b\\c", "ew-backslash"],
			["startsWith", "x\\", "sw-end-backslash"],
			["endsWith", "x\\", "ew-end-backslash"],
		] as const) {
			const visible = await expectIdentity([
				{
					effect: "allow",
					action: "read",
					resource: "post",
					where: { field: "status", op, value: needle },
				},
			]);

			expect(visible, `${op} ${needle}`).toEqual([holder]);
		}
	});
});
