import { Router } from "express";
import { fetchJobStatus, replayJob } from "../controllers/job.controller";

const router = Router();

router.get("/:id", fetchJobStatus);
router.post("/:id/replay", replayJob);

export default router;
