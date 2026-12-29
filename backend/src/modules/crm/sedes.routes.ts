import { Router } from 'express';
import { getSedes, createSede, updateSede, deleteSede } from './sedes.service';

const router = Router();

// Rutas para sedes
router.get('/sedes', async (req, res) => {
  try {
    const sedes = await getSedes();
    res.json(sedes);
  } catch (error) {
    console.error('Error fetching sedes:', error);
    res.status(500).json({ error: 'Error al obtener las sedes' });
  }
});

router.post('/sedes', async (req, res) => {
  try {
    const sede = await createSede(req.body);
    res.status(201).json(sede);
  } catch (error) {
    console.error('Error creating sede:', error);
    res.status(500).json({ error: 'Error al crear la sede' });
  }
});

router.put('/sedes/:id', async (req, res) => {
  try {
    const sede = await updateSede(req.params.id, req.body);
    res.json(sede);
  } catch (error) {
    console.error('Error updating sede:', error);
    res.status(500).json({ error: 'Error al actualizar la sede' });
  }
});

router.delete('/sedes/:id', async (req, res) => {
  try {
    await deleteSede(req.params.id);
    res.json({ message: 'Sede eliminada correctamente' });
  } catch (error) {
    console.error('Error deleting sede:', error);
    res.status(500).json({ error: 'Error al eliminar la sede' });
  }
});

export default router;