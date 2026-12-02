import { Router, Request, Response } from "express";
import swaggerUi from "swagger-ui-express";
import { openApiSpec } from "../docs/openapi";

const router = Router();

router.get("/openapi.json", (_req: Request, res: Response) => {
    res.status(200).json(openApiSpec);
});

router.use(
    "/",
    swaggerUi.serve,
    swaggerUi.setup(openApiSpec, {
        customSiteTitle: "Javara Events API Docs",
        swaggerOptions: {
            persistAuthorization: true,
            docExpansion: "list",
            filter: true,
        },
    }),
);

export default router;
