import { Router } from 'express';
import { resolvePosDb, type DatabaseInput } from '../db';
import {
  getAvailableMenu,
  getManageableMenu,
  listIngredients,
  setIngredientAvailability,
  setProductAvailability,
} from '../services/menuService';
import { AppError } from '../types';

export function createMenuRouter(customDb?: DatabaseInput): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const menu = await getAvailableMenu(db);
    res.status(200).json(menu);
  });

  router.get('/manage', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const menu = await getManageableMenu(db);
    res.status(200).json(menu);
  });

  router.patch('/products/:id/availability', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawId = req.params.id;
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(400, 'INVALID_PRODUCT_ID', 'El ID del producto debe ser un entero positivo.');
    }
    const body = (req.body ?? {}) as { is_available?: unknown };
    const product = await setProductAvailability(db, Number(rawId), body.is_available);
    res.status(200).json({ product });
  });

  router.get('/ingredients', async (_req, res) => {
    const db = resolvePosDb(customDb);
    const ingredients = await listIngredients(db);
    res.status(200).json({ ingredients });
  });

  router.patch('/ingredients/:id/availability', async (req, res) => {
    const db = resolvePosDb(customDb);
    const rawId = req.params.id;
    if (!/^\d+$/.test(rawId)) {
      throw new AppError(
        400,
        'INVALID_INGREDIENT_ID',
        'El ID del ingrediente debe ser un entero positivo.'
      );
    }
    const body = (req.body ?? {}) as { is_available?: unknown };
    const ingredient = await setIngredientAvailability(db, Number(rawId), body.is_available);
    res.status(200).json({ ingredient });
  });

  return router;
}
