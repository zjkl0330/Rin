import { and, eq, ne, or, sql } from "drizzle-orm";
import type { DB } from "../core/hono-types";
import { feeds } from "../db/schema";

/**
 * 双向链接（wikilinks）：从正文解析 `[[目标]]` 或 `[[目标|显示名]]` 语法，
 * 并反向查找「指向本文」的其它文章，形成反链（backlinks）。
 * 这是笔记类博客的差异化能力，与扁平 hashtags 互补。
 */

/** 解析正文中的 [[Target]] / [[Target|Alias]]，返回目标标题/别名列表（去重）。 */
export function extractWikiLinks(content: string): string[] {
    const links: string[] = [];
    const seen = new Set<string>();
    const re = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(content))) {
        const target = m[1].trim();
        if (target && !seen.has(target.toLowerCase())) {
            seen.add(target.toLowerCase());
            links.push(target);
        }
    }
    return links;
}

function likeEscape(s: string): string {
    return s.replace(/[\\%_[\]]/g, (c) => "\\" + c);
}

export interface Backlink {
    id: number;
    title: string;
    slug: string | null;
    summary: string;
}

/** 按 UTF-8 字节安全地截断，避免把多字节字符切坏。 */
function truncateUtf8(s: string, maxBytes: number): string {
    if (utf8Bytes(s) <= maxBytes) return s;
    const encoder = new TextEncoder();
    let out = "";
    let used = 0;
    for (const ch of s) {
        const size = encoder.encode(ch).length;
        if (used + size > maxBytes) break;
        out += ch;
        used += size;
    }
    return out;
}

/**
 * D1（SQLite）对 LIKE/GLOB 的匹配模式有长度上限，超过约 44 字节就会抛
 * `LIKE or GLOB pattern too complex`。中文标题在 UTF-8 下 3 字节/字，
 * 十几个字就会越界，所以长标识符只能退化成「短前缀 LIKE 粗筛 + JS 精确过滤」。
 * 这里取 24 字节安全阈值（留出 `%`、`[[`、`]]` 和转义符的余量）。
 */
const SAFE_LIKE_PATTERN_BYTES = 24;

function utf8Bytes(s: string): number {
    return new TextEncoder().encode(s).length;
}

/**
 * 反链解析：返回正文含 `[[本文标题]]` / `[[本文别名]]` / `[[本文slug]]` 的已发布文章。
 * 短标识符走 LIKE 精确匹配（对 [ % _ 转义，ESCAPE '\'）；长标识符先按安全长度的
 * 前缀 LIKE 粗筛，再在内存里做 `includes` 精确判定，避免 D1 的模式长度限制。
 */
export async function resolveBacklinks(
    db: DB,
    selfId: number,
    identifiers: { title?: string; alias?: string; slug?: string },
): Promise<Backlink[]> {
    const patterns: any[] = [];
    const exactNeedles: string[] = [];
    const shortNeedles: string[] = [];
    for (const v of [identifiers.title, identifiers.alias, identifiers.slug]) {
        if (!v) continue;
        const literal = `[[${v}]]`;
        if (utf8Bytes(literal) <= SAFE_LIKE_PATTERN_BYTES) {
            shortNeedles.push(literal);
            patterns.push(sql`${feeds.content} LIKE ${"%" + likeEscape(literal) + "%"} ESCAPE '\\'`);
        } else {
            exactNeedles.push(literal);
            const prefix = likeEscape(truncateUtf8(literal, SAFE_LIKE_PATTERN_BYTES - 4));
            patterns.push(sql`${feeds.content} LIKE ${"%" + prefix + "%"} ESCAPE '\\'`);
        }
    }
    if (patterns.length === 0) return [];

    const rows = await db
        .select({ id: feeds.id, title: feeds.title, slug: feeds.slug, summary: feeds.summary, content: feeds.content })
        .from(feeds)
        .where(and(eq(feeds.draft, 0), eq(feeds.listed, 1), ne(feeds.id, selfId), or(...patterns)));

    // 长标识符走粗筛，必须再精确校验；短标识符的 LIKE 已经是精确匹配，直接放行。
    const filtered = rows.filter((r) => {
        const content = String(r.content ?? "");
        if (exactNeedles.some((needle) => content.includes(needle))) return true;
        return shortNeedles.some((needle) => content.includes(needle));
    });

    return filtered.map((r) => ({ id: r.id, title: r.title ?? "", slug: r.slug ?? null, summary: r.summary }));
}
