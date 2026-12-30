import type { AppIcons } from "../services/app-icons.ts";
import type { Routes } from "./router.ts";

export function appIconRoutes(icons: AppIcons): Routes {
  return {
    "GET /api/app-icon/:id": async ({ req, res, id }) => {
      const { png, etag } = await icons.get(id);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("ETag", etag);
      // The header may list several tags, or mark them as weak.
      if (req.headers["if-none-match"]?.includes(etag)) {
        res.statusCode = 304;
        res.end();
        return;
      }
      res.setHeader("Content-Type", "image/png");
      res.setHeader("Content-Length", png.length);
      res.end(png);
    },
  };
}
