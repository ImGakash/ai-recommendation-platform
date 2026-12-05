import { Router } from "express";
import {
  addEntity,
  bulkAddEntities,
  fetchEntities,
  fetchSimilarEntities,
} from "../controllers/entity.controller";

const router = Router();

router.post("/", addEntity);
router.post("/bulk", bulkAddEntities);
router.get("/", fetchEntities);
router.get("/:entityId/similar", fetchSimilarEntities);

export default router;
