export type Names<K extends string> = {
	[P in K]-?: Record<P, unknown>;
}[K];

type Scalar = string | number | boolean | bigint | Date;

type Eq<V> = {
	eq: V;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Ne<V> = {
	ne: V;
	eq?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type In<V> = {
	in: V[];
	eq?: never;
	ne?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Nin<V> = {
	nin: V[];
	eq?: never;
	ne?: never;
	in?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Gt<V> = {
	gt: V;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Gte<V> = {
	gte: V;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Lt<V> = {
	lt: V;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Lte<V> = {
	lte: V;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Contains = {
	contains: string;
	startsWith?: never;
	endsWith?: never;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type StartsWith = {
	startsWith: string;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type EndsWith = {
	endsWith: string;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Exists = {
	exists: boolean;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	has?: never;
	hasAny?: never;
	hasAll?: never;
};

type Has<E> = {
	has: E;
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	hasAny?: never;
	hasAll?: never;
};

type HasAny<E> = {
	hasAny: E[];
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAll?: never;
};

type HasAll<E> = {
	hasAll: E[];
	eq?: never;
	ne?: never;
	in?: never;
	nin?: never;
	gt?: never;
	gte?: never;
	lt?: never;
	lte?: never;
	contains?: never;
	startsWith?: never;
	endsWith?: never;
	exists?: never;
	has?: never;
	hasAny?: never;
};

type ScalarOperators<V, R> =
	| Eq<V | R>
	| Ne<V | R>
	| In<V>
	| Nin<V>
	| Exists
	| (V extends number | Date
			? Gt<V | R> | Gte<V | R> | Lt<V | R> | Lte<V | R>
			: never)
	| (V extends string ? Contains | StartsWith | EndsWith : never);

type ArrayOperators<E> = Has<E> | HasAny<E> | HasAll<E> | Exists;

export type FieldValue<V, R = never> = [Exclude<V, undefined | null>] extends [
	readonly (infer E)[],
]
	? [Exclude<E, undefined | null>] extends [Scalar]
		? ArrayOperators<E>
		: Exists
	: [Exclude<V, undefined | null>] extends [Scalar]
		? V | ScalarOperators<V, R>
		: Exists;

type ValuesNode<T> = {
	[K in Exclude<keyof T, "and" | "or" | "not">]?: FieldValue<T[K]>;
} & {
	and?: [ValuesCondition<T>, ...ValuesCondition<T>[]];
};

export type ValuesCondition<T> = ValuesNode<T> &
	Names<Exclude<keyof T & string, "and" | "or" | "not"> | "and">;
