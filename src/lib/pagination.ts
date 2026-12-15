import Joi from "joi";

/**
 * Pagination berbasis offset (`page` + `limit`) yang dipakai seragam oleh semua endpoint daftar.
 * Bentuk respons: `{ items: T[], pagination: PaginationMeta }` (api-contract §3.2).
 */

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;
/** Batas atas `page` agar OFFSET tidak bisa dipakai untuk memaksa scan tabel yang sangat dalam. */
export const MAX_PAGE = 10000;

export interface PaginationQuery {
    page: number;
    limit: number;
}

export interface PaginationMeta {
    page: number;
    limit: number;
    total_items: number;
    total_pages: number;
}

export interface Paginated<T> {
    items: T[];
    pagination: PaginationMeta;
}

/** Key Joi `page` & `limit`; sebarkan ke `Joi.object({...})` schema query daftar. */
export const paginationQueryKeys = {
    page: Joi.number()
        .integer()
        .min(1)
        .max(MAX_PAGE)
        .default(DEFAULT_PAGE)
        .messages({
            "number.base": "page harus berupa angka",
            "number.integer": "page harus berupa bilangan bulat",
            "number.min": "page minimal 1",
            "number.max": `page maksimal ${MAX_PAGE}`,
        }),
    limit: Joi.number()
        .integer()
        .min(1)
        .max(MAX_PAGE_LIMIT)
        .default(DEFAULT_PAGE_LIMIT)
        .messages({
            "number.base": "limit harus berupa angka",
            "number.integer": "limit harus berupa bilangan bulat",
            "number.min": "limit minimal 1",
            "number.max": `limit maksimal ${MAX_PAGE_LIMIT}`,
        }),
};

/** Ubah `page`/`limit` menjadi argumen `skip`/`take` Prisma. */
export function toSkipTake(query: PaginationQuery): { skip: number; take: number } {
    return { skip: (query.page - 1) * query.limit, take: query.limit };
}

export function buildPaginationMeta(query: PaginationQuery, totalItems: number): PaginationMeta {
    return {
        page: query.page,
        limit: query.limit,
        total_items: totalItems,
        total_pages: totalItems === 0 ? 0 : Math.ceil(totalItems / query.limit),
    };
}

export function paginate<T>(items: T[], query: PaginationQuery, totalItems: number): Paginated<T> {
    return { items, pagination: buildPaginationMeta(query, totalItems) };
}
