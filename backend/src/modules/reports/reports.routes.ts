import express from 'express';
import {
  ReportNotFoundError,
  ReportValidationError,
  buildDetailWorkbook,
  buildGeneralWorkbook,
  getDetailReport,
  getGeneralReport,
  isReportSource,
  reportFileName,
} from './reports.service';

const router = express.Router();

const sendWorkbook = (res: express.Response, buffer: Buffer, fileName: string) => {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
  res.send(buffer);
};

const sendError = (res: express.Response, error: unknown) => {
  if (error instanceof ReportValidationError) return res.status(400).json({ error: error.message });
  if (error instanceof ReportNotFoundError) return res.status(404).json({ error: error.message });
  console.error('[Reports] Error:', error);
  return res.status(500).json({ error: 'No se pudo generar el reporte.' });
};

router.get('/general', async (req: any, res) => {
  try {
    const organizationId = req.organizationId;
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const source = String(req.query.source || '');
    if (!isReportSource(source)) return res.status(400).json({ error: 'Tipo de reporte no válido.' });

    const report = await getGeneralReport(organizationId, source, req.query);
    if (req.query.format === 'xlsx') return sendWorkbook(res, buildGeneralWorkbook(report), reportFileName(report));
    res.json(report);
  } catch (error) {
    sendError(res, error);
  }
});

router.get('/:source/:id', async (req: any, res) => {
  try {
    const organizationId = req.organizationId;
    if (!organizationId) return res.status(404).json({ error: 'Organization not found' });
    const source = String(req.params.source || '');
    if (!isReportSource(source)) return res.status(400).json({ error: 'Tipo de reporte no válido.' });

    const report = await getDetailReport(organizationId, source, String(req.params.id || ''));
    if (req.query.format === 'xlsx') return sendWorkbook(res, buildDetailWorkbook(report), reportFileName(report));
    res.json(report);
  } catch (error) {
    sendError(res, error);
  }
});

export default router;
