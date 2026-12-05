import { Router } from "express";
import { trackEvent, trackEventsBatch } from "../controllers/event.controllers";

const router = Router();

router.post("/", trackEvent);
router.post("/batch", trackEventsBatch);

export default router;
