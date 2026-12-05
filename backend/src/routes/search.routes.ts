import { Router } from "express";
import { searchEntities } from "../controllers/search.controller";

const router = Router();

router.post("/", searchEntities);

export default router;
