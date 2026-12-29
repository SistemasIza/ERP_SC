import ExcelJS from 'exceljs';
import express from 'express';

jest.mock('../../../core/middleware/auth', () => ({
  authenticateToken: (req: any, _res: any, next: any) => {
    req.user = { id: 'u1', organization_id: 'o1', role: 'admin' };
    next();
  },
}));
jest.mock('../../../shared/middleware/tenant.middleware', () => ({
  tenantMiddleware: { use: (_req: any, _res: any, next: any) => next() },
}));
jest.mock('../../integrations/multiWhatsAppService', () => ({
  multiWhatsAppService: { sendMessage: jest.fn() },
}));
jest.mock('../../integrations/platform/whatsappCloudService', () => ({
  whatsappCloudService: { sendTemplate: jest.fn() },
}));
jest.mock('../../../core/utils/messageInsert', () => ({ insertMessage: jest.fn() }));
jest.mock('../../../core/config/supabase', () => ({
  supabase: {
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: null, error: null }),
    })),
  },
}));

import { buildStandardReminderTemplate, buildDynamicReminderTemplate } from '../excelTemplate';
import { parseExcelBase64 } from '../reminders.service';
import remindersRoutes from '../reminders.routes';

const load = async (buffer: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as any);
  return wb;
};

const argb = (cell: ExcelJS.Cell): string | undefined =>
  (cell.fill as any).fgColor?.argb;

describe('Plantilla Excel de recordatorios', () => {
  it('genera colores, instrucciones, fórmula fecha - HOY() y se puede volver a importar', async () => {
    const buffer = await buildStandardReminderTemplate();
    const wb = await load(buffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual(['Contactos', 'Instrucciones']);
    const ws = wb.getWorksheet('Contactos')!;

    // Encabezados exactos en fila 4 (debajo de título, subtítulo y leyenda de colores)
    expect([1, 2, 3, 4, 5, 6].map((c) => ws.getCell(4, c).value)).toEqual([
      'telefono', 'nombre_completo', 'placa', 'dni', 'fecha_revision', 'dias',
    ]);
    expect(argb(ws.getCell('A1'))).toBe('FF065F46');
    expect(argb(ws.getCell('B4'))).toBe('FF0D9488');
    expect(argb(ws.getCell('A5'))).toBe('FFFEF3C7'); // ejemplo ámbar
    expect(argb(ws.getCell('A8'))).toBe('FFEFF8FF'); // celda a llenar
    expect(argb(ws.getCell('F5'))).toBe('FFD1FAE5'); // calculada verde claro

    // Fórmula: fecha de la misma fila - día de hoy, con caché y formato entero
    expect(ws.getCell('F5').value).toMatchObject({ formula: 'IF(E5="","",E5-TODAY())' });
    expect((ws.getCell('F5').value as any).result).toBe(37);
    expect(ws.getCell('F5').numFmt).toBe('0');
    expect(ws.getCell('F8').value).toMatchObject({ formula: 'IF(E8="","",E8-TODAY())' });
    expect(ws.getCell('E5').numFmt).toBe('dd/mm/yyyy');

    // Validaciones, formato condicional, filtros y congelado
    expect(Object.keys((ws.model as any).dataValidations || {}).length).toBeGreaterThan(0);
    expect((ws.model as any).conditionalFormattings?.length).toBe(1);
    expect(
      typeof ws.autoFilter === 'string' ? ws.autoFilter : (ws.autoFilter as any)?.ref
    ).toBe('A4:F204');
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 4 });

    const instructions = wb.getWorksheet('Instrucciones')!;
    const texts: string[] = [];
    instructions.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value != null) texts.push(String(cell.value));
      });
    });
    const allText = texts.join(' | ');
    expect(allText).toMatch(/Azul claro/i);
    expect(allText).toContain('fecha_revision de esa misma fila - HOY()');
    expect(allText).toContain('F = E - HOY()');
    expect(allText).toContain('=SI(E5="";"";E5-HOY())');
    expect(allText).toContain('15/08/2026');

    // El parser ignora títulos/leyendas y la hoja de instrucciones
    const parsed = parseExcelBase64(buffer.toString('base64'));
    expect(parsed.headers).toEqual(['telefono', 'nombre_completo', 'placa', 'dni', 'fecha_revision', 'dias']);
    expect(parsed.total).toBe(3);
    expect(parsed.rows[0].phone).toBe('51999888777');
    expect(parsed.rows[0].variables.fecha_revision).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(parsed.rows[0].variables.dias).toBe('37');
  });

  it('genera plantilla dinámica con la columna de días calculada desde la fecha de la fila', async () => {
    const buffer = await buildDynamicReminderTemplate(['nombre', 'fecha_revision', 'dias'], 'revision');
    const wb = await load(buffer);
    const ws = wb.getWorksheet('Contactos')!;

    expect([1, 2, 3, 4, 5].map((c) => ws.getCell(4, c).value)).toEqual([
      'telefono', 'nombre', 'fecha_revision', 'dias', null,
    ]);
    expect(ws.getCell('D5').value).toMatchObject({ formula: 'IF(C5="","",C5-TODAY())' });

    const parsed = parseExcelBase64(buffer.toString('base64'));
    expect(parsed.rows[0].variables.nombre).toBe('Juan Pérez');
    expect(parsed.rows[0].variables.dias).toBe('37');
    expect(parsed.rows[1].variables.dias).toBe('32');
  });

  it('añade columna de fecha si el template pide días sin fecha', async () => {
    const buffer = await buildDynamicReminderTemplate(['nombre', 'dias'], 'aviso');
    const wb = await load(buffer);
    const ws = wb.getWorksheet('Contactos')!;

    expect([1, 2, 3, 4].map((c) => ws.getCell(4, c).value)).toEqual([
      'telefono', 'nombre', 'dias', 'fecha_revision',
    ]);
    expect(ws.getCell('C5').value).toMatchObject({ formula: 'IF(D5="","",D5-TODAY())' });
  });

  it('descarga la plantilla por HTTP con cabeceras y contenido XLSX válido', async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/reminders', remindersRoutes);
    const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as any).port;
      const res = await fetch(`http://127.0.0.1:${port}/api/reminders/template-excel`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('spreadsheetml.sheet');
      expect(res.headers.get('content-disposition')).toContain('plantilla_recordatorios.xlsx');
      const wb = await load(Buffer.from(await res.arrayBuffer()));
      expect(wb.worksheets.map((w) => w.name)).toEqual(['Contactos', 'Instrucciones']);

      const dyn = await fetch(`http://127.0.0.1:${port}/api/reminders/template-excel-dynamic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ variables: ['nombre', 'fecha_revision', 'dias'], templateName: 'revision' }),
      });
      expect(dyn.status).toBe(200);
      const wbDyn = await load(Buffer.from(await dyn.arrayBuffer()));
      expect(wbDyn.getWorksheet('Contactos')!.getCell('D5').value)
        .toMatchObject({ formula: 'IF(C5="","",C5-TODAY())' });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
