import { Router } from "express";
import {
  removeMediaAsset,
  submitImageInput,
  submitVoiceInput,
} from "../controllers/input.controller";

const router = Router();

router.post("/image", submitImageInput);
router.post("/voice", submitVoiceInput);
router.delete("/media/:assetId", removeMediaAsset);

export default router;
