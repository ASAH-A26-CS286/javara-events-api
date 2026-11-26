import Joi from "joi";

const LOCATION_TYPES = ["javara_store_kemang", "partner_location"] as const;
const EVENT_STATUSES = [
    "draft",
    "published",
    "ongoing",
    "completed",
    "cancelled",
] as const;

export const eventIdParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required(),
});

export const listEventsQuerySchema = Joi.object({
    status: Joi.string()
        .valid(...EVENT_STATUSES)
        .optional(),
    location_type: Joi.string()
        .valid(...LOCATION_TYPES)
        .optional(),
    theme: Joi.string().trim().min(1).max(120).optional(),
});

export const createEventSchema = Joi.object({
    title: Joi.string().trim().min(3).max(200).required(),
    theme: Joi.string().trim().min(2).max(120).required(),
    description: Joi.string().trim().max(5000).allow(null, "").optional(),
    scheduled_at: Joi.string().isoDate().required(),
    location_type: Joi.string()
        .valid(...LOCATION_TYPES)
        .required(),
    location_name: Joi.string().trim().min(2).max(200).required(),
    collaborator: Joi.string().trim().max(200).allow(null, "").optional(),
    target_participants: Joi.number().integer().min(1).max(100000).required(),
    status: Joi.string()
        .valid(...EVENT_STATUSES)
        .default("draft")
        .optional(),
}).required();

export const updateEventSchema = Joi.object({
    title: Joi.string().trim().min(3).max(200).optional(),
    theme: Joi.string().trim().min(2).max(120).optional(),
    description: Joi.string().trim().max(5000).allow(null, "").optional(),
    scheduled_at: Joi.string().isoDate().optional(),
    location_type: Joi.string()
        .valid(...LOCATION_TYPES)
        .optional(),
    location_name: Joi.string().trim().min(2).max(200).optional(),
    collaborator: Joi.string().trim().max(200).allow(null, "").optional(),
    target_participants: Joi.number().integer().min(1).max(100000).optional(),
    status: Joi.string()
        .valid(...EVENT_STATUSES)
        .optional(),
})
    .min(1)
    .required();