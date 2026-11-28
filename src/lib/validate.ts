import Joi from "joi";
import { AppError, errors } from "../constants/errors";

/**
 * Validate input against a Joi schema. Throws an AppError VALIDATION_ERROR (422)
 * with per-field `details` when validation fails.
 */
export function validate<T>(
    schema: Joi.Schema<T>,
    input: unknown,
    options: Joi.ValidationOptions = {},
): T {
    const { error, value } = schema.validate(input, {
        abortEarly: false,
        ...options,
    });

    if (error) {
        throw new AppError(
            errors.VALIDATION_ERROR,
            error.details.map((d) => ({
                field: d.path.join(".") || "body",
                reason: d.message,
            })),
        );
    }

    return value;
}
