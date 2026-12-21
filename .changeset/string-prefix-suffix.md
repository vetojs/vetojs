---
"@vetojs/core": minor
"@vetojs/drizzle": minor
---

**String conditions can ask about a prefix or a suffix.** `startsWith` and `endsWith` sit beside `contains` and are string-only:

```ts
allow("read", "post", { where: { title: { startsWith: "release-" } } });
deny("read", "post", { where: { title: { endsWith: ".tmp" } } });
```

Both are case-sensitive, answer `false` on a `null` value and on a non-string value in the rule, and unknown on a present non-string field — the way `contains` already behaves, so an `allow` grants nothing and a `deny` fires on a wrong-typed field. `parseRules` requires a string for either operator.

`@vetojs/drizzle` compiles them to `LIKE` with `%`, `_` and `\` escaped, wrapped in `COALESCE(…, FALSE)` so a `NULL` row stays a decidable no and negation around a `deny` keeps it. A prefix compiles to a bound `LIKE` parameter with a `prefix%` pattern, which Postgres can answer from a btree index (for example with `text_pattern_ops`); a suffix cannot use an index. Text matching on a `customType` column — and on `char(n)`, whose driver value is space-padded — is refused while the query is built: the engine and SQL would read different values. Compare a `customType` field with `eq` and keep padded text in `varchar` or `text`.
