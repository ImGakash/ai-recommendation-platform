import { Router } from "express";
import { fetchProfiles } from "../controllers/profile.controller";

const router = Router();

router.get("/:userId", fetchProfiles);

export default router;
