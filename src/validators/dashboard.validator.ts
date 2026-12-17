import Joi from "joi";
import {
    LOCATION_TYPES,
    LocationType,
    SENTIMENT_FILTERS,
    SentimentFilter,
} from "../constants/enums";
import { PaginationQuery, paginationQueryKeys } from "../lib/pagination";

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function validateIsoCalendarDate(value: string, helpers: Joi.CustomHelpers<string>) {
    const match = ISO_DATE_PATTERN.exec(value);
    if (!match) {
        return helpers.error("string.isoCalendarDate");
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const probe = new Date(Date.UTC(year, month - 1, day));

    if (
        probe.getUTCFullYear() !== year ||
        probe.getUTCMonth() !== month - 1 ||
        probe.getUTCDate() !== day
    ) {
        return helpers.error("string.isoCalendarDate");
    }

    return value;
}

export type DashboardLocationFilter = "all" | LocationType;

export interface DashboardSummaryQuery {
    location_type: DashboardLocationFilter;
    start_date?: string;
    end_date?: string;
    theme?: string;
    collaborator?: string;
}

const dashboardDateAndMetaFilterKeys = {
    start_date: Joi.string()
        .trim()
        .custom(validateIsoCalendarDate)
        .messages({
            "string.isoCalendarDate": "Format start_date harus YYYY-MM-DD yang valid",
        })
        .optional(),
    end_date: Joi.string()
        .trim()
        .custom((value: string, helpers) => {
            const validated = validateIsoCalendarDate(value, helpers);
            if (typeof validated !== "string") {
                return validated;
            }

            const parent = helpers.state.ancestors[0] as { start_date?: unknown } | undefined;
            if (
                parent &&
                typeof parent.start_date === "string" &&
                ISO_DATE_PATTERN.test(parent.start_date) &&
                validated < parent.start_date
            ) {
                return helpers.error("date.endBeforeStart");
            }

            return validated;
        })
        .messages({
            "string.isoCalendarDate": "Format end_date harus YYYY-MM-DD yang valid",
            "date.endBeforeStart": "end_date tidak boleh lebih awal dari start_date",
        })
        .optional(),
    theme: Joi.string().trim().min(1).max(120).optional(),
    collaborator: Joi.string().trim().min(1).max(200).optional(),
};

export const dashboardSummaryQuerySchema = Joi.object<DashboardSummaryQuery>({
    location_type: Joi.string()
        .valid("all", ...LOCATION_TYPES)
        .default("all")
        .optional(),
    ...dashboardDateAndMetaFilterKeys,
});

export interface ListFeedbacksQuery extends PaginationQuery {
    event_id?: string;
    sentiment?: SentimentFilter;
    location_type?: DashboardLocationFilter;
    start_date?: string;
    end_date?: string;
    theme?: string;
    collaborator?: string;
}

export const listFeedbacksQuerySchema = Joi.object<ListFeedbacksQuery>({
    event_id: Joi.string().trim().min(1).max(100).optional(),
    sentiment: Joi.string()
        .valid(...SENTIMENT_FILTERS)
        .optional(),
    location_type: Joi.string()
        .valid("all", ...LOCATION_TYPES)
        .optional(),
    ...dashboardDateAndMetaFilterKeys,
    ...paginationQueryKeys,
});

export interface ListEventFeedbacksQuery extends PaginationQuery {
    sentiment?: SentimentFilter;
}

export const listEventFeedbacksQuerySchema = Joi.object<ListEventFeedbacksQuery>({
    sentiment: Joi.string()
        .valid(...SENTIMENT_FILTERS)
        .optional(),
    ...paginationQueryKeys,
});
