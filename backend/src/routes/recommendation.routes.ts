import { Router } from "express";
import {
  fetchRecommendations,
  postRecommendations,
} from "../controllers/recommendation.controller";

const router = Router();

router.post("/", postRecommendations);
router.get("/:userId", fetchRecommendations);

export default router;
