import { Request, Response } from "express";
import { sendSuccess } from "../lib/response";
import { runFeedbackH1Job, runReminderH1Job } from "../services/telegram-jobs.service";

export async function handleReminderH1Job(_req: Request, res: Response) {
    const summary = await runReminderH1Job();
    return sendSuccess(res, 200, "Job pengingat H-1 selesai dijalankan", summary);
}

export async function handleFeedbackH1Job(_req: Request, res: Response) {
    const summary = await runFeedbackH1Job();
    return sendSuccess(res, 200, "Job permintaan feedback H+1 selesai dijalankan", summary);
}
